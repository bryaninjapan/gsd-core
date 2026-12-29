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
        const body = spawnOpts.input.split('without extra prose:\n')[1] ?? '';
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
