const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanup } = require('./helpers.cjs');

const {
  INTEGRATION_CONTRACT_FILENAME,
  INTEGRATION_CHECK_FILENAME,
  extractActiveRequirementIds,
  buildIntegrationContract,
  extractFileLineCitations,
  verifyFileLineCitations,
  runIntegrationCheckLane,
} = require('../gsd-core/bin/lib/dispatch/integration-lane.cjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-intlane-'));
}

test('GATE-04: buildIntegrationContract enforces 1:1 mapping against non-deferred REQUIREMENTS.md IDs', () => {
  const dir = makeTempDir();
  try {
    const reqPath = path.join(dir, '.planning', 'REQUIREMENTS.md');
    fs.mkdirSync(path.dirname(reqPath), { recursive: true });
    fs.writeFileSync(
      reqPath,
      [
        '# Requirements',
        '- [ ] **GATE-01**: Mutation >= 80%',
        '- [ ] **GATE-02**: Calibration harness',
        '## Deferred (v2.1)',
        '- [ ] **LANE-04**: Deferred lane',
      ].join('\n'),
      'utf8',
    );

    const active = extractActiveRequirementIds(fs.readFileSync(reqPath, 'utf8'));
    assert.deepEqual(active, ['GATE-01', 'GATE-02']);

    // Missing GATE-02 -> fails closed
    const partial = buildIntegrationContract({
      repoRoot: dir,
      entries: [
        {
          id: 'GATE-01',
          from: 'stryker',
          to: 'ci',
          contract: 'break >= 80',
          evidence: 'stryker.dispatch.config.mjs:1',
        },
      ],
    });
    assert.equal(partial.ok, false);
    assert.deepEqual(partial.missingIds, ['GATE-02']);

    // Complete 1:1 mapping -> succeeds and writes INTEGRATION-CONTRACT.json
    const complete = buildIntegrationContract({
      repoRoot: dir,
      entries: [
        {
          id: 'GATE-01',
          from: 'stryker',
          to: 'ci',
          contract: 'break >= 80',
          evidence: 'stryker.dispatch.config.mjs:1',
        },
        {
          id: 'GATE-02',
          from: 'calibration',
          to: 'lane',
          contract: 'verifyCalibratedModel',
          evidence: 'src/dispatch/calibration.cts:1',
        },
      ],
    });
    assert.equal(complete.ok, true);
    assert.equal(path.basename(complete.contractPath), INTEGRATION_CONTRACT_FILENAME);
    assert.equal(fs.existsSync(complete.contractPath), true);
  } finally {
    cleanup(dir);
  }
});

test('GATE-04: runIntegrationCheckLane verifies file:line existence and line bounds (fails closed on fabricated lines)', async () => {
  const dir = makeTempDir();
  try {
    fs.mkdirSync(path.join(dir, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.planning'), { recursive: true });

    fs.writeFileSync(path.join(dir, 'agents', 'gsd-integration-checker.md'), '# Integration Checker\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'real.cts'), 'line1\nline2\nline3\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, '.planning', 'REQUIREMENTS.md'),
      '- [ ] **GATE-04**: Integration lane\n',
      'utf8',
    );

    const built = buildIntegrationContract({
      repoRoot: dir,
      entries: [
        {
          id: 'GATE-04',
          from: 'integration-lane',
          to: 'gsd-tools',
          contract: 'runIntegrationCheckLane',
          evidence: 'src/real.cts:1',
        },
      ],
    });
    assert.equal(built.ok, true);

    // 1) Fabricated out-of-range line src/real.cts:9999 -> FAIL
    const badLineRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      asyncSpawn: async () => ({
        status: 0,
        stdout: 'Verified src/real.cts:9999\nVERDICT: PASS\n',
        stderr: '',
      }),
    });
    assert.equal(badLineRes.ok, false);
    assert.equal(badLineRes.verdict, 'FAIL');
    assert.match(badLineRes.failures.join('\n'), /exceeds file line count/);
    assert.equal(path.basename(badLineRes.outputPath), INTEGRATION_CHECK_FILENAME);

    // 2) Non-existent file src/fake.cts:1 + stderr -> FAIL with stderr tail
    const fakeFileRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      asyncSpawn: async () => ({
        status: 1,
        stdout: 'Verified src/fake.cts:1\nVERDICT: PASS\n',
        stderr: 'simulated checker stderr failure',
      }),
    });
    assert.equal(fakeFileRes.ok, false);
    assert.match(fakeFileRes.failures.join('\n'), /does not exist/);
    const failReport = fs.readFileSync(fakeFileRes.outputPath, 'utf8');
    assert.match(failReport, /## Checker Stderr \(tail\)/);
    assert.match(failReport, /simulated checker stderr failure/);

    // 3) Valid file:line + VERDICT: PASS -> PASS
    const passRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      asyncSpawn: async () => ({
        status: 0,
        stdout: 'WIRED: GATE-04 verified at src/real.cts:2\nVERDICT: PASS\n',
        stderr: '',
      }),
    });
    assert.equal(passRes.ok, true);
    assert.equal(passRes.verdict, 'PASS');
    assert.equal(passRes.verifiedCitations.length, 1);

    // 4) Path traversal check & line-range citation extraction
    const rangeCitations = extractFileLineCitations('Checked src/real.cts:1-2.');
    assert.deepEqual(
      rangeCitations.map((c) => c.raw),
      ['src/real.cts:1'],
    );
    const traversal = verifyFileLineCitations(dir, extractFileLineCitations('../secret.txt:1'));
    assert.equal(traversal.ok, false);
    assert.match(traversal.failures[0], /escapes repoRoot/);
  } finally {
    cleanup(dir);
  }
});
