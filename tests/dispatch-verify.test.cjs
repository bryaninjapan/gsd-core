'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTempGitProject, cleanup } = require('./helpers.cjs');

// Distinct short-timeout fixture specifically for verifying runVerifyCommands timeout handling
const SHORT_VERIFY_TIMEOUT_MS = 100;

const {
  runVerifyCommands,
  prepareWriteRoleGuard,
  auditWriteRoleRound,
  restoreFromSnapshotDir,
} = require('../gsd-core/bin/lib/dispatch/verify.cjs');
const { execGit } = require('../gsd-core/bin/lib/shell-command-projection.cjs');

describe('dispatch-verify (LOOP-05, LOOP-06)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'init\n');
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    const addRes = execGit(['add', '-A'], { cwd: tmpDir });
    assert.equal(addRes.exitCode, 0, addRes.stderr);
    const commitRes = execGit(['commit', '-m', 'init'], { cwd: tmpDir });
    assert.equal(commitRes.exitCode, 0, commitRes.stderr);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('LOOP-05: runs verify_commands and turns failures/timeouts into critical findings', () => {
    // Empty commands fail-closed by default; allowEmpty: true explicitly bypasses
    const emptyFail = runVerifyCommands(tmpDir, []);
    assert.equal(emptyFail.passed, false);
    assert.equal(emptyFail.skipped, true);
    assert.equal(emptyFail.findings[0].id, 'VR-empty');

    const emptyAllowed = runVerifyCommands(tmpDir, [], { allowEmpty: true });
    assert.equal(emptyAllowed.passed, true);
    assert.equal(emptyAllowed.skipped, true);

    const passRes = runVerifyCommands(tmpDir, ['node -e "process.exit(0)"']);
    assert.equal(passRes.passed, true);
    assert.equal(passRes.skipped, false);
    assert.equal(passRes.findings.length, 0);

    const failRes = runVerifyCommands(tmpDir, ['node -e "console.error(\'boom\'); process.exit(2)"']);
    assert.equal(failRes.passed, false);
    assert.equal(failRes.findings.length, 1);
    assert.equal(failRes.findings[0].severity, 'critical');
    assert.equal(failRes.findings[0].dimension, 'verify-runner');
    assert.match(failRes.findings[0].description, /boom/);

    const timeoutRes = runVerifyCommands(tmpDir, ['node -e "setTimeout(() => {}, 2000)"'], { timeoutMs: SHORT_VERIFY_TIMEOUT_MS });
    assert.equal(timeoutRes.passed, false);
    assert.equal(timeoutRes.findings[0].severity, 'critical');
    assert.match(timeoutRes.findings[0].description, /timeout/);
  });

  test('LOOP-06: refuses dirty working tree, omitted allowedPaths, and non-ignored snapshotDir inside repo', () => {
    const missingAllow = prepareWriteRoleGuard(tmpDir);
    assert.equal(missingAllow.ok, false);
    assert.match(missingAllow.error, /allowedPaths is required/);

    const badSnap = prepareWriteRoleGuard(tmpDir, {
      allowedPaths: ['README.md'],
      snapshotDir: path.join(tmpDir, 'tracked-snap'),
    });
    assert.equal(badSnap.ok, false);
    assert.match(badSnap.error, /must be gitignored/);

    const badExtra = prepareWriteRoleGuard(tmpDir, {
      allowedPaths: ['README.md'],
      extraProtectedPaths: ['../outside.txt'],
    });
    assert.equal(badExtra.ok, false);
    assert.match(badExtra.error, /escapes repoRoot/);

    fs.writeFileSync(path.join(tmpDir, 'dirty.txt'), 'uncommitted\n');
    const prep = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true });
    assert.equal(prep.ok, false);
    assert.match(prep.error, /not clean/);
  });

  test('LOOP-06: restores tampered protected .planning/ files and reverts diff-cap violations', () => {
    const planDir = path.join(tmpDir, '.planning');
    fs.mkdirSync(planDir, { recursive: true });
    const statePath = path.join(planDir, 'STATE.md');
    const configPath = path.join(planDir, 'config.json');
    fs.writeFileSync(statePath, 'original state\n');
    fs.writeFileSync(configPath, '{"verify_commands":["npm test"]}\n');

    const prep = prepareWriteRoleGuard(tmpDir, { maxFixerFiles: 2, allowAnyPath: true });
    assert.equal(prep.ok, true, prep.error);

    // Simulate worker tampering with gitignored STATE.md & config.json and creating nested untracked dir files (> cap 2)
    fs.writeFileSync(statePath, 'tampered state\n');
    fs.writeFileSync(configPath, '{"verify_commands":["evil"]}\n');
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'modified\n');
    fs.mkdirSync(path.join(tmpDir, 'newdir'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'newdir', 'extra1.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(tmpDir, 'newdir', 'extra2.ts'), 'export const b = 2;\n');

    const audit = auditWriteRoleRound(prep.guard);
    assert.equal(audit.ok, false);
    assert.equal(audit.reverted, true);
    assert.equal(audit.violations.length, 2);
    assert.equal(audit.touchedFiles.length, 3, JSON.stringify(audit.touchedFiles));
    assert.equal(fs.readFileSync(statePath, 'utf8'), 'original state\n');
    assert.equal(fs.readFileSync(configPath, 'utf8'), '{"verify_commands":["npm test"]}\n');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'init\n');
    assert.equal(fs.existsSync(path.join(tmpDir, 'newdir')), false);

    // Regression: realpath-differing repoRoot (macOS /var -> /private/var symlink) still removes empty untracked dirs
    const os = require('node:os');
    const linkParent = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-sym-'));
    const linkRoot = path.join(linkParent, 'repo-link');
    try {
      let linked = false;
      try {
        fs.symlinkSync(tmpDir, linkRoot, process.platform === 'win32' ? 'junction' : 'dir');
        linked = true;
      } catch (err) {
        if (!(process.platform === 'win32' && err && err.code === 'EPERM')) throw err;
      }
      if (linked) {
        const symPrep = prepareWriteRoleGuard(linkRoot, { maxFixerFiles: 1, allowAnyPath: true });
        assert.equal(symPrep.ok, true, symPrep.error);
        fs.mkdirSync(path.join(linkRoot, 'symdir', 'nested'), { recursive: true });
        fs.writeFileSync(path.join(linkRoot, 'symdir', 'nested', 'a.ts'), 'x\n');
        fs.writeFileSync(path.join(linkRoot, 'symdir', 'nested', 'b.ts'), 'y\n');
        const symAudit = auditWriteRoleRound(symPrep.guard);
        assert.equal(symAudit.ok, false);
        assert.equal(symAudit.reverted, true);
        assert.equal(fs.existsSync(path.join(tmpDir, 'symdir')), false);
      }
    } finally {
      cleanup(linkParent);
    }
  });

  test('LOOP-06: enforces allowedPaths and supports multi-round expectedDirtyFiles without false dirty-tree refusal', () => {
    // Round 1 modifies README.md within allowedPaths
    const r1 = prepareWriteRoleGuard(tmpDir, { maxFixerFiles: 3, allowedPaths: ['README.md'] });
    assert.equal(r1.ok, true, r1.error);
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'round 1 fix\n');
    const a1 = auditWriteRoleRound(r1.guard);
    assert.equal(a1.ok, true);

    // Round 2 normalizes ./README.md, detects baseline re-modification against allowedPaths, and preserves Round 1 on revert
    const snapDir = path.join(tmpDir, '.planning', '.snap-backup');
    const r2 = prepareWriteRoleGuard(tmpDir, {
      maxFixerFiles: 1,
      allowedPaths: ['./README.md'],
      expectedDirtyFiles: a1.touchedFiles,
      snapshotDir: snapDir,
    });
    assert.equal(r2.ok, true, r2.error);
    assert.equal(fs.existsSync(snapDir), true);
    fs.writeFileSync(path.join(tmpDir, 'unauthorized.ts'), 'bad\n');
    const a2 = auditWriteRoleRound(r2.guard);
    assert.equal(a2.ok, false);
    assert.equal(a2.reverted, true);
    assert.match(a2.violations[0], /Unauthorized files modified/);
    assert.equal(fs.existsSync(path.join(tmpDir, 'unauthorized.ts')), false);
    // Round 1's approved change must survive Round 2's revert!
    assert.equal(fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'round 1 fix\n');

    // Crash recovery: restoreFromSnapshotDir restores tampered files from disk manifest.json
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'crashed corruption\n');
    const restored = restoreFromSnapshotDir(tmpDir, snapDir);
    assert.equal(restored.ok, true);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'round 1 fix\n');

    // Adversarial restoreFromSnapshotDir: reject path traversal and tampered .bak hash
    const manifestPath = path.join(snapDir, 'manifest.json');
    const origManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const evilManifest = {
      ...origManifest,
      entries: [{ relPath: '../escape.txt', existed: true, hash: '0'.repeat(64), key: '0'.repeat(16) }],
    };
    fs.writeFileSync(manifestPath, JSON.stringify(evilManifest));
    assert.equal(restoreFromSnapshotDir(tmpDir, snapDir).ok, false);

    // Tamper .bak content so sha256 mismatches manifest hash -> fail-closed
    fs.writeFileSync(manifestPath, JSON.stringify(origManifest));
    const firstKey = origManifest.entries.find((e) => e.relPath === 'README.md').key;
    fs.writeFileSync(path.join(snapDir, `${firstKey}.bak`), 'corrupted backup');
    assert.equal(restoreFromSnapshotDir(tmpDir, snapDir).ok, false);

    // Null hash in manifest must NOT bypass integrity check -> fail-closed
    const nullHashManifest = {
      ...origManifest,
      entries: origManifest.entries.map((e) => (e.relPath === 'README.md' ? { ...e, hash: null } : e)),
    };
    fs.writeFileSync(manifestPath, JSON.stringify(nullHashManifest));
    assert.equal(restoreFromSnapshotDir(tmpDir, snapDir).ok, false);
  });

  test('Phase 3 residual: baseline dirty file disappearance and public API signature detection', async () => {
    const { detectPublicApiChanges } = require('../gsd-core/bin/lib/dispatch/verify.cjs');
    // Baseline dirty file deleted in Round 2 must be detected directly (even within cap & allowedPaths) and restored
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'baseline dirty\n');
    fs.writeFileSync(path.join(tmpDir, 'unrelated.txt'), 'keep me\n');
    const g = prepareWriteRoleGuard(tmpDir, {
      maxFixerFiles: 5,
      allowedPaths: ['README.md', 'api.ts'],
      expectedDirtyFiles: ['README.md', 'unrelated.txt'],
    });
    assert.equal(g.ok, true, g.error);
    fs.unlinkSync(path.join(tmpDir, 'README.md'));
    const a = auditWriteRoleRound(g.guard);
    assert.equal(a.ok, false);
    assert.equal(a.reverted, true);
    assert.match(a.violations.join(';'), /Baseline dirty file deleted/);
    assert.equal(fs.existsSync(path.join(tmpDir, 'README.md')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'unrelated.txt')), true);

    // Public API export change detection (tracked .ts + untracked .js export default)
    fs.writeFileSync(path.join(tmpDir, 'api.ts'), 'export function foo(a: string): void {}\n');
    assert.equal(execGit(['add', 'api.ts'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'add api'], { cwd: tmpDir }).exitCode, 0);
    const head = execGit(['rev-parse', 'HEAD'], { cwd: tmpDir }).stdout.trim();
    fs.writeFileSync(path.join(tmpDir, 'api.ts'), 'export function foo(a: string, b: number): void {}\n');
    fs.writeFileSync(path.join(tmpDir, 'new-api.js'), 'export default function bar() {}\n');
    const apiCheck = detectPublicApiChanges(tmpDir, head, ['api.ts', 'new-api.js'], []);
    assert.equal(apiCheck.violated, true);
    assert.deepEqual(apiCheck.unauthorizedApiFiles, ['api.ts', 'new-api.js']);
    const allowedApiCheck = detectPublicApiChanges(tmpDir, head, ['api.ts'], ['api.ts']);
    assert.equal(allowedApiCheck.violated, false);

    // W7: CommonJS exports.x = / module.exports = detected
    fs.writeFileSync(path.join(tmpDir, 'cjs-api.cjs'), 'exports.added = function () {};\n');
    const cjsApiCheck = detectPublicApiChanges(tmpDir, head, ['cjs-api.cjs'], []);
    assert.equal(cjsApiCheck.violated, true);
    assert.deepEqual(cjsApiCheck.unauthorizedApiFiles, ['cjs-api.cjs']);

    // DEBT-05: TypeScript/CJS `export =` pattern detected
    fs.writeFileSync(path.join(tmpDir, 'eq-api.cts'), 'export = { added: true };\n');
    const eqApiCheck = detectPublicApiChanges(tmpDir, head, ['eq-api.cts'], []);
    assert.equal(eqApiCheck.violated, true);
    assert.deepEqual(eqApiCheck.unauthorizedApiFiles, ['eq-api.cts']);

    // B3: Non-blocking async verify runner catches failure & passes success
    const { runVerifyCommandsAsync } = require('../gsd-core/bin/lib/dispatch/verify.cjs');
    const asyncPass = await runVerifyCommandsAsync(tmpDir, ['node -e "process.exit(0)"']);
    assert.equal(asyncPass.passed, true);
    const asyncFail = await runVerifyCommandsAsync(tmpDir, ['node -e "process.exit(3)"']);
    assert.equal(asyncFail.passed, false);
    assert.equal(asyncFail.findings.length, 1);

    // DEBT-05: restoreFromSnapshotDir propagates rollback error instead of swallowing it
    const os = require('node:os');
    const rbRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-rb-repo-'));
    const rbSnap = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-rb-snap-'));
    try {
      const crypto = require('node:crypto');
      const f1 = 'a.txt';
      const f2 = 'b.txt';
      fs.writeFileSync(path.join(rbRepo, f1), 'orig-a');
      // Make b.txt a directory so writeFileSync fails on Pass 2, and make a.txt read-only/blocked or simulate via dir
      fs.mkdirSync(path.join(rbRepo, f2));
      const bufA = Buffer.from('snap-a');
      const bufB = Buffer.from('snap-b');
      const keyA = crypto.createHash('sha256').update(f1).digest('hex').slice(0, 16);
      const keyB = crypto.createHash('sha256').update(f2).digest('hex').slice(0, 16);
      fs.writeFileSync(path.join(rbSnap, `${keyA}.bak`), bufA);
      fs.writeFileSync(path.join(rbSnap, `${keyB}.bak`), bufB);
      fs.writeFileSync(
        path.join(rbSnap, 'manifest.json'),
        JSON.stringify({
          entries: [
            { relPath: f1, existed: true, hash: crypto.createHash('sha256').update(bufA).digest('hex'), key: keyA },
            { relPath: f2, existed: true, hash: crypto.createHash('sha256').update(bufB).digest('hex'), key: keyB },
          ],
        }),
      );
      const rbRes = restoreFromSnapshotDir(rbRepo, rbSnap);
      assert.equal(rbRes.ok, false);
      assert.equal(fs.readFileSync(path.join(rbRepo, f1), 'utf8'), 'orig-a');
    } finally {
      cleanup(rbRepo);
      cleanup(rbSnap);
    }
  });
});
