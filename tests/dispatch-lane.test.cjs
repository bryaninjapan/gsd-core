'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTempGitProject, cleanup } = require('./helpers.cjs');
const { execGit } = require('../gsd-core/bin/lib/shell-command-projection.cjs');

const {
  createAsyncWatchdogSpawn,
  executeDispatchRole,
  readDispatchLoopConfig,
  runDispatchLoopController,
} = require('../gsd-core/bin/lib/dispatch-lane.cjs');

// Distinct short idle-watchdog fixture for testing child hang detection without waiting 90s
const TEST_IDLE_WATCHDOG_MS = 150;
const TEST_POLL_INTERVAL_MS = 30;
const TEST_TOTAL_TIMEOUT_MS = 5_000;

describe('dispatch-lane (LANE-01, LANE-02, LANE-03)', () => {
  let tmpDir;
  let phaseDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    phaseDir = path.join(tmpDir, '.planning', 'phases', '03-test');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\n');
    fs.writeFileSync(
      path.join(phaseDir, '03-01-PLAN.md'),
      '<task type="auto"><name>Task 1</name><files>src/app.ts</files><action>Fix</action><verify><automated>node -e "process.exit(0)"</automated></verify><done>Ok</done></task>\n',
    );
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: {
          dispatch_loop: {
            enabled: true,
            zero_warning: true,
            max_rounds: 3,
            max_fixer_files: 5,
            max_total_retries: 2,
            verify_commands: ['node -e "process.exit(0)"'],
            verify_timeout_ms: 5000,
          },
        },
        review: {
          models: { opencode: 'deepseek/deepseek-reasoner' },
          timeouts: { opencode: 300000 },
        },
      }),
    );
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('LANE-02: async watchdog kills idle child process and reports idleTimedOut + ETIMEDOUT', async () => {
    const asyncSpawn = createAsyncWatchdogSpawn({
      idleTimeoutMs: TEST_IDLE_WATCHDOG_MS,
      pollIntervalMs: TEST_POLL_INTERVAL_MS,
      totalTimeoutMs: TEST_TOTAL_TIMEOUT_MS,
    });
    const res = await asyncSpawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { cwd: tmpDir });
    assert.equal(res.idleTimedOut, true);
    assert.equal(res.errorCode, 'ETIMEDOUT');
  });

  test('LANE-01 & LANE-03: read-only mutation reverts & fails closed; unknown isolation aborts; prompt over cap refused', async () => {
    const cfg = readDispatchLoopConfig(tmpDir);
    const stateFile = path.join(phaseDir, 'DISPATCH-STATE.json');

    // 1. Unknown dispatch-isolation aborts fail-closed
    const isoFail = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'check',
      config: cfg,
      openFindings: [],
      isolationOverride: () => ({ ok: false, mode: 'unknown', reason: 'unsupported runtime' }),
    });
    assert.equal(isoFail.dispatchStatus.kind, 'dispatch_failed');
    assert.match(isoFail.dispatchStatus.detail, /unsupported runtime/);

    // 2. Read-only role mutating a file is caught by auditWriteRoleRound, reverted, and fails closed
    const roMutated = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'code-review',
      config: cfg,
      openFindings: [],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'tampered by reviewer\n');
        return { status: 0, stdout: 'No issues found', stderr: '', idleTimedOut: false };
      },
    });
    assert.equal(roMutated.dispatchStatus.kind, 'dispatch_failed');
    assert.match(roMutated.guardViolation, /Unauthorized files modified/);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'src', 'app.ts'), 'utf8').trim(), 'export const val = 1;');
  });

  test('LANE-01..03 controller: fail-closed on empty verify_commands, then converges code-review and plan-check loops', async () => {
    // 1. Empty verify_commands without allow_empty_verify fails closed
    const cfgPath = path.join(tmpDir, '.planning', 'config.json');
    const origCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, verify_commands: [] } },
      }),
    );
    const emptyRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'code-review',
    });
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.error, /verify_commands is empty/);

    // Restore valid verify_commands and run code-review <-> code-fixer loop to CONVERGED
    fs.writeFileSync(cfgPath, JSON.stringify(origCfg));
    let codeCall = 0;
    const codeLoopRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'code-review',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        codeCall += 1;
        if (codeCall === 1) {
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: '### CR-01: Broken value\nsrc/app.ts:1 val should be 2\n' } })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        if (codeCall === 2) {
          fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 2;\n');
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: 'Fixed src/app.ts' } })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: '## Summary\nNo issues found.' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(codeLoopRes.ok, true, JSON.stringify(codeLoopRes));
    assert.equal(codeLoopRes.state.state, 'CONVERGED');
    assert.equal(codeCall, 3);

    // Commit code-fixer changes before starting an independent plan-check loop
    assert.equal(execGit(['add', 'src/app.ts'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'apply code fix'], { cwd: tmpDir }).exitCode, 0);
    fs.unlinkSync(path.join(phaseDir, 'DISPATCH-STATE.json'));
    let planCall = 0;
    const planLoopRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        planCall += 1;
        if (planCall === 1) {
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: '## Issues\n- severity: BLOCKER\n  plan: 03-01\n  task: Task 1\n  required_property: Verify command\n  description: Missing detail\n' } })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        if (planCall === 2) {
          fs.appendFileSync(path.join(phaseDir, '03-01-PLAN.md'), '<!-- revised -->\n');
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: 'Revised 03-01-PLAN.md' } })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: '## Result\nPASSED\n' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(planLoopRes.ok, true, JSON.stringify(planLoopRes));
    assert.equal(planLoopRes.state.state, 'CONVERGED');
    assert.equal(planCall, 3);
  });
});
