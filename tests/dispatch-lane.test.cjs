'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTempGitProject, cleanup } = require('./helpers.cjs');
const { execGit } = require('../gsd-core/bin/lib/shell-command-projection.cjs');

const {
  assembleRolePrompt,
  createAsyncWatchdogSpawn,
  executeDispatchRole,
  readDispatchLoopConfig,
  strictReadDispatchLoopConfig,
  resolveDispatchIsolationOrAbort,
  acquireControllerLock,
  runDispatchLoopController,
} = require('../gsd-core/bin/lib/dispatch/lane.cjs');

// Distinct short idle-watchdog fixture for testing child hang detection without waiting 90s
const TEST_IDLE_WATCHDOG_MS = 150;
const TEST_POLL_INTERVAL_MS = 30;
const TEST_TOTAL_TIMEOUT_MS = 5_000;

function seedCalibrationRecord(repoRoot, model = 'nararouter/gpt-6-luna-free') {
  const calPath = path.join(repoRoot, '.planning', 'DISPATCH-CALIBRATION.json');
  fs.mkdirSync(path.dirname(calPath), { recursive: true });
  fs.writeFileSync(
    calPath,
    JSON.stringify({
      model,
      baselineModel: 'nararouter/gpt-6-luna-free',
      calibratedAt: new Date().toISOString(),
      ttlMs: 7 * 24 * 60 * 60 * 1000,
      passed: true,
      totalSamples: 20,
      parseErrors: 0,
      criticalDeviations: 0,
      warningDeviations: 0,
      reasons: [],
    }),
    'utf8',
  );
}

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
    seedCalibrationRecord(tmpDir, 'deepseek/deepseek-reasoner');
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
      readOnlyAgentSupported: true,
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
      readOnlyAgentSupported: true,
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

    // Prompt over cap refused (refuseIfOverCap)
    const hugeInstructions = 'X'.repeat(1_000_000);
    const hugePrompt = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'check',
      zeroWarning: true,
      openFindings: [],
      extraInstructions: hugeInstructions,
    });
    assert.ok(hugePrompt.length > 500_000);
    const cfgPathOver = path.join(tmpDir, '.planning', 'config.json');
    const origCfgOver = JSON.parse(fs.readFileSync(cfgPathOver, 'utf8'));
    fs.writeFileSync(cfgPathOver, JSON.stringify({ ...origCfgOver, review: { ...(origCfgOver.review || {}), max_prompt_tokens: 1000 } }));
    const overCapRes = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: path.join(phaseDir, 'DISPATCH-STATE.json'),
      role: 'check',
      config: { ...readDispatchLoopConfig(tmpDir), enabled: true },
      openFindings: [],
      readOnlyAgentSupported: true,
      extraInstructions: hugeInstructions,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({ status: 0, stdout: '', stderr: '', idleTimedOut: false }),
    });
    fs.writeFileSync(cfgPathOver, JSON.stringify(origCfgOver));
    assert.equal(overCapRes.dispatchStatus.kind, 'dispatch_failed');
    assert.match(overCapRes.dispatchStatus.detail, /prompt_over_cap|over.*cap|exceeds/i);

    // DEBT-05: First-round code-review prompt surfaces target file list
    const crRound1Prompt = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'code-review',
      zeroWarning: false,
      openFindings: [],
    });
    assert.match(crRound1Prompt, /Files in scope:/);
    // Read-only role without readOnlyAgentSupported fails closed (B2)
    const unconfirmedPlan = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: path.join(phaseDir, 'DISPATCH-STATE.json'),
      role: 'check',
      config: { ...readDispatchLoopConfig(tmpDir), enabled: true },
      openFindings: [],
      readOnlyAgentSupported: false,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({ status: 0, stdout: '', stderr: '', idleTimedOut: false }),
    });
    assert.equal(unconfirmedPlan.dispatchStatus.kind, 'dispatch_failed');
    assert.match(unconfirmedPlan.dispatchStatus.detail, /--agent plan is not confirmed/);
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

  test('Phase 3 B3/B4/B5/W1/W2/W5: total timeout, unparseable output retry, corrupt state, enabled=false, conflict & verify_skipped', async () => {
    const { strictReadDispatchLoopConfig } = require('../gsd-core/bin/lib/dispatch/lane.cjs');

    // 1. Total timeout kills active output stream
    const totalWatchdog = createAsyncWatchdogSpawn({
      idleTimeoutMs: 5_000,
      pollIntervalMs: 30,
      totalTimeoutMs: 180,
    });
    const totalKill = await totalWatchdog(
      process.execPath,
      ['-e', 'setInterval(() => console.log("tick"), 30)'],
      { cwd: tmpDir },
    );
    assert.equal(totalKill.errorCode, 'ETIMEDOUT');

    // 2. Strict config rejects type errors
    const cfgPath = path.join(tmpDir, '.planning', 'config.json');
    const origCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, zero_warning: 'true' } },
      }),
    );
    assert.equal(strictReadDispatchLoopConfig(tmpDir).ok, false);

    // 3. enabled: false refuses run unless force: true
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, enabled: false } },
      }),
    );
    const disabledRes = await runDispatchLoopController({ repoRoot: tmpDir, phaseDir, mode: 'plan-check' });
    assert.equal(disabledRes.ok, false);
    assert.match(disabledRes.error, /enabled is false/);

    // 4. Corrupt DISPATCH-STATE.json fails closed without resetting
    fs.writeFileSync(cfgPath, JSON.stringify(origCfg));
    fs.writeFileSync(path.join(phaseDir, 'DISPATCH-STATE.json'), '{broken json');
    const corruptRes = await runDispatchLoopController({ repoRoot: tmpDir, phaseDir, mode: 'plan-check' });
    assert.equal(corruptRes.ok, false);
    assert.match(corruptRes.error, /Corrupt DISPATCH-STATE/);

    // 5. Unparseable check output triggers retry budget (never CONVERGED) and allow_empty_verify persists verify_skipped
    fs.unlinkSync(path.join(phaseDir, 'DISPATCH-STATE.json'));
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: {
          dispatch_loop: {
            ...origCfg.workflow.dispatch_loop,
            verify_commands: [],
            allow_empty_verify: true,
          },
        },
      }),
    );
    let unparseCall = 0;
    const unparseRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        unparseCall += 1;
        if (unparseCall === 1) {
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: 'Just rambling prose without markers.' } })}\n`,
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
    assert.equal(unparseRes.ok, true);
    assert.equal(unparseRes.verifySkipped, true);
    assert.equal(unparseRes.state.verify_skipped, true);
    assert.equal(unparseCall, 2);

    // 6. REVISION_CONFLICT writes REVIEWS.md slot and transitions to CONFLICT
    fs.unlinkSync(path.join(phaseDir, 'DISPATCH-STATE.json'));
    let confCall = 0;
    const confRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        confCall += 1;
        if (confCall === 1) {
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: '## Issues\n- severity: BLOCKER\n  plan: 03-01\n  task: Task 1\n  required_property: Prop X\n  description: Needs X\n' } })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: '- [ ] REVISION_CONFLICT scope/03-01 — required_property: Prop X | conflicts with: D-01 | alternatives: Drop X' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(confRes.ok, false);
    assert.equal(confRes.state.state, 'CONFLICT');
    assert.match(fs.readFileSync(path.join(phaseDir, 'REVIEWS.md'), 'utf8'), /REVISION_CONFLICT/);

    // 7. W2: Unknown config key and verify_timeout_ms > 600000 fail closed
    const {
      acquireControllerLock,
      strictReadDispatchLoopConfig: strictCfg,
    } = require('../gsd-core/bin/lib/dispatch/lane.cjs');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, zero_warnnig: true } },
      }),
    );
    const unknownKeyRes = strictCfg(tmpDir);
    assert.equal(unknownKeyRes.ok, false);
    assert.match(unknownKeyRes.error, /Unknown config key/);

    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, verify_timeout_ms: 9999999 } },
      }),
    );
    const overMaxRes = strictCfg(tmpDir);
    assert.equal(overMaxRes.ok, false);
    assert.match(overMaxRes.error, /<= 600000/);

    // 8. B3: Controller lock blocks contention, refreshes mtime via heartbeat only when token matches
    const lockDir = path.join(tmpDir, '.planning', 'phases', '99-lock-test');
    const lockFile = path.join(lockDir, 'DISPATCH-LOOP.lock');
    let resolveFirstBeat;
    let resolveStoppedBeat;
    const firstBeat = new Promise((r) => {
      resolveFirstBeat = r;
    });
    const stoppedBeat = new Promise((r) => {
      resolveStoppedBeat = r;
    });
    let sawActive = false;
    const releaseLock = acquireControllerLock(lockDir, 300_000, {
      verifyTimeoutMs: 120_000,
      heartbeatIntervalMs: 25,
      onHeartbeat: (active) => {
        if (active && !sawActive) {
          sawActive = true;
          resolveFirstBeat(true);
        } else if (!active) {
          resolveStoppedBeat(false);
        }
      },
    });
    assert.throws(() => acquireControllerLock(lockDir, 300_000), /holds lock/);
    await firstBeat;

    // Replace lock token -> old heartbeat must detect mismatch, emit active=false, and NOT unlink foreign lock
    fs.writeFileSync(lockFile, '99999999:0:foreign-token\n');
    const stoppedState = await stoppedBeat;
    assert.equal(stoppedState, false);
    releaseLock();
    assert.equal(fs.existsSync(lockFile), true);
    fs.unlinkSync(lockFile);

    // Round 4 B3-1a: Stale lock with dead PID is atomically stolen; live PID with expired mtime is NOT stolen
    fs.writeFileSync(lockFile, '99999999:0:dead-pid\n');
    const oldTime = new Date(Date.now() - 120_000);
    fs.utimesSync(lockFile, oldTime, oldTime);
    const stolenRelease = acquireControllerLock(lockDir, 300_000, { staleMs: 1_000 });
    assert.match(fs.readFileSync(lockFile, 'utf8'), new RegExp(`^${process.pid}:`));
    // Live PID lock with expired mtime must still reject contention
    fs.utimesSync(lockFile, oldTime, oldTime);
    assert.throws(() => acquireControllerLock(lockDir, 300_000, { staleMs: 1_000 }), /holds lock/);
    stolenRelease();
    assert.equal(fs.existsSync(lockFile), false);

    // Round 4 B3-1b: Production controller aborts fail-closed when lock is lost mid-run
    const lockLossDir = path.join(tmpDir, '.planning', 'phases', '98-lock-loss');
    fs.mkdirSync(lockLossDir, { recursive: true });
    fs.writeFileSync(path.join(lockLossDir, '03-01-PLAN.md'), '---\nphase: 98-lock-loss\nplan: 01\n---\n');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, enabled: true, verify_timeout_ms: 15_000 } },
      }),
    );
    const lossLockPath = path.join(lockLossDir, 'DISPATCH-LOOP.lock');
    const lossRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: lockLossDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(lossLockPath, '99999999:0:hijacked\n');
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: '## Result\nPASSED\n' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(lossRes.ok, false);
    assert.match(lossRes.error, /Controller lock lost/);
    // Foreign lock must NOT be removed by the aborted controller
    assert.equal(fs.readFileSync(lossLockPath, 'utf8').trim(), '99999999:0:hijacked');
    fs.unlinkSync(lossLockPath);

    // DEBT-02: strictReadDispatchLoopConfig rejects non-object review, unknown review.*, and timeout > 600000
    const { resolveDispatchIsolationOrAbort } = require('../gsd-core/bin/lib/dispatch/lane.cjs');
    for (const badReview of [
      'bad',
      { unknown_key: true },
      { timeouts: { opencode: 600_001 } },
    ]) {
      fs.writeFileSync(cfgPath, JSON.stringify({ ...origCfg, review: badReview }));
      assert.equal(strictReadDispatchLoopConfig(tmpDir).ok, false);
    }
    fs.writeFileSync(cfgPath, JSON.stringify({ ...origCfg, workflow: { ...origCfg.workflow, dispatch_loop: { ...origCfg.workflow.dispatch_loop, max_rounds: 11 } } }));
    assert.equal(strictReadDispatchLoopConfig(tmpDir).ok, false);
    fs.writeFileSync(cfgPath, JSON.stringify(origCfg));

    // DEBT-03: isolationOverride still enforces linked worktree unless allowNonWorktreeForTest=true
    const wtReject = resolveDispatchIsolationOrAbort(tmpDir, () => ({ ok: true, mode: 'orchestrator-worktree' }));
    assert.equal(wtReject.ok, false);
    assert.match(wtReject.reason, /linked worktree/);
    const wtAllow = resolveDispatchIsolationOrAbort(tmpDir, () => ({ ok: true, mode: 'orchestrator-worktree' }), true);
    assert.equal(wtAllow.ok, true);

    // DEBT-03: Concurrent .steal stale lock recovery via atomic rename-to-claim + token-verified cleanup
    const stealDir = path.join(tmpDir, '.planning', 'phases', '97-steal-race');
    fs.mkdirSync(stealDir, { recursive: true });
    const raceLock = path.join(stealDir, 'DISPATCH-LOOP.lock');
    const raceSteal = `${raceLock}.steal`;
    fs.writeFileSync(raceLock, '99999999:0:dead-main\n');
    fs.writeFileSync(raceSteal, '99999998:0:dead-steal\n');
    fs.utimesSync(raceLock, oldTime, oldTime);
    fs.utimesSync(raceSteal, oldTime, oldTime);
    const raceRel = acquireControllerLock(stealDir, 300_000, { staleMs: 1_000 });
    assert.match(fs.readFileSync(raceLock, 'utf8'), new RegExp(`^${process.pid}:`));
    assert.equal(fs.existsSync(raceSteal), false);
    raceRel();
    assert.equal(fs.existsSync(raceLock), false);

    // DEBT-02 & DEBT-03 & DEBT-05: --force records forcedRuns; roundBaselineDirtyFiles resets; resume rejects verifyCommands mismatch
    const forceDir = path.join(tmpDir, '.planning', 'phases', '96-force-baseline');
    fs.mkdirSync(forceDir, { recursive: true });
    fs.writeFileSync(path.join(forceDir, '04-01-PLAN.md'), '---\nphase: 96-force-baseline\nplan: 01\n---\n');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, enabled: false, verify_commands: ['node -e "process.exit(0)"'] } },
      }),
    );
    const forceRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: forceDir,
      mode: 'plan-check',
      force: true,
      forceReason: 'debt-05-test',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({
        status: 0,
        stdout: `${JSON.stringify({ type: 'text', sessionID: 'ses_test_opencode_1', part: { text: '## Result\nPASSED\n' } })}\n`,
        stderr: '',
        idleTimedOut: false,
      }),
    });
    assert.equal(forceRes.ok, true);
    assert.equal(forceRes.state.forcedRuns.length, 1);
    assert.equal(forceRes.state.forcedRuns[0].reason, 'debt-05-test');
    assert.equal(forceRes.state.opencodeSessions.length, 1);
    assert.equal(forceRes.state.opencodeSessions[0].sessionId, 'ses_test_opencode_1');
    assert.ok(Array.isArray(forceRes.state.roundBaselineDirtyFiles));

    // Resume mismatch on verifyCommands escalates fail-closed
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, enabled: true, verify_commands: ['node -e "process.exit(1)"'] } },
      }),
    );
    const mismatchRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: forceDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({ status: 0, stdout: '', stderr: '', idleTimedOut: false }),
    });
    assert.equal(mismatchRes.ok, false);
    assert.equal(mismatchRes.state.state, 'ESCALATED');
    assert.match(mismatchRes.error, /verify\/fixer config mismatch/);
    fs.writeFileSync(cfgPath, JSON.stringify(origCfg));

    // GATE-01 mutation hardening for dispatch/lane.cjs no-cov paths:
    // 1. probeOpenCodeReadOnly missing binary branch
    const { probeOpenCodeReadOnly } = require('../gsd-core/bin/lib/dispatch/lane.cjs');
    const missingProbe = probeOpenCodeReadOnly('nonexistent-opencode-binary-xyz-999');
    assert.equal(missingProbe.available, false);
    assert.equal(missingProbe.readOnlyAgentSupported, false);
    assert.ok(missingProbe.detail.length > 0);

    // 2. createAsyncWatchdogSpawn real child success & non-zero exit
    const wdSpawn = createAsyncWatchdogSpawn({ idleTimeoutMs: 5000, pollIntervalMs: 200, totalTimeoutMs: 5000 });
    const wdOk = await wdSpawn(process.execPath, ['-e', 'console.log("wd-ok")'], { cwd: tmpDir });
    assert.equal(wdOk.status, 0);
    assert.equal(wdOk.idleTimedOut, false);
    assert.match(wdOk.stdout, /wd-ok/);
    const wdErr = await wdSpawn(process.execPath, ['-e', 'process.exit(4)'], { cwd: tmpDir });
    assert.equal(wdErr.status, 4);

    // 3. resolveDispatchIsolationOrAbort without override (queries gsd-tools.cjs)
    const realIso = resolveDispatchIsolationOrAbort(tmpDir);
    assert.equal(typeof realIso.ok, 'boolean');

    // 4. Write-role guardViolation when worker touches forbidden file during code-fixer
    const phase05Dir = path.join(tmpDir, '.planning', 'phases', '05-guard-test');
    fs.mkdirSync(phase05Dir, { recursive: true });
    fs.writeFileSync(path.join(phase05Dir, '05-01-PLAN.md'), '---\nphase: 05-guard-test\nplan: 01\n---\n');
    const badWriteRes = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir: phase05Dir,
      stateFilePath: path.join(phase05Dir, 'DISPATCH-STATE.json'),
      role: 'code-fixer',
      config: { ...readDispatchLoopConfig(tmpDir), enabled: true },
      openFindings: [{ id: 'CR-1', sourceKind: 'code', severity: 'critical', preDowngradeSeverity: 'critical', downgraded: false, dimension: 'code-review', description: 'src/ok.ts:1 fix', evidenceFile: 'src/ok.ts', evidenceLine: 1, recurrence: 1, disposition: 'open', driftDetected: false, driftFields: [] }],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(path.join(tmpDir, 'FORBIDDEN.txt'), 'nope\n');
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: 'fixed' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(badWriteRes.dispatchStatus.kind, 'dispatch_failed');
    assert.ok(badWriteRes.guardViolation);
    assert.equal(fs.existsSync(path.join(tmpDir, 'FORBIDDEN.txt')), false);

    // 5. allow_empty_verify: true sets verifySkipped = true in controller
    const skipDir = path.join(tmpDir, '.planning', 'phases', '95-skip-verify');
    fs.mkdirSync(skipDir, { recursive: true });
    fs.writeFileSync(path.join(skipDir, '05-01-PLAN.md'), '---\nphase: 95-skip-verify\nplan: 01\n---\n');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        ...origCfg,
        workflow: { dispatch_loop: { ...origCfg.workflow.dispatch_loop, enabled: true, allow_empty_verify: true, verify_commands: [] } },
      }),
    );
    const skipRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: skipDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({
        status: 0,
        stdout: `${JSON.stringify({ type: 'text', part: { text: '## Result\nPASSED\n' } })}\n`,
        stderr: '',
        idleTimedOut: false,
      }),
    });
    assert.equal(skipRes.ok, true);
    assert.equal(skipRes.verifySkipped, true);
    fs.writeFileSync(cfgPath, JSON.stringify(origCfg));
  });
});

describe('dispatch-lane mutation hardening round 1 (pure logic)', () => {
  let tmpDir;
  let phaseDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    phaseDir = path.join(tmpDir, '.planning', 'phases', '05-lane');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\n');
    fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Plan\n');
    fs.writeFileSync(path.join(phaseDir, '05-01-SUMMARY.md'), '# Summary\n');
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('checklist 1: strictReadDispatchLoopConfig table-driven schema, boundaries, and defaults', (t) => {
    const cfgPath = path.join(tmpDir, '.planning', 'config.json');

    // Minimal valid config with review.timeouts.opencode & review.models.opencode -> workflow.dispatch_loop defaults
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } } }),
    );
    const defRes = strictReadDispatchLoopConfig(tmpDir);
    assert.equal(defRes.ok, true);
    assert.deepEqual(defRes.config, {
      enabled: false,
      zeroWarning: false,
      maxRounds: 3,
      maxFixerFiles: 5,
      maxTotalRetries: 2,
      verifyCommands: [],
      verifyTimeoutMs: 120_000,
      allowEmptyVerify: false,
      idleTimeoutMs: 90_000,
      totalTimeoutMs: 300_000,
      model: 'nararouter/gpt-6-luna-free',
    });

    // model trimmed; verify_commands trimmed/filtered
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        workflow: { dispatch_loop: { enabled: true, verify_commands: ['  npm test  ', '  ', ''] } },
        review: { timeouts: { opencode: 300_000 }, models: { opencode: '  nararouter/gpt-6  ' } },
      }),
    );
    const trimmedRes = strictReadDispatchLoopConfig(tmpDir);
    assert.equal(trimmedRes.ok, true);
    assert.deepEqual(trimmedRes.config.verifyCommands, ['npm test']);
    assert.equal(trimmedRes.config.model, 'nararouter/gpt-6');
    assert.equal(trimmedRes.config.totalTimeoutMs, 300_000);

    // Invalid config objects/types/keys
    const badConfigs = [
      [{ review: 'bad' }, /Invalid config review: expected object/],
      [{ review: [] }, /Invalid config review: expected object/],
      [{ review: { unknown_key: 1 } }, /Unknown config key review\.unknown_key/],
      [{ workflow: { dispatch_loop: 'bad' } }, /Invalid config workflow\.dispatch_loop: expected object/],
      [{ workflow: { dispatch_loop: [] } }, /Invalid config workflow\.dispatch_loop: expected object/],
      [{ workflow: { dispatch_loop: { bogus: 1 } } }, /Unknown config key workflow\.dispatch_loop\.bogus/],
      [{ workflow: { dispatch_loop: { enabled: 'yes' } } }, /Invalid config workflow\.dispatch_loop\.enabled: expected boolean/],
      [{ workflow: { dispatch_loop: { zero_warning: 1 } } }, /Invalid config workflow\.dispatch_loop\.zero_warning: expected boolean/],
      [{ workflow: { dispatch_loop: { allow_empty_verify: 'no' } } }, /Invalid config workflow\.dispatch_loop\.allow_empty_verify: expected boolean/],
      [{ workflow: { dispatch_loop: { verify_commands: 'npm test' } } }, /verify_commands: expected string\[\]/],
      [{ workflow: { dispatch_loop: { verify_commands: [123] } } }, /verify_commands: all entries must be strings/],
      [{ review: { timeouts: { opencode: 99 } } }, /Invalid config review\.timeouts\.opencode/],
      [{ review: { timeouts: { opencode: 600_001 } } }, /Invalid config review\.timeouts\.opencode/],
      [{ review: { timeouts: { opencode: '1000' } } }, /Invalid config review\.timeouts\.opencode/],
      [{ review: { timeouts: { opencode: 300_000 }, models: { opencode: 123 } } }, /Invalid config review\.models\.opencode/],
      [{ review: { timeouts: { opencode: 300_000 }, models: { opencode: '   ' } } }, /Invalid config review\.models\.opencode/],
    ];
    for (const [obj, pattern] of badConfigs) {
      fs.writeFileSync(cfgPath, JSON.stringify(obj));
      const r = strictReadDispatchLoopConfig(tmpDir);
      assert.equal(r.ok, false, `Expected fail for ${JSON.stringify(obj)}`);
      assert.match(r.error, pattern);
      assert.throws(() => readDispatchLoopConfig(tmpDir), pattern);
    }

    // Mock configLoader.loadConfig to test raw-level null/non-object fallbacks without global defaults
    const configLoader = require('../gsd-core/bin/lib/config-loader.cjs');
    let mockedRaw = {};
    t.mock.method(configLoader, 'loadConfig', () => mockedRaw);
    fs.writeFileSync(cfgPath, JSON.stringify({}));

    mockedRaw = { workflow: null, review: { timeouts: null, models: null } };
    const nullFallback = strictReadDispatchLoopConfig(tmpDir);
    assert.equal(nullFallback.ok, true);
    assert.equal(nullFallback.config.totalTimeoutMs, 300_000);
    assert.equal('model' in nullFallback.config, false);

    for (const [rawObj, pat] of [
      [{ review: { timeouts: 'bad' } }, /Invalid config review\.timeouts: expected object/],
      [{ review: { timeouts: [] } }, /Invalid config review\.timeouts: expected object/],
      [{ review: { models: 'bad' } }, /Invalid config review\.models: expected object/],
      [{ review: { models: [] } }, /Invalid config review\.models: expected object/],
    ]) {
      mockedRaw = rawObj;
      const r = strictReadDispatchLoopConfig(tmpDir);
      assert.equal(r.ok, false);
      assert.match(r.error, pat);
    }
    mockedRaw = { review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } } };
    t.mock.restoreAll();

    // Numeric boundary matrix: min-1 (fail), min (ok), max (ok), max+1 (fail), float (fail), string (fail)
    const numRanges = [
      ['max_rounds', 1, 10],
      ['max_fixer_files', 1, 100],
      ['max_total_retries', 0, 10],
      ['verify_timeout_ms', 100, 600_000],
      ['idle_timeout_ms', 50, 600_000],
    ];
    for (const [key, min, max] of numRanges) {
      for (const badVal of [min - 1, max + 1, min + 0.5, String(min)]) {
        fs.writeFileSync(
          cfgPath,
          JSON.stringify({
            workflow: { dispatch_loop: { [key]: badVal } },
            review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } },
          }),
        );
        const r = strictReadDispatchLoopConfig(tmpDir);
        assert.equal(r.ok, false, `Expected fail for ${key}=${String(badVal)}`);
        assert.match(r.error, new RegExp(`workflow\\.dispatch_loop\\.${key}: expected integer >= ${min} and <= ${max}`));
      }
      for (const okVal of [min, max]) {
        fs.writeFileSync(
          cfgPath,
          JSON.stringify({
            workflow: { dispatch_loop: { [key]: okVal } },
            review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } },
          }),
        );
        const r = strictReadDispatchLoopConfig(tmpDir);
        assert.equal(r.ok, true, `Expected ok for ${key}=${okVal}`);
      }
    }

    // review.timeouts.opencode exact bounds 100 and 600000
    for (const okTo of [100, 600_000]) {
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({ review: { timeouts: { opencode: okTo }, models: { opencode: 'nararouter/gpt-6-luna-free' } } }),
      );
      const r = strictReadDispatchLoopConfig(tmpDir);
      assert.equal(r.ok, true);
      assert.equal(r.config.totalTimeoutMs, okTo);
    }
  });

  test('checklist 2: assembleRolePrompt covers roles, zeroWarning, findings formatting, allowedPaths, and extraInstructions', () => {
    const findings = [
      {
        id: 'CR-1',
        sourceKind: 'code',
        severity: 'critical',
        preDowngradeSeverity: 'critical',
        downgraded: false,
        dimension: 'sec',
        description: 'bug1',
        evidenceFile: 'src/app.ts',
        evidenceLine: 42,
        recurrence: 1,
        driftDetected: false,
        driftFields: [],
      },
      {
        id: 'WR-1',
        sourceKind: 'code',
        severity: 'warning',
        preDowngradeSeverity: 'warning',
        downgraded: false,
        dimension: 'sec',
        description: 'bug2',
        evidenceFile: 'src/other.ts',
        recurrence: 1,
        driftDetected: false,
        driftFields: [],
      },
      {
        id: 'IN-1',
        sourceKind: 'plan',
        severity: 'info',
        preDowngradeSeverity: 'info',
        downgraded: false,
        dimension: 'plan-check',
        description: 'nit3',
        recurrence: 1,
        driftDetected: false,
        driftFields: [],
      },
    ];

    // 1) check + zeroWarning: true + empty allowedPaths -> check contract, plan files in scope, NO zero-warning rule
    const checkPrompt = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'check',
      zeroWarning: true,
      openFindings: [],
      allowedPaths: [],
    });
    assert.ok(checkPrompt.includes('# Dispatch Role: check'));
    assert.ok(checkPrompt.includes('Files in scope: .planning/phases/05-lane/05-01-PLAN.md'));
    assert.ok(checkPrompt.includes('Allowed paths: NONE (read-only role)'));
    assert.ok(
      checkPrompt.includes(
        '## Required Output Format\nEmit either structured `## Issues` YAML items (`severity: BLOCKER|WARNING|INFO`, `plan`, `task`, `required_property`, `description`) followed by bare `VERDICT: FAIL`, or end with a bare standalone line `VERDICT: PASS` (do NOT wrap the verdict line in Markdown bold `**`).',
      ),
    );
    assert.equal(checkPrompt.includes('## Open Findings'), false);
    assert.equal(checkPrompt.includes('## Strict Zero-Warning Rule'), false);
    assert.equal(checkPrompt.includes('## Additional Instructions'), false);

    // 2) code-review with findings -> evidenceFile in scope, finding lines with line/default-1/no-file, code-review contract
    const crWithFindings = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'code-review',
      zeroWarning: true,
      openFindings: findings,
      extraInstructions: 'Check edge cases',
    });
    assert.ok(crWithFindings.includes('Files in scope: src/app.ts, src/other.ts'));
    assert.ok(
      crWithFindings.includes(
        '## Required Output Format\nEmit either `### CR|BL|WR|IN-NN: <title>` findings with `file:line` citations followed by bare `VERDICT: FAIL`, or end with a bare standalone line `VERDICT: PASS` (do NOT wrap the verdict line in Markdown bold `**`).',
      ),
    );
    assert.ok(crWithFindings.includes('- [critical] CR-1: bug1 (src/app.ts:42)'));
    assert.ok(crWithFindings.includes('- [warning] WR-1: bug2 (src/other.ts:1)'));
    assert.ok(crWithFindings.includes('- [info] IN-1: nit3\n'));
    assert.ok(crWithFindings.includes('## Additional Instructions\nCheck edge cases'));
    assert.equal(crWithFindings.includes('## Strict Zero-Warning Rule'), false);

    // 3) code-review with empty openFindings -> git ls-files fallback
    const crGitFallback = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'code-review',
      zeroWarning: false,
      openFindings: [],
    });
    assert.ok(crGitFallback.includes('Files in scope:'));
    assert.ok(crGitFallback.includes('src/app.ts'));

    // 4) revise & code-fixer with zeroWarning: true vs false + allowedPaths
    const revZero = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'revise',
      zeroWarning: true,
      openFindings: findings,
      allowedPaths: ['.planning/phases/05-lane/05-01-PLAN.md'],
    });
    assert.ok(revZero.includes('Allowed paths: .planning/phases/05-lane/05-01-PLAN.md'));
    assert.ok(revZero.includes('## Strict Zero-Warning Rule'));
    assert.equal(revZero.includes('## Required Output Format'), false);

    const fixerNoZero = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'code-fixer',
      zeroWarning: false,
      openFindings: findings,
      allowedPaths: ['src/app.ts'],
    });
    assert.ok(fixerNoZero.includes('Allowed paths: src/app.ts'));
    assert.equal(fixerNoZero.includes('## Strict Zero-Warning Rule'), false);
    assert.equal(fixerNoZero.includes('## Required Output Format'), false);

    const fixerZero = assembleRolePrompt({
      repoRoot: tmpDir,
      phaseDir,
      role: 'code-fixer',
      zeroWarning: true,
      openFindings: findings,
      allowedPaths: ['src/app.ts'],
    });
    assert.ok(fixerZero.includes('## Strict Zero-Warning Rule'));
  });

  test('checklist 3: extractOpenCodeSessionId & collectExtraProtectedPaths via executeDispatchRole', async () => {
    seedCalibrationRecord(tmpDir);
    const cfgPath = path.join(tmpDir, '.planning', 'config.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        workflow: { dispatch_loop: { enabled: true, verify_commands: ['node -e "process.exit(0)"'] } },
        review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } },
      }),
    );
    const cfg = readDispatchLoopConfig(tmpDir);
    const stateFile = path.join(phaseDir, 'DISPATCH-STATE.json');

    // sessionID vs session_id vs blank/non-string/invalid JSON
    const sessionCases = [
      ['{"sessionID":"  ses_camel  "}\n{"type":"text","part":{"text":"## Result\\nPASSED"}}\n', 'ses_camel'],
      ['{"session_id":"  ses_snake  "}\n{"type":"text","part":{"text":"## Result\\nPASSED"}}\n', 'ses_snake'],
      ['not-json\n{"sessionID":"   "}\n{"session_id":123}\n{"type":"text","part":{"text":"## Result\\nPASSED"}}\n', undefined],
    ];
    for (const [stdout, expectedSid] of sessionCases) {
      const out = await executeDispatchRole({
        repoRoot: tmpDir,
        phaseDir,
        stateFilePath: stateFile,
        role: 'check',
        config: cfg,
        openFindings: [],
        readOnlyAgentSupported: true,
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
        asyncSpawn: async () => ({ status: 0, stdout, stderr: '', idleTimedOut: false }),
      });
      assert.equal(out.sessionId, expectedSid);
    }

    // collectExtraProtectedPaths: role 'revise' protects SUMMARY.md (even if in expectedDirtyFiles? no, extraProtectedPaths restores it!)
    // while 'code-fixer' protects both PLAN.md and SUMMARY.md!
    const fixerProtectsPlan = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'code-fixer',
      config: cfg,
      openFindings: [],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Tampered Plan\n');
        return { status: 0, stdout: 'fixed\n', stderr: '', idleTimedOut: false };
      },
    });
    assert.equal(fixerProtectsPlan.dispatchStatus.kind, 'dispatch_failed');
    assert.match(fixerProtectsPlan.guardViolation, /Protected planning files modified/);
    assert.equal(fs.readFileSync(path.join(phaseDir, '05-01-PLAN.md'), 'utf8').trim(), '# Plan');

    // role 'revise' protects SUMMARY.md and tolerates external stateFilePath/phaseDir (startsWith('..'))
    const os = require('node:os');
    const extState = path.join(os.tmpdir(), `ext-state-${Date.now()}.json`);
    const reviseProtectsSummary = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: extState,
      role: 'revise',
      config: cfg,
      openFindings: [],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(path.join(phaseDir, '05-01-SUMMARY.md'), '# Tampered Summary\n');
        return { status: 0, stdout: 'revised\n', stderr: '', idleTimedOut: false };
      },
    });
    assert.equal(reviseProtectsSummary.dispatchStatus.kind, 'dispatch_failed');
    assert.match(reviseProtectsSummary.guardViolation, /Protected planning files modified/);
    assert.equal(fs.readFileSync(path.join(phaseDir, '05-01-SUMMARY.md'), 'utf8').trim(), '# Summary');
  });
});

describe('dispatch-lane mutation hardening round 2 (semi-pure logic)', () => {
  let tmpDir;
  let phaseDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    phaseDir = path.join(tmpDir, '.planning', 'phases', '05-lane2');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\n');
    fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Plan\n');
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: {
          dispatch_loop: {
            enabled: true,
            zero_warning: false,
            max_rounds: 3,
            verify_commands: ['node -e "process.exit(0)"'],
          },
        },
        review: {
          timeouts: { opencode: 300_000 },
          models: { opencode: 'nararouter/gpt-6-luna-free' },
        },
      }),
    );
    seedCalibrationRecord(tmpDir, 'nararouter/gpt-6-luna-free');
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('checklist 1: resolveDispatchIsolationOrAbort override & spawnSync subprocess branches', (t) => {
    // Override branches
    assert.deepEqual(
      resolveDispatchIsolationOrAbort(tmpDir, () => ({ ok: false, mode: 'unknown' })),
      { ok: false, mode: 'unknown', reason: 'isolation mode unknown (fail-closed)' },
    );
    assert.deepEqual(
      resolveDispatchIsolationOrAbort(tmpDir, () => ({ ok: false, mode: 'none', reason: 'custom-fail' })),
      { ok: false, mode: 'unknown', reason: 'custom-fail' },
    );
    const mainRepoWt = resolveDispatchIsolationOrAbort(tmpDir, () => ({ ok: true, mode: 'harness-worktree' }));
    assert.equal(mainRepoWt.ok, false);
    assert.equal(mainRepoWt.mode, 'unknown');
    assert.match(mainRepoWt.reason, /Worktree mode "harness-worktree" requires linked worktree/);

    assert.deepEqual(
      resolveDispatchIsolationOrAbort(tmpDir, () => ({ ok: true, mode: 'orchestrator-worktree' }), true),
      { ok: true, mode: 'orchestrator-worktree' },
    );

    // Linked worktree (.git is a file) succeeds without allowNonWorktreeForTest
    const linkedDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'gsd-wt-'));
    try {
      fs.writeFileSync(path.join(linkedDir, '.git'), 'gitdir: /tmp/main/.git/worktrees/wt1\n');
      assert.deepEqual(
        resolveDispatchIsolationOrAbort(linkedDir, () => ({ ok: true, mode: 'harness-worktree' })),
        { ok: true, mode: 'harness-worktree' },
      );
    } finally {
      cleanup(linkedDir);
    }

    // Non-override spawnSync path
    const childProcess = require('node:child_process');
    const realSpawnSync = childProcess.spawnSync.bind(childProcess);
    let mockRes = { status: 0, stdout: '{"isolation":"none"}', stderr: '' };
    t.mock.method(childProcess, 'spawnSync', (cmd, args, opts) => {
      if (Array.isArray(args) && args.includes('inspect-dispatch-isolation')) {
        return mockRes;
      }
      return realSpawnSync(cmd, args, opts);
    });

    assert.deepEqual(resolveDispatchIsolationOrAbort(tmpDir), { ok: true, mode: 'none' });

    mockRes = { status: 0, stdout: '{"isolation":"harness-worktree","isWorktree":true}', stderr: '' };
    assert.deepEqual(resolveDispatchIsolationOrAbort(tmpDir), { ok: true, mode: 'harness-worktree' });

    mockRes = { status: 0, stdout: '{"isolation":"orchestrator-worktree","isWorktree":false}', stderr: '' };
    const notWt = resolveDispatchIsolationOrAbort(tmpDir);
    assert.equal(notWt.ok, false);
    assert.match(notWt.reason, /requires running inside an isolated worktree/);

    mockRes = { status: 0, stdout: '{"isolation":"weird"}', stderr: '' };
    assert.deepEqual(resolveDispatchIsolationOrAbort(tmpDir), {
      ok: false,
      mode: 'unknown',
      reason: 'Unsupported or unknown dispatch-isolation: weird',
    });

    mockRes = { status: 0, stdout: '{bad json', stderr: '' };
    const badJson = resolveDispatchIsolationOrAbort(tmpDir);
    assert.equal(badJson.ok, false);
    assert.match(badJson.reason, /Invalid dispatch-isolation JSON:/);

    mockRes = { status: 2, stdout: '', stderr: 'cli-err' };
    assert.deepEqual(resolveDispatchIsolationOrAbort(tmpDir), {
      ok: false,
      mode: 'unknown',
      reason: 'dispatch-isolation query failed: cli-err',
    });

    mockRes = { error: new Error('enoent'), status: null, stdout: '', stderr: '' };
    assert.deepEqual(resolveDispatchIsolationOrAbort(tmpDir), {
      ok: false,
      mode: 'unknown',
      reason: 'dispatch-isolation query failed: enoent',
    });
  });

  test('checklist 2: listGitDirtyRelPaths error fallbacks and R/C/length-3 porcelain parsing', async (t) => {
    const childProcess = require('node:child_process');
    const realSpawnSync = childProcess.spawnSync.bind(childProcess);
    let gitStatusMock = null;
    t.mock.method(childProcess, 'spawnSync', (cmd, args, opts) => {
      if (cmd === 'git' && Array.isArray(args) && args[0] === 'status' && gitStatusMock !== null) {
        return gitStatusMock;
      }
      return realSpawnSync(cmd, args, opts);
    });

    let idx = 0;
    for (const [mockVal, expectedPattern] of [
      [{ error: new Error('git-enoent'), status: null, stdout: '', stderr: '' }, /git status failed: git-enoent/],
      [{ status: 2, stdout: '', stderr: '  bad-repo  ' }, /git status failed: bad-repo/],
      [{ status: 3, stdout: '', stderr: '' }, /git status failed: exit 3/],
      [{ status: null, stdout: '', stderr: '' }, /git status failed: exit unknown/],
    ]) {
      idx += 1;
      const subPhase = path.join(tmpDir, '.planning', 'phases', `05-giterr-${idx}`);
      fs.mkdirSync(subPhase, { recursive: true });
      fs.writeFileSync(path.join(subPhase, '05-01-PLAN.md'), '# Plan\n');
      gitStatusMock = mockVal;
      const res = await runDispatchLoopController({
        repoRoot: tmpDir,
        phaseDir: subPhase,
        mode: 'plan-check',
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
      });
      assert.equal(res.ok, false);
      assert.match(res.error ?? res.state?.failureReason ?? res.state?.escalationReason ?? '', expectedPattern);
    }

    // R/C/length-3/empty porcelain tokens
    gitStatusMock = {
      status: 0,
      stdout: 'R  src/new-r.ts\0src/old-r.ts\0C  src/new-c.ts\0src/old-c.ts\0?? a\0\0abc\0',
      stderr: '',
    };
    const okRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({
        status: 0,
        stdout: `${JSON.stringify({ type: 'text', part: { text: '## Result\nPASSED\n' } })}\n`,
        stderr: '',
        idleTimedOut: false,
      }),
    });
    assert.equal(okRes.ok, true);
    assert.deepEqual(okRes.state.roundBaselineDirtyFiles, ['src/new-r.ts', 'src/new-c.ts', 'a']);
  });

  test('checklist 3: parseRevisionConflictFromOutput valid with/without alternatives and malformed rejections', async () => {
    const runWithReviseOut = async (reviseStdout) => {
      const subPhase = path.join(tmpDir, '.planning', 'phases', `05-conf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      fs.mkdirSync(subPhase, { recursive: true });
      fs.writeFileSync(path.join(subPhase, '05-01-PLAN.md'), '# Plan\n');
      let call = 0;
      return runDispatchLoopController({
        repoRoot: tmpDir,
        phaseDir: subPhase,
        mode: 'plan-check',
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
        asyncSpawn: async () => {
          call += 1;
          if (call === 1) {
            return {
              status: 0,
              stdout: `${JSON.stringify({
                type: 'text',
                part: {
                  text: '## Issues\n- id: BL-1\n  severity: BLOCKER\n  plan: 05-01\n  required_property: PropX\n  description: Missing\n',
                },
              })}\n`,
              stderr: '',
              idleTimedOut: false,
            };
          }
          if (call === 2) {
            return {
              status: 0,
              stdout: `${JSON.stringify({ type: 'text', part: { text: reviseStdout } })}\n`,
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
    };

    // 1) Valid with alternatives
    const withAlts = await runWithReviseOut(
      'REVISION_CONFLICT scope/plan01 — required_property: PropX | conflicts with: D1 | alternatives: Option B\n',
    );
    assert.equal(withAlts.state.state, 'CONFLICT');
    assert.deepEqual(withAlts.state.pendingConflict, {
      dimension: 'scope',
      target: 'plan01',
      requiredProperty: 'PropX |',
      conflictsWith: 'D1 |',
      alternatives: 'Option B',
    });

    // 2) Valid without alternatives -> alternatives: ''
    const noAlts = await runWithReviseOut(
      'REVISION_CONFLICT scope/05-01 — required_property: PropX | conflicts with: D-1\n',
    );
    assert.equal(noAlts.state.state, 'CONFLICT');
    assert.equal(noAlts.state.pendingConflict.alternatives, '');

    // 3) Malformed (missing required_property, missing header, empty requiredProperty, empty conflictsWith) -> not CONFLICT, proceeds to round 2 -> CONVERGED
    for (const badOut of [
      'REVISION_CONFLICT scope/05-01 — conflicts with: D-1\n',
      'no header required_property: PropX conflicts with: D-1\n',
      'REVISION_CONFLICT scope/05-01 — required_property:   conflicts with: D-1\n',
      'REVISION_CONFLICT scope/05-01 — required_property: PropX conflicts with:   \n',
    ]) {
      const res = await runWithReviseOut(badOut);
      assert.equal(res.state.state, 'CONVERGED', `Expected malformed conflict to be ignored: ${badOut}`);
      assert.equal(res.state.pendingConflict, null);
    }
  });

  test('checklist 4-6: acquireControllerLock 4-combo + stale steal, killProcessTree pid guard, and config/prompt residuals', async (t) => {
    // Checklist 4: fresh/expired × alive/dead 4-combo
    const lockDir = path.join(phaseDir, 'lock-test');
    fs.mkdirSync(lockDir, { recursive: true });
    const lockPath = path.join(lockDir, 'DISPATCH-LOOP.lock');

    // Fresh + dead PID (999999) -> throws
    fs.writeFileSync(lockPath, '999999:1:dead\n');
    assert.throws(() => acquireControllerLock(lockDir, 1000, { staleMs: 60_000 }), /Another dispatch-loop controller holds lock/);

    // Expired + alive PID (process.pid) -> throws
    const oldTime = new Date(Date.now() - 120_000);
    fs.writeFileSync(lockPath, `${process.pid}:1:alive\n`);
    fs.utimesSync(lockPath, oldTime, oldTime);
    assert.throws(() => acquireControllerLock(lockDir, 1000, { staleMs: 1000 }), /Another dispatch-loop controller holds lock/);

    // Fresh + alive PID -> throws
    fs.writeFileSync(lockPath, `${process.pid}:1:alive\n`);
    assert.throws(() => acquireControllerLock(lockDir, 1000, { staleMs: 60_000 }), /Another dispatch-loop controller holds lock/);

    // Expired + dead PID (999999) + stale .steal lock -> steals both, writes token, and releases cleanly
    const stealPath = `${lockPath}.steal`;
    fs.writeFileSync(lockPath, '999999:1:dead\n');
    fs.utimesSync(lockPath, oldTime, oldTime);
    fs.writeFileSync(stealPath, '-5:1:neg\n');
    fs.utimesSync(stealPath, oldTime, oldTime);

    let capturedToken = '';
    const release = acquireControllerLock(lockDir, 1000, {
      staleMs: 1000,
      onToken: (tok) => { capturedToken = tok; },
    });
    assert.ok(capturedToken.startsWith(`${process.pid}:`));
    assert.equal(fs.readFileSync(lockPath, 'utf8').trim(), capturedToken);
    release();
    assert.equal(fs.existsSync(lockPath), false);

    // Checklist 5: killProcessTree pid <= 0 / undefined calls fallbackKill (child.kill('SIGKILL'))
    const { EventEmitter } = require('node:events');
    const childProcess = require('node:child_process');
    let killCalled = false;
    try {
      t.mock.method(childProcess, 'spawn', () => {
        const ee = new EventEmitter();
        ee.pid = 0;
        ee.stdout = new EventEmitter();
        ee.stderr = new EventEmitter();
        ee.stdin = { write: () => {}, end: () => {} };
        ee.kill = () => {
          killCalled = true;
          setTimeout(() => ee.emit('close', null), 5).unref();
        };
        return ee;
      });
      const watchdog = createAsyncWatchdogSpawn({ idleTimeoutMs: 40, pollIntervalMs: 10, totalTimeoutMs: 500 });
      const wdRes = await watchdog('fake', [], { cwd: tmpDir });
      assert.equal(killCalled, true);
      assert.equal(wdRes.idleTimedOut, true);
      assert.equal(wdRes.errorCode, 'ETIMEDOUT');
    } finally {
      t.mock.restoreAll();
    }

    // Checklist 6: configLoader throw + assembleRolePrompt missing agent file
    const configLoader = require('../gsd-core/bin/lib/config-loader.cjs');
    t.mock.method(configLoader, 'loadConfig', () => { throw new Error('disk-boom'); });
    assert.deepEqual(strictReadDispatchLoopConfig(tmpDir), {
      ok: false,
      error: 'Failed to load config: disk-boom',
    });
    assert.throws(
      () => assembleRolePrompt({ repoRoot: tmpDir, phaseDir, role: 'bogus-role', zeroWarning: false, openFindings: [] }),
      TypeError,
    );
  });
});

describe('dispatch-lane mutation hardening round 3 (controller, executeDispatchRole, watchdog)', () => {
  let tmpDir;
  let phaseDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    phaseDir = path.join(tmpDir, '.planning', 'phases', '05-lane3');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\n');
    fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Plan\n');
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: {
          dispatch_loop: {
            enabled: true,
            zero_warning: false,
            max_rounds: 3,
            max_fixer_files: 5,
            max_total_retries: 2,
            allow_empty_verify: true,
            verify_commands: [],
          },
        },
        review: {
          timeouts: { opencode: 300_000 },
          models: { opencode: 'nararouter/gpt-6-luna-free' },
        },
      }),
    );
    seedCalibrationRecord(tmpDir, 'nararouter/gpt-6-luna-free');
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('checklist 1: controller terminal states, config/snapshot mismatch escalation, force log, and disk DISPATCH-STATE.json', async () => {
    const { createInitialLoopState, saveDispatchState } = require('../gsd-core/bin/lib/dispatch/loop.cjs');
    const ndjsonPass = `${JSON.stringify({ sessionID: 'ses_ctrl_1' })}\n${JSON.stringify({
      type: 'text',
      part: { text: '## Result\nPASSED\n' },
    })}\n`;

    // 1) Normal run records opencodeSessions + verifySkipped onto disk DISPATCH-STATE.json
    let spawnCount = 0;
    const okRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      force: true,
      forceReason: 'round3-force',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        spawnCount += 1;
        return { status: 0, stdout: ndjsonPass, stderr: '', idleTimedOut: false };
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(spawnCount, 1);
    const statePath = path.join(phaseDir, 'DISPATCH-STATE.json');
    const disk1 = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.equal(disk1.state, 'CONVERGED');
    assert.equal(disk1.verifySkipped, true);
    assert.equal(disk1.forcedRuns.length, 1);
    assert.equal(disk1.forcedRuns[0].reason, 'round3-force');
    assert.equal(disk1.opencodeSessions.length, 1);
    assert.equal(disk1.opencodeSessions[0].sessionId, 'ses_ctrl_1');

    // 2) Re-running on CONVERGED terminal state does NOT re-enter loop or call asyncSpawn
    let reentered = false;
    const termRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        reentered = true;
        return { status: 0, stdout: ndjsonPass, stderr: '', idleTimedOut: false };
      },
    });
    assert.equal(termRes.ok, true);
    assert.equal(reentered, false);
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).stateSeq, disk1.stateSeq);

    // 3) Config/mode mismatch (code-review vs persisted plan-check) escalates and persists to disk
    const mismatchRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'code-review',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
    });
    assert.equal(mismatchRes.ok, false);
    assert.match(mismatchRes.error, /Config\/mode mismatch with persisted DISPATCH-STATE\.json/);
    const disk2 = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.equal(disk2.state, 'ESCALATED');
    assert.match(disk2.escalationReason, /Config\/mode mismatch/);

    // 4) ESCALATED_PROCEEDED terminal state returns ok: true without spawning
    const escPhase = path.join(tmpDir, '.planning', 'phases', '05-esc-proc');
    fs.mkdirSync(escPhase, { recursive: true });
    saveDispatchState(path.join(escPhase, 'DISPATCH-STATE.json'), {
      ...createInitialLoopState('plan-check', { zeroWarning: false, maxRounds: 3, maxTotalRetries: 2 }),
      state: 'ESCALATED_PROCEEDED',
      configSnapshot: { verifyCommands: [], allowEmptyVerify: true, maxFixerFiles: 5 },
    });
    const procRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: escPhase,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => { throw new Error('must not spawn'); },
    });
    assert.equal(procRes.ok, true);
    assert.equal(procRes.state.state, 'ESCALATED_PROCEEDED');

    // 5) Pre-existing FAILED at REVISING with corrupt snapshot manifest -> ESCALATED fail-closed on disk
    const failPhase = path.join(tmpDir, '.planning', 'phases', '05-fail-snap');
    fs.mkdirSync(failPhase, { recursive: true });
    const badSnapDir = path.join(tmpDir, '.planning', '.dispatch-snapshots', '05-fail-snap-plan-check');
    fs.mkdirSync(badSnapDir, { recursive: true });
    fs.writeFileSync(path.join(badSnapDir, 'manifest.json'), '{bad');
    saveDispatchState(path.join(failPhase, 'DISPATCH-STATE.json'), {
      ...createInitialLoopState('plan-check', { zeroWarning: false, maxRounds: 3, maxTotalRetries: 2 }),
      state: 'FAILED',
      failedStep: 'REVISING',
      configSnapshot: { verifyCommands: [], allowEmptyVerify: true, maxFixerFiles: 5 },
    });
    const snapFailRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: failPhase,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
    });
    assert.equal(snapFailRes.ok, false);
    const snapDisk = JSON.parse(fs.readFileSync(path.join(failPhase, 'DISPATCH-STATE.json'), 'utf8'));
    assert.equal(snapDisk.state, 'ESCALATED');
    assert.equal(snapDisk.escalationReason, 'Snapshot restore failed before write-role retry (fail-closed)');

    // 6) Unreadable REVIEWS.md (directory) -> ESCALATED with Failed to read REVIEWS.md conflict slot
    const dirRevPhase = path.join(tmpDir, '.planning', 'phases', '05-dir-rev');
    fs.mkdirSync(path.join(dirRevPhase, 'REVIEWS.md'), { recursive: true });
    fs.writeFileSync(path.join(dirRevPhase, '05-01-PLAN.md'), '# Plan\n');
    const dirRevRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: dirRevPhase,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({ status: 0, stdout: ndjsonPass, stderr: '', idleTimedOut: false }),
    });
    assert.equal(dirRevRes.ok, false);
    const dirRevDisk = JSON.parse(fs.readFileSync(path.join(dirRevPhase, 'DISPATCH-STATE.json'), 'utf8'));
    assert.equal(dirRevDisk.state, 'ESCALATED');
    assert.match(dirRevDisk.escalationReason, /Failed to read REVIEWS\.md conflict slot:/);
  });

  test('checklist 2: executeDispatchRole success/fail/timeout/rollback & public API enforcement', async () => {
    const cfg = readDispatchLoopConfig(tmpDir);
    const stateFile = path.join(phaseDir, 'DISPATCH-STATE.json');

    // 1) enabled=false without force -> unavailable; with force -> runs
    const disabledOut = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'check',
      config: { ...cfg, enabled: false },
      openFindings: [],
    });
    assert.deepEqual(disabledOut, {
      dispatchStatus: {
        kind: 'dispatch_failed',
        slug: 'opencode',
        reason: 'unavailable',
        detail: 'workflow.dispatch_loop.enabled is false (pass force: true to override)',
      },
      rawOutput: '',
      touchedFiles: [],
    });

    // 2) readOnlyAgentSupported=false -> fail-closed
    const noRo = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'code-review',
      config: cfg,
      openFindings: [],
      readOnlyAgentSupported: false,
    });
    assert.equal(noRo.dispatchStatus.kind, 'dispatch_failed');
    assert.match(noRo.dispatchStatus.detail, /Read-only --agent plan is not confirmed/);

    // 3) Isolation abort -> fail-closed
    const isoAbort = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'check',
      config: cfg,
      openFindings: [],
      readOnlyAgentSupported: true,
      isolationOverride: () => ({ ok: false, mode: 'unknown', reason: 'iso-blocked' }),
    });
    assert.equal(isoAbort.dispatchStatus.detail, 'iso-blocked');

    // 4) Non-zero exit & timeout & idle_timeout on code-fixer -> reverts src/app.ts
    const warnFinding = {
      id: 'WR-1',
      sourceKind: 'code',
      severity: 'warning',
      preDowngradeSeverity: 'warning',
      downgraded: false,
      dimension: 'sec',
      description: 'src/app.ts:1 warn',
      evidenceFile: 'src/app.ts',
      evidenceLine: 1,
      recurrence: 1,
      driftDetected: false,
      driftFields: [],
    };
    for (const [spawnRes, expReason] of [
      [{ status: 2, stdout: '', stderr: 'exit-2', idleTimedOut: false }, 'non_zero_exit'],
      [{ status: null, stdout: '', stderr: '', errorCode: 'ETIMEDOUT', idleTimedOut: false }, 'timeout'],
      [{ status: null, stdout: '', stderr: '', errorCode: 'ETIMEDOUT', idleTimedOut: true }, 'idle_timeout'],
    ]) {
      const failFix = await executeDispatchRole({
        repoRoot: tmpDir,
        phaseDir,
        stateFilePath: stateFile,
        role: 'code-fixer',
        config: cfg,
        openFindings: [warnFinding],
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
        asyncSpawn: async () => {
          fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 999;\n');
          return spawnRes;
        },
      });
      assert.equal(failFix.dispatchStatus.kind, 'dispatch_failed');
      assert.equal(failFix.dispatchStatus.reason, expReason);
      assert.deepEqual(failFix.touchedFiles, []);
      assert.equal(fs.readFileSync(path.join(tmpDir, 'src', 'app.ts'), 'utf8').trim(), 'export const val = 1;');
    }

    // 5) Unauthorized public API export change on warning finding -> reverted & flagged; critical finding -> allowed
    const unauthApi = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'code-fixer',
      config: cfg,
      openFindings: [warnFinding],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\nexport const leaked = 2;\n');
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: 'fixed' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(unauthApi.dispatchStatus.kind, 'dispatch_failed');
    assert.match(unauthApi.dispatchStatus.detail, /Unrequested public API export change in: src\/app\.ts/);
    assert.match(unauthApi.guardViolation, /Public API modified: src\/app\.ts/);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'src', 'app.ts'), 'utf8').trim(), 'export const val = 1;');

    const critFinding = { ...warnFinding, id: 'CR-1', severity: 'critical', preDowngradeSeverity: 'critical' };
    const authApi = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'code-fixer',
      config: cfg,
      openFindings: [critFinding],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\nexport const allowedNew = 2;\n');
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: 'fixed' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(authApi.dispatchStatus.kind, 'ok');
    assert.deepEqual(authApi.touchedFiles, ['src/app.ts']);
  });

  test('checklist 3: createAsyncWatchdogSpawn fake-timer idle/total/activity/error/grace branches', async (t) => {
    const { EventEmitter } = require('node:events');
    const childProcess = require('node:child_process');

    const spawnMockChild = (onKill) => {
      const ee = new EventEmitter();
      ee.pid = 0;
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.stdin = { write: () => {}, end: () => {} };
      ee.kill = () => {
        if (onKill) onKill(ee);
      };
      return ee;
    };

    try {
      t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });

      // A) Normal exit before timeout -> no kill, no errorCode
      let currentChild = spawnMockChild();
      t.mock.method(childProcess, 'spawn', () => currentChild);
      const wd = createAsyncWatchdogSpawn({ idleTimeoutMs: 60, pollIntervalMs: 20, totalTimeoutMs: 120 });

      const pA = wd('fake', [], { cwd: tmpDir, input: 'hi' });
      currentChild.stdout.emit('data', Buffer.from('out'));
      currentChild.stderr.emit('data', Buffer.from('err'));
      currentChild.emit('close', 0);
      const resA = await pA;
      assert.deepEqual(resA, { status: 0, stdout: 'out', stderr: 'err', idleTimedOut: false });
      assert.equal('errorCode' in resA, false);

      // B) Activity resets idle clock (40ms + data + 40ms -> alive; +60ms idle -> idleTimedOut)
      let killedB = false;
      currentChild = spawnMockChild((ee) => {
        killedB = true;
        ee.emit('close', null);
      });
      const pB = wd('fake', [], { cwd: tmpDir });
      t.mock.timers.tick(40);
      assert.equal(killedB, false);
      currentChild.stdout.emit('data', 'keepalive');
      t.mock.timers.tick(40);
      assert.equal(killedB, false);
      t.mock.timers.tick(60);
      const resB = await pB;
      assert.equal(killedB, true);
      assert.equal(resB.idleTimedOut, true);
      assert.equal(resB.errorCode, 'ETIMEDOUT');

      // C) Total timeout fires even when stdout keeps arriving
      let killedC = false;
      currentChild = spawnMockChild((ee) => {
        killedC = true;
        ee.emit('close', null);
      });
      const pC = wd('fake', [], { cwd: tmpDir });
      t.mock.timers.tick(40);
      currentChild.stdout.emit('data', 'a');
      t.mock.timers.tick(40);
      currentChild.stderr.emit('data', 'b');
      t.mock.timers.tick(40);
      const resC = await pC;
      assert.equal(killedC, true);
      assert.equal(resC.idleTimedOut, false);
      assert.equal(resC.errorCode, 'ETIMEDOUT');

      // D) Child error with & without code
      currentChild = spawnMockChild();
      const pD1 = wd('fake', [], { cwd: tmpDir });
      currentChild.emit('error', Object.assign(new Error('missing'), { code: 'ENOENT' }));
      assert.deepEqual(await pD1, { status: null, stdout: '', stderr: '', idleTimedOut: false, errorCode: 'ENOENT' });

      currentChild = spawnMockChild();
      const pD2 = wd('fake', [], { cwd: tmpDir });
      currentChild.emit('error', new Error('generic'));
      assert.deepEqual(await pD2, { status: null, stdout: '', stderr: '', idleTimedOut: false, errorCode: 'SPAWN_ERROR' });

      // E) Grace timer settles when child ignores kill and never emits close
      currentChild = spawnMockChild();
      const pE = wd('fake', [], { cwd: tmpDir });
      t.mock.timers.tick(60);
      t.mock.timers.tick(2_000);
      const resE = await pE;
      assert.equal(resE.status, null);
      assert.equal(resE.idleTimedOut, true);
      assert.equal(resE.errorCode, 'ETIMEDOUT');
    } finally {
      t.mock.timers.reset();
      t.mock.restoreAll();
    }
  });
});

describe('dispatch-lane mutation hardening round 4 (targeted checklist 1-6)', () => {
  let tmpDir;
  let phaseDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    phaseDir = path.join(tmpDir, '.planning', 'phases', '05-lane4');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 1;\n');
    fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Plan\n');
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: {
          dispatch_loop: {
            enabled: true,
            zero_warning: false,
            max_rounds: 3,
            max_fixer_files: 5,
            max_total_retries: 2,
            allow_empty_verify: true,
            verify_commands: [],
          },
        },
        review: {
          timeouts: { opencode: 300_000 },
          models: { opencode: 'nararouter/gpt-6-luna-free' },
        },
      }),
    );
    seedCalibrationRecord(tmpDir, 'nararouter/gpt-6-luna-free');
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('checklist 1 & 3: planWithPrompt argv flags, over-cap refusal, resolveLanePlan fail & non-spawn transport', async (t) => {
    const cfg = readDispatchLoopConfig(tmpDir);
    const stateFile = path.join(phaseDir, 'DISPATCH-STATE.json');

    // 1) Read-only role injects --standalone --auto --agent plan; write role injects --standalone --auto WITHOUT --agent plan
    let roArgv = [];
    const roOut = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'check',
      config: cfg,
      openFindings: [],
      readOnlyAgentSupported: true,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async (_bin, argv) => {
        roArgv = argv;
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: '## Result\nPASSED\n' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(roOut.dispatchStatus.kind, 'ok');
    assert.equal(roArgv[0], 'run');
    assert.ok(roArgv.includes('--standalone'));
    assert.ok(roArgv.includes('--auto'));
    assert.ok(roArgv.includes('--agent'));
    assert.ok(roArgv.includes('plan'));

    let wrArgv = [];
    const wrOut = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'revise',
      config: cfg,
      openFindings: [],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async (_bin, argv) => {
        wrArgv = argv;
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: 'revised' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(wrOut.dispatchStatus.kind, 'ok');
    assert.equal(wrArgv[0], 'run');
    assert.ok(wrArgv.includes('--standalone'));
    assert.ok(wrArgv.includes('--auto'));
    assert.equal(wrArgv.includes('--agent'), false);

    // 2) refuseIfOverCap triggered via review.max_prompt_tokens = 10
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: { dispatch_loop: { enabled: true, allow_empty_verify: true } },
        review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' }, max_prompt_tokens: 10 },
      }),
    );
    const overCap = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: stateFile,
      role: 'check',
      config: cfg,
      openFindings: [],
      readOnlyAgentSupported: true,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
    });
    assert.equal(overCap.dispatchStatus.kind, 'dispatch_failed');
    assert.equal(overCap.dispatchStatus.reason, 'unavailable');
    assert.match(overCap.dispatchStatus.detail, /prompt|cap|token/i);

    // 3) Restore config.json (remove max_prompt_tokens: 10) and mock resolveLanePlan: fail & non-spawn transport
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: { dispatch_loop: { enabled: true, allow_empty_verify: true } },
        review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } },
      }),
    );
    const laneInv = require('../gsd-core/bin/lib/review-lane-invocation.cjs');
    const origResolveLanePlan = laneInv.resolveLanePlan;
    const origApplyPromptOverride = laneInv.applyPromptOverride;
    let planMockMode = 'fail';
    try {
      t.mock.method(laneInv, 'resolveLanePlan', () => {
        if (planMockMode === 'fail') return { ok: false, reason: 'bad_plan', detail: 'no model' };
        return { ok: true, plan: { transport: 'http', url: 'http://localhost', body: '{}', argv: [] } };
      });
      t.mock.method(laneInv, 'applyPromptOverride', (p) => p);

      const badPlan = await executeDispatchRole({
        repoRoot: tmpDir,
        phaseDir,
        stateFilePath: stateFile,
        role: 'check',
        config: cfg,
        openFindings: [],
        readOnlyAgentSupported: true,
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
      });
      assert.equal(badPlan.dispatchStatus.kind, 'dispatch_failed');
      assert.equal(badPlan.dispatchStatus.detail, 'bad_plan: no model');

      planMockMode = 'http';
      const httpPlan = await executeDispatchRole({
        repoRoot: tmpDir,
        phaseDir,
        stateFilePath: stateFile,
        role: 'check',
        config: cfg,
        openFindings: [],
        readOnlyAgentSupported: true,
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
      });
      assert.equal(httpPlan.dispatchStatus.kind, 'dispatch_failed');
      assert.equal(httpPlan.dispatchStatus.detail, 'Unsupported lane transport "http" (expected spawn)');
    } finally {
      t.mock.restoreAll();
      laneInv.resolveLanePlan = origResolveLanePlan;
      laneInv.applyPromptOverride = origApplyPromptOverride;
    }
  });

  test('checklist 2 & 5: acquireControllerLock staleMs exact boundary + steal race & UTF-8 4MiB truncation slice', async (t) => {
    // Checklist 2: exact staleMs boundary (mtimeMs === now - staleMs -> throws; now - staleMs - 1 -> steals)
    const lockDir = path.join(phaseDir, 'lock-b');
    fs.mkdirSync(lockDir, { recursive: true });
    const lockPath = path.join(lockDir, 'DISPATCH-LOOP.lock');
    const staleMs = 1000;

    fs.writeFileSync(lockPath, '999999:1:dead\n');
    const stNow = fs.statSync(lockPath).mtimeMs;
    try {
      t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: stNow + staleMs });
      // Exact equality (Date.now() - mtimeMs === staleMs <= staleMs) -> throws!
      assert.throws(() => acquireControllerLock(lockDir, 100, { staleMs }), /Another dispatch-loop controller holds lock/);

      // 1ms past staleMs -> steals! Wait: .steal lock with alive PID -> throws!
      t.mock.timers.tick(1);
      const stealPath = `${lockPath}.steal`;
      fs.writeFileSync(stealPath, `${process.pid}:1:alive\n`);
      assert.throws(() => acquireControllerLock(lockDir, 100, { staleMs }), /Another dispatch-loop controller holds lock/);

      // Remove .steal -> now 1ms past staleMs succeeds!
      fs.unlinkSync(stealPath);
      const rel = acquireControllerLock(lockDir, 100, { staleMs });
      rel();
    } finally {
      t.mock.timers.reset();
      t.mock.restoreAll();
    }

    // Checklist 5: UTF-8 4MiB capture cap (remain > 0 partial multi-byte slice + remain === 0 drop)
    const { EventEmitter } = require('node:events');
    const childProcess = require('node:child_process');
    try {
      t.mock.method(childProcess, 'spawn', () => {
        const ee = new EventEmitter();
        ee.pid = 0;
        ee.stdout = new EventEmitter();
        ee.stderr = new EventEmitter();
        ee.stdin = { write: () => {}, end: () => {} };
        ee.kill = () => {};
        queueMicrotask(() => {
          const nearCap = 'a'.repeat(4 * 1024 * 1024 - 2);
          ee.stdout.emit('data', nearCap);
          ee.stdout.emit('data', 'éé'); // 2-byte char sliced cleanly to 2 bytes at 4MiB cap
          ee.stdout.emit('data', 'ignored'); // stdoutBytes >= MAX_CAPTURE_BYTES
          ee.stderr.emit('data', nearCap);
          ee.stderr.emit('data', 'éé');
          ee.stderr.emit('data', 'ignored');
          ee.emit('close', 0);
        });
        return ee;
      });
      const wd = createAsyncWatchdogSpawn({ idleTimeoutMs: 500, totalTimeoutMs: 1000 });
      const res = await wd('fake', [], { cwd: tmpDir });
      assert.equal(res.status, 0);
      assert.equal(Buffer.byteLength(res.stdout, 'utf8'), 4 * 1024 * 1024);
      assert.equal(Buffer.byteLength(res.stderr, 'utf8'), 4 * 1024 * 1024);
      assert.equal(res.stdout.endsWith('é'), true);
      assert.equal(res.stdout.includes('ignored'), false);
    } finally {
      t.mock.restoreAll();
    }
  });

  test('checklist 4 & 6: verifySkipped 4-combo truth table & verifyCreatedDirty + fixerOnlyDirtyFiles across rounds', async () => {
    const { createInitialLoopState, saveDispatchState } = require('../gsd-core/bin/lib/dispatch/loop.cjs');

    // Checklist 4: 4-combination truth table on terminal CONVERGED state
    const combos = [
      [{ verifySkipped: false, verify_skipped: false }, true, false],
      [{ verifySkipped: true }, true, true],
      [{ verify_skipped: true }, true, true],
      [{}, true, false],
    ];
    let idx = 0;
    for (const [flags, expOk, expSkipped] of combos) {
      idx += 1;
      const d = path.join(tmpDir, '.planning', 'phases', `05-vs-${idx}`);
      fs.mkdirSync(d, { recursive: true });
      saveDispatchState(path.join(d, 'DISPATCH-STATE.json'), {
        ...createInitialLoopState('plan-check', { zeroWarning: false, maxRounds: 3, maxTotalRetries: 2 }),
        state: 'CONVERGED',
        configSnapshot: { verifyCommands: [], allowEmptyVerify: true, maxFixerFiles: 5 },
        ...flags,
      });
      const r = await runDispatchLoopController({
        repoRoot: tmpDir,
        phaseDir: d,
        mode: 'plan-check',
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
      });
      assert.equal(r.ok, expOk);
      assert.equal(r.verifySkipped, expSkipped);
    }

    // Checklist 6: verify creates dirty file + fixer modifies src/app.ts in R1 -> both tracked separately into R2
    fs.writeFileSync(path.join(tmpDir, 'base.txt'), 'base\n');
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: {
          dispatch_loop: {
            enabled: true,
            zero_warning: false,
            max_rounds: 3,
            max_fixer_files: 5,
            max_total_retries: 2,
            verify_commands: ['node -v > verify-artifact.txt'],
          },
        },
        review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } },
      }),
    );

    let call = 0;
    const dirtyRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'code-review',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        call += 1;
        if (call === 1) {
          return {
            status: 0,
            stdout: `${JSON.stringify({
              type: 'text',
              part: { text: '### CR-01: Fix val\nsrc/app.ts:1 fix value\n' },
            })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        if (call === 2) {
          fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const val = 2;\n');
          return {
            status: 0,
            stdout: `${JSON.stringify({ type: 'text', part: { text: 'fixed' } })}\n`,
            stderr: '',
            idleTimedOut: false,
          };
        }
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text: '## Summary\nNo issues found.\n' } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(
      dirtyRes.ok,
      true,
      JSON.stringify({
        err: dirtyRes.error,
        esc: dirtyRes.state?.escalationReason,
        fail: dirtyRes.state?.failureReason,
      }),
    );
    assert.equal(dirtyRes.state.state, 'CONVERGED');
    assert.ok(dirtyRes.state.verifyDirtyFiles.includes('verify-artifact.txt'));
    assert.ok(dirtyRes.state.expectedDirtyFiles.includes('src/app.ts'));
    assert.ok(dirtyRes.state.expectedDirtyFiles.includes('verify-artifact.txt'));
    assert.ok(dirtyRes.state.expectedDirtyFiles.includes('base.txt'));
  });

  test('GATE-02 & GATE-03 wiring: unset cfg.model fail-closed, calibration mismatch/missing, logbook force audit & worker isolation', async (t) => {
    const { LOGBOOK_FILENAME, aggregateForceLogbookEntries } = require('../gsd-core/bin/lib/dispatch/logbook.cjs');

    // 1) cfg.model unset (undefined) -> fail-closed (no silent calibration bypass!)
    const configLoader = require('../gsd-core/bin/lib/config-loader.cjs');
    try {
      t.mock.method(configLoader, 'loadConfig', () => ({
        workflow: { dispatch_loop: { enabled: true, allow_empty_verify: true } },
        review: { timeouts: { opencode: 300_000 }, models: {} },
      }));
      const unsetRes = await runDispatchLoopController({
        repoRoot: tmpDir,
        phaseDir,
        mode: 'plan-check',
        isolationOverride: () => ({ ok: true, mode: 'none' }),
        hasBinaryOverride: () => true,
      });
      assert.equal(unsetRes.ok, false);
      assert.match(unsetRes.error, /Calibration check failed: model is empty/);
    } finally {
      t.mock.restoreAll();
    }

    // 2) Missing DISPATCH-CALIBRATION.json -> fail-closed
    fs.unlinkSync(path.join(tmpDir, '.planning', 'DISPATCH-CALIBRATION.json'));
    const missingCal = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
    });
    assert.equal(missingCal.ok, false);
    assert.equal(missingCal.verifySkipped, false);
    assert.equal(missingCal.state.mode, 'plan-check');
    assert.equal(missingCal.state.zeroWarning, false);
    assert.equal(missingCal.state.autoMode, false);
    assert.match(missingCal.error, /Missing calibration record/);

    // 2c) SEC-01 / IN-01: direct executeDispatchRole calls also fail closed without calibration (and never spawn)
    let directSpawnCalled = false;
    const directMissingCal = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: path.join(phaseDir, 'DISPATCH-STATE.json'),
      role: 'check',
      config: readDispatchLoopConfig(tmpDir),
      openFindings: [],
      readOnlyAgentSupported: true,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        directSpawnCalled = true;
        return { status: 0, stdout: '## Result\nPASSED\n', stderr: '' };
      },
    });
    assert.equal(directMissingCal.dispatchStatus.kind, 'dispatch_failed');
    assert.match(directMissingCal.dispatchStatus.detail ?? '', /Missing calibration record/);
    assert.equal(directSpawnCalled, false);

    // Expired calibration on direct executeDispatchRole -> fail closed
    const calPath = path.join(tmpDir, '.planning', 'DISPATCH-CALIBRATION.json');
    fs.writeFileSync(
      calPath,
      JSON.stringify({
        model: 'nararouter/gpt-6-luna-free',
        baselineModel: 'nararouter/gpt-6-luna-free',
        calibratedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
        ttlMs: 7 * 24 * 60 * 60 * 1000,
        passed: true,
        totalSamples: 20,
        parseErrors: 0,
        criticalDeviations: 0,
        warningDeviations: 0,
        reasons: [],
      }),
    );
    const directExpiredCal = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: path.join(phaseDir, 'DISPATCH-STATE.json'),
      role: 'check',
      config: readDispatchLoopConfig(tmpDir),
      openFindings: [],
      readOnlyAgentSupported: true,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        directSpawnCalled = true;
        return { status: 0, stdout: '## Result\nPASSED\n', stderr: '' };
      },
    });
    assert.equal(directExpiredCal.dispatchStatus.kind, 'dispatch_failed');
    assert.match(directExpiredCal.dispatchStatus.detail ?? '', /expired/i);
    assert.equal(directSpawnCalled, false);

    // Failed/drifted calibration on direct executeDispatchRole -> fail closed
    fs.writeFileSync(
      calPath,
      JSON.stringify({
        model: 'nararouter/gpt-6-luna-free',
        baselineModel: 'nararouter/gpt-6-luna-free',
        calibratedAt: new Date().toISOString(),
        ttlMs: 7 * 24 * 60 * 60 * 1000,
        passed: false,
        totalSamples: 20,
        parseErrors: 1,
        criticalDeviations: 0,
        warningDeviations: 0,
        reasons: ['CAL-01: drift'],
      }),
    );
    const directDriftedCal = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: path.join(phaseDir, 'DISPATCH-STATE.json'),
      role: 'check',
      config: readDispatchLoopConfig(tmpDir),
      openFindings: [],
      readOnlyAgentSupported: true,
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        directSpawnCalled = true;
        return { status: 0, stdout: '## Result\nPASSED\n', stderr: '' };
      },
    });
    assert.equal(directDriftedCal.dispatchStatus.kind, 'dispatch_failed');
    assert.match(directDriftedCal.dispatchStatus.detail ?? '', /failed/i);
    assert.equal(directSpawnCalled, false);

    // 2b) Re-seed calibration; corrupt logbook tail -> fail-closed pre-flight
    seedCalibrationRecord(tmpDir, 'nararouter/gpt-6-luna-free');
    const lbPath = path.join(phaseDir, LOGBOOK_FILENAME);
    fs.writeFileSync(lbPath, '{"half":true', 'utf8');
    const badTail = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
    });
    assert.equal(badTail.ok, false);
    assert.equal(badTail.verifySkipped, false);
    assert.equal(badTail.state.mode, 'plan-check');
    assert.match(badTail.error, /missing trailing newline/);
    fs.unlinkSync(lbPath);

    // 3) --force with whitespace forceReason -> defaults to 'manual-force-cli'; converged & logbook assertions
    const forceRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir,
      mode: 'plan-check',
      force: true,
      forceReason: '   ',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => ({
        status: 0,
        stdout: `${JSON.stringify({ type: 'text', part: { text: 'VERDICT: PASS\n' } })}\n`,
        stderr: '',
        idleTimedOut: false,
      }),
    });
    assert.equal(forceRes.ok, true);
    assert.equal(fs.existsSync(lbPath), true);
    const { splitLines } = require('../gsd-core/bin/lib/text-lines.cjs');
    const lbLines = splitLines(fs.readFileSync(lbPath, 'utf8').trim()).map((l) => JSON.parse(l));
    assert.equal(lbLines.length, 2);
    assert.equal(lbLines[0].event, 'force_run');
    assert.equal(lbLines[0].phase, path.basename(phaseDir));
    assert.equal(lbLines[0].mode, 'plan-check');
    assert.equal(lbLines[0].state, 'IDLE');
    assert.equal(lbLines[0].forced, true);
    assert.equal(lbLines[0].reason, 'manual-force-cli');
    assert.equal(lbLines[1].event, 'converged');
    assert.equal(lbLines[1].phase, path.basename(phaseDir));
    assert.equal(lbLines[1].mode, 'plan-check');
    assert.equal(lbLines[1].state, 'CONVERGED');
    assert.equal(typeof lbLines[1].stateSeq, 'number');
    assert.equal(lbLines[1].reason, undefined);

    const agg = aggregateForceLogbookEntries(path.join(tmpDir, '.planning', 'phases'));
    assert.equal(agg.ok, true);
    assert.equal(agg.entries.length, 1);
    assert.equal(agg.entries[0].entry.reason, 'manual-force-cli');

    // 3b) Non-converged round_complete & escalated logbook events
    const lbEscDir = path.join(tmpDir, '.planning', 'phases', '05-lb-esc');
    fs.mkdirSync(lbEscDir, { recursive: true });
    fs.writeFileSync(path.join(lbEscDir, '05-01-PLAN.md'), '# Plan\n\n### Task 1: task-1\npersistence\n');
    const escRes = await runDispatchLoopController({
      repoRoot: tmpDir,
      phaseDir: lbEscDir,
      mode: 'plan-check',
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async (bin, argv) => {
        const isCheck = Array.isArray(argv) && argv.includes('plan');
        const text = isCheck
          ? [
              '## Issues',
              '- severity: BLOCKER',
              '  plan: 05-01',
              '  task: task-1',
              '  required_property: persistence',
              '  description: unresolved blocker',
              'VERDICT: FAIL',
            ].join('\n')
          : 'revised';
        return {
          status: 0,
          stdout: `${JSON.stringify({ type: 'text', part: { text } })}\n`,
          stderr: '',
          idleTimedOut: false,
        };
      },
    });
    assert.equal(escRes.ok, false, escRes.error || escRes.state?.escalationReason);
    assert.equal(escRes.state.state, 'ESCALATED');
    const escLines = splitLines(fs.readFileSync(path.join(lbEscDir, LOGBOOK_FILENAME), 'utf8').trim()).map((l) =>
      JSON.parse(l),
    );
    assert.ok(escLines.some((e) => e.event === 'round_complete' && e.state === 'REVISING'));
    assert.equal(escLines.at(-1).event, 'escalated');
    assert.equal(escLines.at(-1).state, 'ESCALATED');
    assert.ok(typeof escLines.at(-1).reason === 'string' && escLines.at(-1).reason.length > 0);

    // 4) Worker modifying DISPATCH-LOGBOOK.jsonl triggers ESCALATED & restores logbook
    const beforeLb = fs.readFileSync(lbPath, 'utf8');
    const workerOut = await executeDispatchRole({
      repoRoot: tmpDir,
      phaseDir,
      stateFilePath: path.join(phaseDir, 'DISPATCH-STATE.json'),
      role: 'revise',
      config: readDispatchLoopConfig(tmpDir),
      openFindings: [],
      isolationOverride: () => ({ ok: true, mode: 'none' }),
      hasBinaryOverride: () => true,
      asyncSpawn: async () => {
        fs.writeFileSync(lbPath, '{"tampered":true}\n');
        return { status: 0, stdout: 'revised', stderr: '', idleTimedOut: false };
      },
    });
    assert.equal(workerOut.dispatchStatus.kind, 'dispatch_failed');
    assert.match(workerOut.guardViolation, /Protected planning files modified/);
    assert.equal(fs.readFileSync(lbPath, 'utf8'), beforeLb);
  });
});
