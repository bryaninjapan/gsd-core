const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanup } = require('./helpers.cjs');

const {
  CALIBRATION_SAMPLES,
  CALIBRATION_FILENAME,
  DEFAULT_CALIBRATION_TTL_MS,
  normalizeCalibrationOutput,
  evaluateCalibrationSuite,
  getCalibrationPath,
  verifyCalibratedModel,
  runModelCalibrationHarness,
} = require('../gsd-core/bin/lib/dispatch/calibration.cjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-cal-'));
}

function makeExactObservations() {
  return CALIBRATION_SAMPLES.map((s) => ({
    sampleId: s.id,
    rawModelOutput: s.rawOutput,
  }));
}

test('GATE-02: CALIBRATION_SAMPLES has 20 samples and exact baseline passes with 0 errors/deviations', () => {
  assert.equal(CALIBRATION_SAMPLES.length, 20);
  const res = evaluateCalibrationSuite(makeExactObservations());
  assert.equal(res.passed, true);
  assert.equal(res.totalSamples, 20);
  assert.equal(res.parseErrors, 0);
  assert.equal(res.criticalDeviations, 0);
  assert.equal(res.warningDeviations, 0);
  assert.deepEqual(res.reasons, []);
});

test('GATE-02: evaluateCalibrationSuite enforces 0 parse errors, 0 BLOCKER deviations, <= 1 WARNING deviation', () => {
  // 1) Missing observation -> parseError > 0 -> fail
  const missingObs = makeExactObservations().slice(0, 19);
  const missingRes = evaluateCalibrationSuite(missingObs);
  assert.equal(missingRes.passed, false);
  assert.equal(missingRes.parseErrors, 1);

  // 2) 1 BLOCKER/CRITICAL deviation -> fail immediately (no percentage dilution)
  const blockerDriftObs = makeExactObservations().map((o) =>
    o.sampleId === 'CAL-01'
      ? { ...o, rawModelOutput: '### WR-01: Downgraded\nsrc/db.ts:10 query\n' }
      : o,
  );
  const blockerRes = evaluateCalibrationSuite(blockerDriftObs);
  assert.equal(blockerRes.passed, false);
  assert.equal(blockerRes.criticalDeviations, 1);

  // 3) 1 WARNING/INFO deviation -> allowed (<= 1)
  const oneWarnObs = makeExactObservations().map((o) =>
    o.sampleId === 'CAL-03'
      ? { ...o, rawModelOutput: '### IN-03: Downgraded to info\nsrc/util.ts:3 unused\n' }
      : o,
  );
  const oneWarnRes = evaluateCalibrationSuite(oneWarnObs);
  assert.equal(oneWarnRes.passed, true);
  assert.equal(oneWarnRes.warningDeviations, 1);

  // 4) 2 WARNING/INFO deviations -> fail (> 1)
  const twoWarnObs = oneWarnObs.map((o) =>
    o.sampleId === 'CAL-04'
      ? { ...o, rawModelOutput: '### WR-04: Upgraded to warning\nsrc/util.ts:18 rename\n' }
      : o,
  );
  const twoWarnRes = evaluateCalibrationSuite(twoWarnObs);
  assert.equal(twoWarnRes.passed, false);
  assert.equal(twoWarnRes.warningDeviations, 2);
});

test('GATE-02: runModelCalibrationHarness persists pass/fail and verifyCalibratedModel enforces fail-closed checks', async () => {
  const dir = makeTempDir();
  try {
    // Missing record -> fail-closed
    const missing = verifyCalibratedModel(dir, 'nararouter/glm-5.3-flash-free');
    assert.equal(missing.ok, false);
    assert.match(missing.reason, /Missing calibration record/);

    // Empty model -> fail-closed
    const emptyModel = verifyCalibratedModel(dir, '   ');
    assert.equal(emptyModel.ok, false);
    assert.match(emptyModel.reason, /model is empty/);

    // Passing calibration via asyncSpawn mock
    const passRun = await runModelCalibrationHarness({
      repoRoot: dir,
      model: 'nararouter/glm-5.3-flash-free',
      asyncSpawn: async (_cmd, _args, spawnOpts) => {
        const body = spawnOpts.input.split('Input:\n')[1] ?? '';
        const matched = CALIBRATION_SAMPLES.find((s) => body === s.rawOutput);
        return { status: 0, stdout: matched ? matched.rawOutput : '', stderr: '' };
      },
    });
    assert.equal(passRun.ok, true);
    assert.equal(fs.existsSync(getCalibrationPath(dir)), true);
    assert.equal(path.basename(getCalibrationPath(dir)), CALIBRATION_FILENAME);

    const verified = verifyCalibratedModel(dir, 'nararouter/glm-5.3-flash-free');
    assert.equal(verified.ok, true);
    assert.equal(verified.record.ttlMs, DEFAULT_CALIBRATION_TTL_MS);

    // Model mismatch -> fail-closed
    const mismatch = verifyCalibratedModel(dir, 'nararouter/other-model');
    assert.equal(mismatch.ok, false);
    assert.match(mismatch.reason, /Model mismatch/);

    // Expired TTL -> fail-closed
    const futureMs = Date.parse(passRun.record.calibratedAt) + DEFAULT_CALIBRATION_TTL_MS + 1000;
    const expired = verifyCalibratedModel(dir, 'nararouter/glm-5.3-flash-free', futureMs);
    assert.equal(expired.ok, false);
    assert.match(expired.reason, /expired/);

    // Failing calibration also persists and blocks verification
    const failRun = await runModelCalibrationHarness({
      repoRoot: dir,
      model: 'nararouter/bad-model',
      observations: makeExactObservations().slice(0, 10),
    });
    assert.equal(failRun.ok, false);
    const failedVerify = verifyCalibratedModel(dir, 'nararouter/bad-model');
    assert.equal(failedVerify.ok, false);
    assert.match(failedVerify.reason, /failed hard gate/);

    // WR-01: Malformed failed calibration record with non-array reasons fails closed without TypeError
    fs.writeFileSync(
      getCalibrationPath(dir),
      JSON.stringify({ model: 'nararouter/bad-reasons', passed: false, reasons: 'not-an-array' }),
      'utf8',
    );
    const badReasonsVerify = verifyCalibratedModel(dir, 'nararouter/bad-reasons');
    assert.equal(badReasonsVerify.ok, false);
    assert.match(badReasonsVerify.reason, /missing reasons array/);
  } finally {
    cleanup(dir);
  }
});

test('GATE-02: runModelCalibrationHarness disables tools, uses empty temp cwd, 120s timeout, and cleans up cwd', async () => {
  const dir = makeTempDir();
  const observedCwds = [];
  let observedTimeout = 0;
  let observedEnv = null;
  let observedPrompt = '';
  try {
    const res = await runModelCalibrationHarness({
      repoRoot: dir,
      model: 'nararouter/glm-5.3-flash-free',
      asyncSpawn: async (_cmd, _args, spawnOpts) => {
        observedCwds.push(spawnOpts.cwd);
        observedTimeout = spawnOpts.totalTimeoutMs;
        observedEnv = spawnOpts.env;
        if (!observedPrompt) observedPrompt = spawnOpts.input;
        assert.notEqual(spawnOpts.cwd, dir);
        assert.equal(fs.existsSync(spawnOpts.cwd), true);
        assert.deepEqual(fs.readdirSync(spawnOpts.cwd), []);
        const body = spawnOpts.input.split('Input:\n')[1] ?? '';
        const matched = CALIBRATION_SAMPLES.find((s) => body === s.rawOutput);
        return { status: 0, stdout: matched ? matched.rawOutput : '', stderr: '' };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(observedTimeout, 120_000);
    assert.deepEqual(observedEnv, { OPENCODE_PERMISSION: '{"*":"deny"}' });
    assert.match(observedPrompt, /Do not use tools\./);
    assert.match(observedPrompt, /### <ID>:/);
    assert.match(observedPrompt, /<SEVERITY>/);
    assert.match(observedPrompt, /VERDICT: PASS/);
    assert.match(observedPrompt, /BLOCKER, CRITICAL, WARNING, INFO/);
    assert.match(observedPrompt, /CR.*BL.*WR.*IN/);
    assert.equal(observedCwds.length, 20);
    assert.equal(fs.existsSync(observedCwds[0]), false);
  } finally {
    cleanup(dir);
  }
});

test('GATE-02: normalizeCalibrationOutput normalizes bold VERDICT, heading levels, severity case, blank lines, and backtick fences', () => {
  // 1) Outer backtick fence + leading/trailing blank lines + bold VERDICT
  const fencedVerdict = '\n\n```markdown\n**VERDICT: PASS**\n```\n\n';
  assert.equal(normalizeCalibrationOutput(fencedVerdict), 'VERDICT: PASS');

  // 2) Heading level drift (# / ## -> ### for findings, # / ### -> ## for Issues/Result/Summary) + severity case
  const driftedFindings = [
    '## WR-03: Unused import',
    '**Severity:** warning',
    'src/util.ts:3 unused helper',
    '',
    '# Result',
    'PASSED',
  ].join('\n');
  assert.equal(
    normalizeCalibrationOutput(driftedFindings),
    ['### WR-03: Unused import', '**Severity:** WARNING', 'src/util.ts:3 unused helper', '', '## Result', 'PASSED'].join('\n'),
  );

  // 3) Plan-check ## Issues heading drift + lowercase severity
  const driftedPlan = ['### Issues', '- id: BL-08', '  severity: blocker', '  description: Missing verify'].join('\n');
  assert.equal(
    normalizeCalibrationOutput(driftedPlan),
    ['## Issues', '- id: BL-08', '  severity: BLOCKER', '  description: Missing verify'].join('\n'),
  );

  // 4) Full suite passes when observations have these deterministic drifts, while CAL-17 (~~~) still fails parse as expected
  const driftedObs = makeExactObservations().map((o) => {
    if (o.sampleId === 'CAL-03') {
      return { ...o, rawModelOutput: '```\n## WR-03: Unused import\n**Severity:** warning\nsrc/util.ts:3 unused helper\n```' };
    }
    if (o.sampleId === 'CAL-08') {
      return { ...o, rawModelOutput: '### Issues\n- id: BL-08\n  severity: blocker\n  plan: 05-01\n  task: Task 1\n  description: Missing verify' };
    }
    if (o.sampleId === 'CAL-12') {
      return { ...o, rawModelOutput: '\n**VERDICT:** **PASS**\n' };
    }
    return o;
  });
  const res = evaluateCalibrationSuite(driftedObs);
  assert.equal(res.passed, true);
  assert.equal(res.parseErrors, 0);

  // 5) Boundary preservation: ~~~ tilde fences and 4-space leading indentation MUST NOT be stripped
  const tildeFenced = '\n~~~\n## Result\nPASSED\n~~~\n\n';
  assert.equal(normalizeCalibrationOutput(tildeFenced), '~~~\n## Result\nPASSED\n~~~');
  const indented = '\n    ## Result\n    PASSED\n\n';
  assert.equal(normalizeCalibrationOutput(indented), '    ## Result\n    PASSED');
  const indentedVerdict = '    VERDICT: PASS\n';
  assert.equal(normalizeCalibrationOutput(indentedVerdict), '    VERDICT: PASS');
});
