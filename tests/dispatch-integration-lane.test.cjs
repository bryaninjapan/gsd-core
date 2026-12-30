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

    // 5) SEC-02 / IN-03: symlink/junction escape outside repoRoot rejected via fs.realpathSync
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-int-outside-'));
    try {
      fs.writeFileSync(path.join(outsideDir, 'leaked.cts'), 'secret1\nsecret2\n', 'utf8');
      const linkPath = path.join(dir, 'linked-outside');
      let usedSymlink = false;
      try {
        fs.symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
        usedSymlink = true;
      } catch (err) {
        if (err && err.code !== 'EPERM') throw err;
      }
      if (usedSymlink) {
        const symlinkEscape = verifyFileLineCitations(
          dir,
          extractFileLineCitations('Found at linked-outside/leaked.cts:1'),
        );
        assert.equal(symlinkEscape.ok, false);
        assert.match(symlinkEscape.failures[0], /symlink escapes repoRoot/);
      } else {
        const origRealpath = fs.realpathSync;
        const escapeTarget = path.join(outsideDir, 'leaked.cts');
        const realInside = path.join(dir, 'src', 'real.cts');
        const mockReal = test.mock.method(fs, 'realpathSync', (p) => {
          if (path.resolve(String(p)) === path.resolve(realInside)) return escapeTarget;
          return origRealpath(p);
        });
        try {
          const symlinkEscape = verifyFileLineCitations(
            dir,
            extractFileLineCitations('Found at src/real.cts:1'),
          );
          assert.equal(symlinkEscape.ok, false);
          assert.match(symlinkEscape.failures[0], /symlink escapes repoRoot/);
        } finally {
          mockReal.mock.restore();
        }
      }
    } finally {
      cleanup(outsideDir);
    }

    // 6) SEC-03 / GATE-04: buildIntegrationContract rejects extra unmapped entries
    const extraRes = buildIntegrationContract({
      repoRoot: dir,
      entries: [
        { id: 'GATE-04', from: 'a', to: 'b', contract: 'c', evidence: 'src/real.cts:1' },
        { id: 'EXTRA-99', from: 'x', to: 'y', contract: 'z', evidence: 'src/real.cts:2' },
      ],
    });
    assert.equal(extraRes.ok, false);
    if (!extraRes.ok) {
      assert.match(extraRes.reason, /Extra unmapped integration contract entry IDs: EXTRA-99/);
    }

    // 7) SEC-03 / GATE-04: runIntegrationCheckLane fails closed before spawning on malformed/empty/non-array/unreadable contract JSON
    const badJsonPath = path.join(dir, '.planning', 'BAD-CONTRACT.json');
    fs.writeFileSync(badJsonPath, '{not-valid-json', 'utf8');
    let spawnCalledOnBad = false;
    const badJsonRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: badJsonPath,
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(badJsonRes.ok, false);
    assert.equal(badJsonRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(badJsonRes.failures[0], /Malformed integration contract JSON/);

    const emptyEntriesPath = path.join(dir, '.planning', 'EMPTY-ENTRIES.json');
    fs.writeFileSync(emptyEntriesPath, JSON.stringify({ entries: [] }), 'utf8');
    const emptyEntriesRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: emptyEntriesPath,
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(emptyEntriesRes.ok, false);
    assert.equal(emptyEntriesRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(emptyEntriesRes.failures[0], /Empty integration contract/);

    const nonArrayPath = path.join(dir, '.planning', 'NON-ARRAY.json');
    fs.writeFileSync(nonArrayPath, JSON.stringify({ entries: 'nope' }), 'utf8');
    const nonArrayRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: nonArrayPath,
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(nonArrayRes.ok, false);
    assert.equal(nonArrayRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(nonArrayRes.failures[0], /must be a non-empty array/);

    const dirAsContractPath = path.join(dir, '.planning', 'DIR-CONTRACT.json');
    fs.mkdirSync(dirAsContractPath, { recursive: true });
    const dirReadRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: dirAsContractPath,
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(dirReadRes.ok, false);
    assert.equal(dirReadRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(dirReadRes.failures[0], /Failed to read integration contract/);
    assert.equal(fs.existsSync(dirReadRes.outputPath), true);

    // Incomplete entry (missing required fields) & duplicate ID fail closed before spawn and write report
    const incompleteEntryPath = path.join(dir, '.planning', 'INCOMPLETE-ENTRY.json');
    fs.writeFileSync(
      incompleteEntryPath,
      JSON.stringify({ entries: [{ id: 'GATE-04' }] }),
      'utf8',
    );
    const incompleteRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: incompleteEntryPath,
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(incompleteRes.ok, false);
    assert.equal(incompleteRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(incompleteRes.failures[0], /Incomplete integration contract entry/);

    const dupEntryPath = path.join(dir, '.planning', 'DUP-ENTRY.json');
    fs.writeFileSync(
      dupEntryPath,
      JSON.stringify({
        entries: [
          { id: 'GATE-04', from: 'a', to: 'b', contract: 'c', evidence: 'src/real.cts:1' },
          { id: 'GATE-04', from: 'd', to: 'e', contract: 'f', evidence: 'src/real.cts:2' },
        ],
      }),
      'utf8',
    );
    const dupLaneRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: dupEntryPath,
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(dupLaneRes.ok, false);
    assert.equal(dupLaneRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(dupLaneRes.failures[0], /Duplicate integration contract entry/);

    const missingContractRes = await runIntegrationCheckLane({
      repoRoot: dir,
      model: 'nararouter/gpt-6-luna-free',
      contractPath: path.join(dir, '.planning', 'DOES-NOT-EXIST.json'),
      asyncSpawn: async () => {
        spawnCalledOnBad = true;
        return { status: 0, stdout: 'VERDICT: PASS\n', stderr: '' };
      },
    });
    assert.equal(missingContractRes.ok, false);
    assert.equal(missingContractRes.verdict, 'FAIL');
    assert.equal(spawnCalledOnBad, false);
    assert.match(missingContractRes.failures[0], /Missing integration contract/);
    assert.equal(fs.existsSync(missingContractRes.outputPath), true);
  } finally {
    cleanup(dir);
  }
});
