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

    // Duplicate entry.id -> fails closed (no silent overwrite)
    const dupRes = buildIntegrationContract({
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
          id: 'GATE-01',
          from: 'stryker2',
          to: 'ci2',
          contract: 'break >= 80',
          evidence: 'stryker.dispatch.config.mjs:2',
        },
        {
          id: 'GATE-02',
          from: 'cal',
          to: 'lane',
          contract: 'pass calibration',
          evidence: 'src/dispatch/calibration.cts:1',
        },
      ],
    });
    assert.equal(dupRes.ok, false);
    assert.match(dupRes.reason, /Duplicate integration contract entry for "GATE-01"/);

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

    // 3b) Omitting a contract entry ID despite valid citation + VERDICT: PASS -> FAIL
    const multiContractPath = path.join(dir, '.planning', 'MULTI-CONTRACT.json');
    fs.writeFileSync(
      multiContractPath,
      JSON.stringify({
        entries: [
          { id: 'GATE-04', from: 'a', to: 'b', contract: 'c', evidence: 'src/real.cts:1' },
          { id: 'DEBT-01', from: 'x', to: 'y', contract: 'z', evidence: 'src/real.cts:2' },
        ],
      }),
      'utf8',
    );
    const partialCoverageRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: multiContractPath,
      asyncSpawn: async () => ({
        status: 0,
        stdout: 'WIRED: GATE-04 verified at src/real.cts:2\nVERDICT: PASS\n',
        stderr: '',
      }),
    });
    assert.equal(partialCoverageRes.ok, false);
    assert.equal(partialCoverageRes.verdict, 'FAIL');
    assert.match(partialCoverageRes.failures.join('\n'), /omitted contract entries: DEBT-01/);

    // 3c) Bare & Markdown bold VERDICT variants, FAIL precedence, inline prose non-match, and missing verdict fail-closed
    for (const passLine of ['VERDICT: PASS', '**VERDICT: PASS**', 'VERDICT: **PASS**', '**VERDICT:** PASS']) {
      const boldPass = await runIntegrationCheckLane({
        repoRoot: dir,
        model: 'nararouter/gpt-6-luna-free',
        asyncSpawn: async () => ({
          status: 0,
          stdout: `WIRED: GATE-04 verified at src/real.cts:2\n${passLine}\n`,
          stderr: '',
        }),
      });
      assert.equal(boldPass.ok, true, `Expected PASS for ${passLine}`);
    }

    for (const failLine of ['VERDICT: FAIL', '**VERDICT: FAIL**', 'VERDICT: **FAIL**', '**VERDICT:** FAIL']) {
      const boldFail = await runIntegrationCheckLane({
        repoRoot: dir,
        model: 'nararouter/gpt-6-luna-free',
        asyncSpawn: async () => ({
          status: 0,
          stdout: `WIRED: GATE-04 verified at src/real.cts:2\n${failLine}\n`,
          stderr: '',
        }),
      });
      assert.equal(boldFail.ok, false, `Expected FAIL for ${failLine}`);
    }

    const bothPassAndFail = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      asyncSpawn: async () => ({
        status: 0,
        stdout: 'WIRED: GATE-04 verified at src/real.cts:2\n**VERDICT: PASS**\n**VERDICT: FAIL**\n',
        stderr: '',
      }),
    });
    assert.equal(bothPassAndFail.ok, false);

    const proseMention = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      asyncSpawn: async () => ({
        status: 0,
        stdout: 'WIRED: GATE-04 verified at src/real.cts:2\nThe previous report wrote VERDICT: PASS in prose.\n',
        stderr: '',
      }),
    });
    assert.equal(proseMention.ok, false);

    const missingVerdict = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      asyncSpawn: async () => ({
        status: 0,
        stdout: 'WIRED: GATE-04 verified at src/real.cts:2\nEverything looks fine.\n',
        stderr: '',
      }),
    });
    assert.equal(missingVerdict.ok, false);
    assert.equal(missingVerdict.verdict, 'FAIL');

    // 4) Path traversal check, line-range citation, and unique vs ambiguous basename resolution
    const rangeCitations = extractFileLineCitations('Checked src/real.cts:1-2.');
    assert.deepEqual(
      rangeCitations.map((c) => c.raw),
      ['src/real.cts:1'],
    );
    const uniqueBasename = verifyFileLineCitations(dir, extractFileLineCitations('Checked real.cts:2'));
    assert.equal(uniqueBasename.ok, true);
    assert.equal(uniqueBasename.verified.length, 1);

    fs.mkdirSync(path.join(dir, 'other'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'other', 'real.cts'), 'line1\nline2\n', 'utf8');
    const ambiguousBasename = verifyFileLineCitations(dir, extractFileLineCitations('Checked real.cts:2'));
    assert.equal(ambiguousBasename.ok, false);
    assert.match(ambiguousBasename.failures[0], /ambiguous basename \(2 matches\)/);

    const traversal = verifyFileLineCitations(dir, extractFileLineCitations('../secret.txt:1'));
    assert.equal(traversal.ok, false);
    assert.match(traversal.failures[0], /escapes repoRoot/);
  } finally {
    cleanup(dir);
  }
});
