const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanup } = require('./helpers.cjs');

const {
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_IDLE_POLL_MS,
  DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS,
  readNumStrict,
  readBoolStrict,
  strictReadDispatchLoopConfig,
  resolveInstallRoot,
  collectPhasePlanFiles,
  collectExtraProtectedPaths,
  assembleRolePrompt,
  extractOpenCodeSessionId,
  parseRevisionConflictFromOutput,
  parseGitPorcelainZPaths,
  computeLockStaleMs,
  isLockOwnerActive,
  parseIsolationQueryStdout,
  buildControllerConfigSnapshot,
  detectControllerConfigMismatch,
  injectOpenCodeArgv,
} = require('../gsd-core/bin/lib/dispatch/lane-pure.cjs');

function makeTempDir(prefix = 'gsd-lp-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('lane-pure constants and primitive strict readers', () => {
  assert.equal(DEFAULT_IDLE_TIMEOUT_MS, 90_000);
  assert.equal(DEFAULT_IDLE_POLL_MS, 2_000);
  assert.equal(DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS, 300_000);

  assert.deepEqual(readNumStrict({}, 'max_rounds', 3, 1, 5), { ok: true, value: 3 });
  assert.deepEqual(readNumStrict({ max_rounds: 1 }, 'max_rounds', 3, 1, 5), { ok: true, value: 1 });
  assert.deepEqual(readNumStrict({ max_rounds: 5 }, 'max_rounds', 3, 1, 5), { ok: true, value: 5 });
  assert.equal(readNumStrict({ max_rounds: 0 }, 'max_rounds', 3, 1, 5).ok, false);
  assert.equal(readNumStrict({ max_rounds: 6 }, 'max_rounds', 3, 1, 5).ok, false);
  assert.equal(readNumStrict({ max_rounds: 2.5 }, 'max_rounds', 3, 1, 5).ok, false);
  assert.equal(readNumStrict({ max_rounds: '3' }, 'max_rounds', 3, 1, 5).ok, false);
  const noMaxErr = readNumStrict({ x: 0 }, 'x', 1, 1);
  assert.equal(noMaxErr.ok, false);
  assert.match(noMaxErr.error, /expected integer >= 1$/);
  const withMaxErr = readNumStrict({ x: 9 }, 'x', 1, 1, 5);
  assert.equal(withMaxErr.ok, false);
  assert.match(withMaxErr.error, /and <= 5$/);

  assert.deepEqual(readBoolStrict({}, 'enabled', false), { ok: true, value: false });
  assert.deepEqual(readBoolStrict({ enabled: true }, 'enabled', false), { ok: true, value: true });
  const badBool = readBoolStrict({ enabled: 'true' }, 'enabled', false);
  assert.equal(badBool.ok, false);
  assert.match(badBool.error, /expected boolean/);
});

test('strictReadDispatchLoopConfig validates defaults, unknown keys, types, and bounds', () => {
  const dir = makeTempDir();
  try {
    fs.mkdirSync(path.join(dir, '.planning'), { recursive: true });

    // 1) Minimal config -> defaults
    fs.writeFileSync(
      path.join(dir, '.planning', 'config.json'),
      JSON.stringify({ review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/glm-5.3-flash-free' } } }),
      'utf8',
    );
    const defRes = strictReadDispatchLoopConfig(dir);
    assert.equal(defRes.ok, true);
    assert.equal(defRes.config.enabled, false);
    assert.equal(defRes.config.zeroWarning, false);
    assert.equal(defRes.config.maxRounds, 3);
    assert.equal(defRes.config.maxFixerFiles, 5);
    assert.equal(defRes.config.maxTotalRetries, 2);
    assert.deepEqual(defRes.config.verifyCommands, []);
    assert.equal(defRes.config.verifyTimeoutMs, 120_000);
    assert.equal(defRes.config.allowEmptyVerify, false);
    assert.equal(defRes.config.idleTimeoutMs, DEFAULT_IDLE_TIMEOUT_MS);
    assert.equal(defRes.config.totalTimeoutMs, DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS);
    assert.equal(defRes.config.model, 'nararouter/glm-5.3-flash-free');

    // 2) Full valid config
    fs.writeFileSync(
      path.join(dir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: {
          dispatch_loop: {
            enabled: true,
            zero_warning: true,
            allow_empty_verify: true,
            max_rounds: 2,
            max_fixer_files: 10,
            max_total_retries: 1,
            verify_commands: ['  npm test  ', ''],
            verify_timeout_ms: 5000,
            idle_timeout_ms: 1000,
          },
        },
        review: {
          timeouts: { opencode: 45000 },
          models: { opencode: '  nararouter/glm-5.3-flash-free  ' },
        },
      }),
      'utf8',
    );
    const fullRes = strictReadDispatchLoopConfig(dir);
    assert.equal(fullRes.ok, true);
    assert.equal(fullRes.config.enabled, true);
    assert.equal(fullRes.config.zeroWarning, true);
    assert.deepEqual(fullRes.config.verifyCommands, ['npm test']);
    assert.equal(fullRes.config.totalTimeoutMs, 45000);
    assert.equal(fullRes.config.model, 'nararouter/glm-5.3-flash-free');

    // 3) Invalid cases
    const badConfigs = [
      [{ review: 'not-obj' }, /Invalid config review/],
      [{ review: [] }, /Invalid config review/],
      [{ review: { unknown_key: 1 } }, /Unknown config key review\.unknown_key/],
      [{ workflow: { dispatch_loop: 'bad' } }, /Invalid config workflow\.dispatch_loop/],
      [{ workflow: { dispatch_loop: [] } }, /Invalid config workflow\.dispatch_loop/],
      [{ workflow: { dispatch_loop: { extra_key: true } } }, /Unknown config key workflow\.dispatch_loop\.extra_key/],
      [{ workflow: { dispatch_loop: { enabled: 'yes' } } }, /enabled/],
      [{ workflow: { dispatch_loop: { max_rounds: 99 } } }, /max_rounds/],
      [{ workflow: { dispatch_loop: { verify_commands: 'npm test' } } }, /expected string\[\]/],
      [{ workflow: { dispatch_loop: { verify_commands: [123] } } }, /all entries must be strings/],
      [{ review: { timeouts: 'bad' } }, /Invalid config review\.timeouts/],
      [{ review: { timeouts: { opencode: 300_000 }, models: [] } }, /Invalid config review\.models/],
      [{ review: { timeouts: { opencode: 50 } } }, /review\.timeouts\.opencode/],
      [{ review: { timeouts: { opencode: 700000 } } }, /review\.timeouts\.opencode/],
      [{ review: { timeouts: { opencode: 300_000 }, models: { opencode: '   ' } } }, /review\.models\.opencode/],
    ];
    for (const [cfgObj, errRe] of badConfigs) {
      fs.writeFileSync(path.join(dir, '.planning', 'config.json'), JSON.stringify(cfgObj), 'utf8');
      const r = strictReadDispatchLoopConfig(dir);
      assert.equal(r.ok, false);
      assert.match(r.error, errRe);
    }

    // 4) Malformed JSON -> fail-closed
    fs.writeFileSync(path.join(dir, '.planning', 'config.json'), '{bad json', 'utf8');
    const badJson = strictReadDispatchLoopConfig(dir);
    assert.equal(badJson.ok, false);
  } finally {
    cleanup(dir);
  }
});

test('extractOpenCodeSessionId, parseRevisionConflictFromOutput, and parseGitPorcelainZPaths', () => {
  // Session ID extraction
  assert.equal(extractOpenCodeSessionId('not json\n{"sessionID":"ses_abc"}\n'), 'ses_abc');
  assert.equal(extractOpenCodeSessionId('{"session_id":"  ses_xyz  "}\n'), 'ses_xyz');
  assert.equal(extractOpenCodeSessionId('{"sessionID":"   "}\n{broken\n'), undefined);

  // Revision conflict parsing
  assert.equal(parseRevisionConflictFromOutput('plain text'), null);
  assert.equal(parseRevisionConflictFromOutput('REVISION_CONFLICT bad_header required_property: a conflicts with: b'), null);
  assert.equal(parseRevisionConflictFromOutput('REVISION_CONFLICT scope/07-01 required_property:   conflicts with: b'), null);
  const conflict = parseRevisionConflictFromOutput(
    'line1\r\nREVISION_CONFLICT scope/plan_1 — required_property: must keep X conflicts with: locked Y alternatives: option A\r\n',
  );
  assert.deepEqual(conflict, {
    dimension: 'scope',
    target: 'plan_1',
    requiredProperty: 'must keep X',
    conflictsWith: 'locked Y',
    alternatives: 'option A',
  });

  // Porcelain-z parsing including rename/copy skipNext
  const zOut = ' M src\\a.ts\0R  new.ts\0old.ts\0C  copy.ts\0orig.ts\0?? untracked.txt\0x\0';
  assert.deepEqual(parseGitPorcelainZPaths(zOut), ['src/a.ts', 'new.ts', 'copy.ts', 'untracked.txt']);
  assert.deepEqual(parseGitPorcelainZPaths(''), []);
});

test('collectPhasePlanFiles, collectExtraProtectedPaths, resolveInstallRoot, and assembleRolePrompt', () => {
  const dir = makeTempDir();
  try {
    const phaseDir = path.join(dir, '.planning', 'phases', '07-test');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(phaseDir, '07-01-PLAN.md'), '# Plan\n', 'utf8');
    fs.writeFileSync(path.join(phaseDir, '07-01-SUMMARY.md'), '# Summary\n', 'utf8');

    const plans = collectPhasePlanFiles(dir, phaseDir);
    assert.deepEqual(plans, ['.planning/phases/07-test/07-01-PLAN.md']);
    assert.deepEqual(collectPhasePlanFiles(dir, path.join(dir, 'missing')), []);

    const statePath = path.join(phaseDir, 'DISPATCH-STATE.json');
    const checkProtected = collectExtraProtectedPaths(dir, phaseDir, statePath, 'check');
    assert.ok(checkProtected.includes('.planning/phases/07-test/DISPATCH-STATE.json'));
    assert.ok(checkProtected.includes('.planning/phases/07-test/DISPATCH-LOGBOOK.jsonl'));
    assert.ok(checkProtected.includes('.planning/phases/07-test/07-01-PLAN.md'));
    assert.ok(checkProtected.includes('.planning/phases/07-test/07-01-SUMMARY.md'));

    const reviseProtected = collectExtraProtectedPaths(dir, phaseDir, statePath, 'revise');
    assert.equal(reviseProtected.includes('.planning/phases/07-test/07-01-PLAN.md'), false);
    assert.ok(reviseProtected.includes('.planning/phases/07-test/07-01-SUMMARY.md'));

    const outsideProtected = collectExtraProtectedPaths(dir, path.join(os.tmpdir(), 'outside-dir'), path.join(os.tmpdir(), 'outside.json'), 'check');
    assert.deepEqual(outsideProtected, []);

    const root = resolveInstallRoot(process.cwd());
    assert.equal(fs.existsSync(path.join(root, 'agents', 'gsd-plan-checker.md')), true);

    const checkPrompt = assembleRolePrompt({
      repoRoot: process.cwd(),
      phaseDir,
      role: 'check',
      zeroWarning: false,
      openFindings: [{ id: 'BL-1', severity: 'critical', description: 'Fix it', evidenceFile: 'src/a.ts', evidenceLine: 10 }],
      extraInstructions: 'Extra note',
    });
    assert.match(checkPrompt, /# Dispatch Role: check/);
    assert.match(checkPrompt, /Allowed paths: NONE \(read-only role\)/);
    assert.match(checkPrompt, /## Issues/);
    assert.match(checkPrompt, /\[critical\] BL-1: Fix it \(src\/a\.ts:10\)/);
    assert.match(checkPrompt, /## Additional Instructions\nExtra note/);

    const revisePrompt = assembleRolePrompt({
      repoRoot: process.cwd(),
      phaseDir,
      role: 'revise',
      zeroWarning: true,
      openFindings: [{ id: 'WR-1', severity: 'warning', description: 'Warn item' }],
      allowedPaths: ['.planning/phases/07-test/07-01-PLAN.md'],
    });
    assert.match(revisePrompt, /Allowed paths: \.planning\/phases\/07-test\/07-01-PLAN\.md/);
    assert.match(revisePrompt, /Strict Zero-Warning Rule/);

    const reviewPrompt = assembleRolePrompt({
      repoRoot: process.cwd(),
      phaseDir,
      role: 'code-review',
      zeroWarning: false,
      openFindings: [],
    });
    assert.match(reviewPrompt, /### CR\|BL\|WR\|IN-NN/);
  } finally {
    cleanup(dir);
  }
});

test('computeLockStaleMs, isLockOwnerActive, parseIsolationQueryStdout, and detectControllerConfigMismatch', () => {
  assert.equal(computeLockStaleMs(10_000), 240_000);
  assert.equal(computeLockStaleMs(150_000, 50_000), 300_000);
  assert.equal(computeLockStaleMs(10_000, 10_000, 5_000), 5_000);

  assert.equal(isLockOwnerActive(1000, 6000, 5000, '999:1000:tok', () => false), true);
  assert.equal(isLockOwnerActive(1000, 6001, 5000, '999:1000:tok', () => false), false);
  assert.equal(isLockOwnerActive(1000, 6001, 5000, '999:1000:tok', (pid) => pid === 999), true);

  assert.deepEqual(parseIsolationQueryStdout('{"isolation":"none"}', false), { ok: true, mode: 'none' });
  assert.deepEqual(parseIsolationQueryStdout('{"isolation":"harness-worktree","isWorktree":true}', false), { ok: true, mode: 'harness-worktree' });
  assert.deepEqual(parseIsolationQueryStdout('{"isolation":"orchestrator-worktree"}', true), { ok: true, mode: 'orchestrator-worktree' });
  assert.equal(parseIsolationQueryStdout('{"isolation":"harness-worktree"}', false).ok, false);
  assert.equal(parseIsolationQueryStdout('{"isolation":"unknown"}', false).ok, false);
  assert.equal(parseIsolationQueryStdout('{bad', false).ok, false);

  const cfg = {
    enabled: true,
    zeroWarning: false,
    maxRounds: 3,
    maxFixerFiles: 5,
    maxTotalRetries: 2,
    verifyCommands: ['npm test'],
    verifyTimeoutMs: 120_000,
    allowEmptyVerify: false,
    idleTimeoutMs: 90_000,
    totalTimeoutMs: 300_000,
  };
  const snap = buildControllerConfigSnapshot(cfg);
  assert.deepEqual(snap, { verifyCommands: ['npm test'], allowEmptyVerify: false, maxFixerFiles: 5 });

  const baseState = { mode: 'plan-check', zeroWarning: false, maxRounds: 3, maxTotalRetries: 2, autoMode: false, configSnapshot: snap };
  assert.equal(detectControllerConfigMismatch(baseState, 'plan-check', cfg, false, snap).mismatch, false);
  assert.equal(detectControllerConfigMismatch(baseState, 'code-review', cfg, false, snap).mismatch, true);
  assert.equal(detectControllerConfigMismatch(baseState, 'plan-check', cfg, true, snap).mismatch, true);
  assert.match(
    detectControllerConfigMismatch(baseState, 'plan-check', cfg, false, { ...snap, maxFixerFiles: 9 }).reason,
    /verify\/fixer config mismatch/,
  );

  assert.deepEqual(injectOpenCodeArgv(['run', '--model', 'm'], true, true), ['run', '--standalone', '--auto', '--agent', 'plan', '--model', 'm']);
  assert.deepEqual(injectOpenCodeArgv(['run', '--standalone', '--auto', '--model', 'm'], false, true), ['run', '--standalone', '--auto', '--model', 'm']);
  assert.deepEqual(injectOpenCodeArgv(['exec', '--model', 'm'], true, true), ['--agent', 'plan', 'exec', '--model', 'm']);
  assert.deepEqual(injectOpenCodeArgv(['exec', '--model', 'm'], true, false), ['exec', '--model', 'm']);
});
