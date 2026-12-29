'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createTempProject, createTempGitProject, cleanup } = require('./helpers.cjs');

// Distinct short-timeout fixture specifically for verifying runVerifyCommands timeout handling
const SHORT_VERIFY_TIMEOUT_MS = 100;

const {
  runVerifyCommands,
  runVerifyCommandsAsync,
  captureProtectedSnapshots,
  auditAndRestoreProtectedSnapshots,
  prepareWriteRoleGuard,
  auditWriteRoleRound,
  revertWriteRoleGuard,
  detectPublicApiChanges,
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

describe('dispatch-verify mutation hardening round 1 (table-driven)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'init\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const x = 1;\n');
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('runVerifyCommands & runVerifyCommandsAsync cover empty, allowEmpty, truncation, silent fail, and timeout', async () => {
    // Empty fail-closed vs allowEmpty
    const syncEmpty = runVerifyCommands(tmpDir, ['   ', '']);
    assert.equal(syncEmpty.passed, false);
    assert.equal(syncEmpty.skipped, true);
    assert.equal(syncEmpty.findings[0].id, 'VR-empty');
    assert.match(syncEmpty.findings[0].description, /verify_commands is empty/);

    const syncAllow = runVerifyCommands(tmpDir, ['  '], { allowEmpty: true });
    assert.equal(syncAllow.passed, true);
    assert.equal(syncAllow.skipped, true);
    assert.deepEqual(syncAllow.findings, []);

    const asyncEmpty = await runVerifyCommandsAsync(tmpDir, []);
    assert.equal(asyncEmpty.passed, false);
    assert.equal(asyncEmpty.skipped, true);
    assert.equal(asyncEmpty.findings[0].id, 'VR-empty');

    const asyncAllow = await runVerifyCommandsAsync(tmpDir, [''], { allowEmpty: true });
    assert.equal(asyncAllow.passed, true);
    assert.equal(asyncAllow.skipped, true);

    // Silent fail (no stdout/stderr) + truncation (>2000 chars) + pass
    const silentFail = runVerifyCommands(tmpDir, ['node -e "process.exit(2)"']);
    assert.equal(silentFail.passed, false);
    assert.equal(silentFail.results[0].exitCode, 2);
    assert.match(silentFail.findings[0].description, /command failed \(exit-2\)/);

    const asyncRes = await runVerifyCommandsAsync(tmpDir, [
      'node -e "process.stdout.write(\'a\'.repeat(2500))"',
      'node -e "process.stderr.write(\'err-msg\'); process.exit(3)"',
    ]);
    assert.equal(asyncRes.passed, false);
    assert.equal(asyncRes.skipped, false);
    assert.equal(asyncRes.results[0].passed, true);
    assert.match(asyncRes.results[0].stdout, /\.\.\.\[truncated\]\.\.\./);
    assert.equal(asyncRes.results[1].passed, false);
    assert.equal(asyncRes.results[1].exitCode, 3);
    assert.equal(asyncRes.results[1].stderr, 'err-msg');
    assert.match(asyncRes.findings[0].title, /Verify command failed:/);

    const asyncTimeout = await runVerifyCommandsAsync(
      tmpDir,
      ['node -e "setTimeout(() => {}, 5000)"'],
      { timeoutMs: SHORT_VERIFY_TIMEOUT_MS },
    );
    assert.equal(asyncTimeout.passed, false);
    assert.equal(asyncTimeout.results[0].timedOut, true);
    assert.match(asyncTimeout.findings[0].description, /\(timeout\)/);
  });

  test('captureProtectedSnapshots & auditAndRestoreProtectedSnapshots cover escape, non-existent creation, and restore', () => {
    assert.throws(
      () => captureProtectedSnapshots(tmpDir, ['../outside.txt']),
      /Protected path escapes repoRoot or is invalid/,
    );

    const targetExisting = '.planning/STATE.md';
    const targetMissing = '.planning/NEW-SECRET.md';
    fs.writeFileSync(path.join(tmpDir, targetExisting), 'original-state');

    const snaps = captureProtectedSnapshots(tmpDir, [targetExisting, targetMissing]);
    assert.equal(snaps[0].existed, true);
    assert.equal(snaps[1].existed, false);

    // No changes -> violated: false
    const cleanAudit = auditAndRestoreProtectedSnapshots(tmpDir, snaps);
    assert.equal(cleanAudit.violated, false);
    assert.deepEqual(cleanAudit.modifiedPaths, []);

    // Modify existing and create previously non-existent -> both flagged and reverted/unlinked
    fs.writeFileSync(path.join(tmpDir, targetExisting), 'tampered');
    fs.writeFileSync(path.join(tmpDir, targetMissing), 'created');
    const dirtyAudit = auditAndRestoreProtectedSnapshots(tmpDir, snaps);
    assert.equal(dirtyAudit.violated, true);
    assert.deepEqual(dirtyAudit.modifiedPaths, [targetExisting, targetMissing]);
    assert.equal(fs.readFileSync(path.join(tmpDir, targetExisting), 'utf8'), 'original-state');
    assert.equal(fs.existsSync(path.join(tmpDir, targetMissing)), false);
  });

  test('prepareWriteRoleGuard, auditWriteRoleRound, and revertWriteRoleGuard cover fail-closed guards and reverts', () => {
    // Missing allowedPaths without allowAnyPath -> fail-closed
    const noAllowed = prepareWriteRoleGuard(tmpDir, {});
    assert.equal(noAllowed.ok, false);
    assert.match(noAllowed.error, /allowedPaths is required/);

    // Unignored snapshotDir inside repoRoot -> fail-closed
    const unignoredSnap = prepareWriteRoleGuard(tmpDir, {
      allowAnyPath: true,
      snapshotDir: path.join(tmpDir, 'unignored-snap'),
    });
    assert.equal(unignoredSnap.ok, false);
    assert.match(unignoredSnap.error, /snapshotDir inside repoRoot must be gitignored/);

    // extraProtectedPaths escaping repoRoot -> fail-closed
    const badExtra = prepareWriteRoleGuard(tmpDir, {
      allowAnyPath: true,
      extraProtectedPaths: ['../escape.txt'],
    });
    assert.equal(badExtra.ok, false);
    assert.match(badExtra.error, /escapes repoRoot/);

    // Unexpected dirty file -> fail-closed
    fs.writeFileSync(path.join(tmpDir, 'dirty.txt'), 'dirty');
    const dirtyGuard = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true });
    assert.equal(dirtyGuard.ok, false);
    assert.match(dirtyGuard.error, /Working tree is not clean \(dirty\.txt\)/);

    // Non-git dir -> git status failed
    const nonGit = createTempProject();
    try {
      const ngRes = prepareWriteRoleGuard(nonGit, { allowAnyPath: true });
      assert.equal(ngRes.ok, false);
      assert.match(ngRes.error, /git status failed/);
    } finally {
      cleanup(nonGit);
    }

    // Expected dirty file + gitignored snapshotDir -> ok; deleting baseline dirty file triggers violation + restore
    const okGuardRes = prepareWriteRoleGuard(tmpDir, {
      allowedPaths: ['src/app.ts'],
      expectedDirtyFiles: ['dirty.txt'],
      snapshotDir: path.join(tmpDir, '.planning', 'snap'),
      maxFixerFiles: 1,
    });
    assert.equal(okGuardRes.ok, true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.planning', 'snap', 'manifest.json')), true);

    // Worker deletes baseline dirty.txt and creates nested untracked dir + modifies unauthorized README.md
    fs.unlinkSync(path.join(tmpDir, 'dirty.txt'));
    fs.mkdirSync(path.join(tmpDir, 'nested', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'nested', 'sub', 'extra.ts'), 'x');
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'changed\n');

    const audit = auditWriteRoleRound(okGuardRes.guard);
    assert.equal(audit.ok, false);
    assert.equal(audit.reverted, true);
    assert.ok(audit.violations.some((v) => v.includes('Baseline dirty file deleted: dirty.txt')));
    assert.ok(audit.violations.some((v) => v.includes('Diff file cap exceeded')));
    assert.ok(audit.violations.some((v) => v.includes('Unauthorized files modified outside allowedPaths')));
    assert.equal(fs.readFileSync(path.join(tmpDir, 'dirty.txt'), 'utf8'), 'dirty');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'init\n');
    assert.equal(fs.existsSync(path.join(tmpDir, 'nested')), false);

    // Direct revertWriteRoleGuard restores tracked + deletes untracked while keeping baseline dirty.txt
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const x = 999;\n');
    fs.writeFileSync(path.join(tmpDir, 'temp-untracked.ts'), 'u');
    assert.equal(revertWriteRoleGuard(okGuardRes.guard), true);
    const restoredApp = fs.readFileSync(path.join(tmpDir, 'src', 'app.ts'), 'utf8');
    assert.ok(restoredApp === 'const x = 1;\n' || restoredApp === 'const x = 1;\r\n');
    assert.equal(fs.existsSync(path.join(tmpDir, 'temp-untracked.ts')), false);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'dirty.txt'), 'utf8'), 'dirty');

    // HEAD changed during round -> violation
    fs.unlinkSync(path.join(tmpDir, 'dirty.txt'));
    const cleanGuardRes = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true });
    assert.equal(cleanGuardRes.ok, true);
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'committed\n');
    assert.equal(execGit(['add', 'README.md'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'worker commit'], { cwd: tmpDir }).exitCode, 0);
    const headAudit = auditWriteRoleRound(cleanGuardRes.guard);
    assert.equal(headAudit.ok, false);
    assert.ok(headAudit.violations.some((v) => v.includes('HEAD changed during round')));
  });

  test('detectPublicApiChanges covers non-code, allowedApiFiles, untracked, tracked export/module.exports, and non-git', () => {
    const headBefore = execGit(['rev-parse', 'HEAD'], { cwd: tmpDir }).stdout.trim();

    // Non-code file with export text is ignored
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'export const x = 1;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['README.md'], []), {
      violated: false,
      unauthorizedApiFiles: [],
    });

    // Untracked .ts without export -> ok; with export -> violated; in allowedApiFiles -> ok
    fs.writeFileSync(path.join(tmpDir, 'src', 'internal.ts'), 'const helper = 1;\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'newpub.ts'), 'export function pub() {}\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/internal.ts'], []), {
      violated: false,
      unauthorizedApiFiles: [],
    });
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/newpub.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/newpub.ts'],
    });
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/newpub.ts'], ['src/newpub.ts']), {
      violated: false,
      unauthorizedApiFiles: [],
    });

    // Tracked .ts: internal edit -> ok; export added -> violated
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const x = 2;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: false,
      unauthorizedApiFiles: [],
    });
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const x = 2;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/app.ts'],
    });

    // Non-git dir -> git-status-failed
    const nonGit = createTempProject();
    try {
      assert.deepEqual(detectPublicApiChanges(nonGit, headBefore, ['src/app.ts'], []), {
        violated: true,
        unauthorizedApiFiles: ['git-status-failed'],
      });
    } finally {
      cleanup(nonGit);
    }
  });

  test('restoreFromSnapshotDir table-driven validation rejections, excludeRelPaths, and existed=false unlink', () => {
    const snapDir = createTempProject();
    try {
      // 1) Missing manifest.json
      assert.deepEqual(restoreFromSnapshotDir(tmpDir, snapDir), { ok: false, restored: [] });

      // 2) Invalid manifest shapes
      const manifestPath = path.join(snapDir, 'manifest.json');
      const rel = 'src/app.ts';
      const goodKey = crypto.createHash('sha256').update(rel).digest('hex').slice(0, 16);
      const goodBuf = Buffer.from('restored\n');
      const goodHash = crypto.createHash('sha256').update(goodBuf).digest('hex');

      const badManifests = [
        { entries: 'not-array' },
        { entries: [{ relPath: 123, existed: false, hash: null, key: goodKey }] },
        { entries: [{ relPath: rel, existed: false, hash: null, key: 'bad' }] },
        { entries: [{ relPath: rel, existed: false, hash: null, key: '0123456789abcdef' }] },
        { entries: [{ relPath: '../escape.txt', existed: false, hash: null, key: crypto.createHash('sha256').update('../escape.txt').digest('hex').slice(0, 16) }] },
        { entries: [{ relPath: rel, existed: true, hash: 'short', key: goodKey }] },
        { entries: [{ relPath: rel, existed: true, hash: goodHash, key: goodKey }] }, // missing .bak
      ];
      for (const m of badManifests) {
        fs.writeFileSync(manifestPath, JSON.stringify(m));
        assert.deepEqual(restoreFromSnapshotDir(tmpDir, snapDir), { ok: false, restored: [] });
      }

      // Tampered .bak hash mismatch
      fs.writeFileSync(path.join(snapDir, `${goodKey}.bak`), Buffer.from('tampered'));
      fs.writeFileSync(manifestPath, JSON.stringify({ entries: [{ relPath: rel, existed: true, hash: goodHash, key: goodKey }] }));
      assert.deepEqual(restoreFromSnapshotDir(tmpDir, snapDir), { ok: false, restored: [] });

      // Valid restore with excludeRelPaths + existed=false unlink
      const newRel = 'src/new-created.ts';
      const newKey = crypto.createHash('sha256').update(newRel).digest('hex').slice(0, 16);
      fs.writeFileSync(path.join(tmpDir, newRel), 'should be unlinked');
      fs.writeFileSync(path.join(tmpDir, rel), 'modified');
      fs.writeFileSync(path.join(snapDir, `${goodKey}.bak`), goodBuf);
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          entries: [
            { relPath: rel, existed: true, hash: goodHash, key: goodKey },
            { relPath: newRel, existed: false, hash: null, key: newKey },
          ],
        }),
      );

      const res = restoreFromSnapshotDir(tmpDir, snapDir, { excludeRelPaths: [rel] });
      assert.deepEqual(res, { ok: true, restored: [newRel] });
      assert.equal(fs.readFileSync(path.join(tmpDir, rel), 'utf8'), 'modified');
      assert.equal(fs.existsSync(path.join(tmpDir, newRel)), false);
    } finally {
      cleanup(snapDir);
    }
  });
});

describe('dispatch-verify mutation hardening round 2 (exact assertions)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'init\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const keep = 1;\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'mod.cjs'), 'const a = 1;\n');
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('runVerifyCommands & runVerifyCommandsAsync exact fields, 2000-char boundary, stdout fallback, and missing cwd', async () => {
    // Exactly 2000 chars -> NOT truncated; 2001 chars -> truncated to 2019 chars
    const exact2000 = runVerifyCommands(tmpDir, ['  node -e "process.stdout.write(\'x\'.repeat(2000))"  ']);
    assert.equal(exact2000.passed, true);
    assert.equal(exact2000.skipped, false);
    assert.equal(exact2000.results[0].command, 'node -e "process.stdout.write(\'x\'.repeat(2000))"');
    assert.equal(exact2000.results[0].exitCode, 0);
    assert.equal(exact2000.results[0].timedOut, false);
    assert.equal(exact2000.results[0].stdout.length, 2000);
    assert.equal(exact2000.results[0].stderr, '');

    const over2000 = runVerifyCommands(tmpDir, ['node -e "process.stdout.write(\'y\'.repeat(2001)); process.exit(4)"']);
    assert.equal(over2000.passed, false);
    assert.equal(over2000.results[0].stdout.length, 2019);
    assert.match(over2000.results[0].stdout, /\.\.\.\[truncated\]\.\.\./);
    assert.equal(over2000.findings[0].sourceKind, 'code');
    assert.equal(over2000.findings[0].severity, 'critical');
    assert.equal(over2000.findings[0].preDowngradeSeverity, 'critical');
    assert.equal(over2000.findings[0].downgraded, false);
    assert.equal(over2000.findings[0].dimension, 'verify-runner');
    assert.equal(over2000.findings[0].recurrence, 1);
    assert.equal(over2000.findings[0].disposition, 'open');
    assert.equal(over2000.findings[0].driftDetected, false);
    assert.deepEqual(over2000.findings[0].driftFields, []);
    assert.match(over2000.findings[0].description, /\[truncated\]/);

    // Async stdout fallback on non-zero exit + multi-command pass/fail + missing cwd error event
    const asyncMulti = await runVerifyCommandsAsync(tmpDir, [
      'node -e "process.exit(0)"',
      'node -e "process.stdout.write(\'out-only\'); process.exit(5)"',
    ]);
    assert.equal(asyncMulti.passed, false);
    assert.equal(asyncMulti.skipped, false);
    assert.equal(asyncMulti.results.length, 2);
    assert.equal(asyncMulti.results[0].passed, true);
    assert.equal(asyncMulti.results[1].passed, false);
    assert.equal(asyncMulti.findings.length, 1);
    assert.match(asyncMulti.findings[0].description, /Command "node -e "process\.stdout\.write\('out-only'\); process\.exit\(5\)"" failed \(exit-5\): out-only/);

    const missingCwd = await runVerifyCommandsAsync(path.join(tmpDir, 'no-such-dir'), ['node -v']);
    assert.equal(missingCwd.passed, false);
    assert.equal(missingCwd.results[0].passed, false);
    assert.equal(missingCwd.results[0].timedOut, false);
  });

  test('auditAndRestoreProtectedSnapshots handles invalid relPath, deleted file recreation, and external snapshotDir', () => {
    const invalidAudit = auditAndRestoreProtectedSnapshots(tmpDir, [
      { relPath: '../bad.txt', existed: false, hash: null, content: null },
    ]);
    assert.deepEqual(invalidAudit, { violated: true, modifiedPaths: ['../bad.txt'] });

    // Deleted existing protected file is recreated
    const stateFile = path.join(tmpDir, '.planning', 'STATE.md');
    fs.writeFileSync(stateFile, 'keep-me');
    const snaps = captureProtectedSnapshots(tmpDir, ['.planning/STATE.md']);
    fs.unlinkSync(stateFile);
    const recAudit = auditAndRestoreProtectedSnapshots(tmpDir, snaps);
    assert.deepEqual(recAudit, { violated: true, modifiedPaths: ['.planning/STATE.md'] });
    assert.equal(fs.readFileSync(stateFile, 'utf8'), 'keep-me');

    // External snapshotDir outside repoRoot succeeds without .gitignore; no-commit repo fails HEAD check
    const extSnap = createTempProject();
    const emptyGit = createTempProject();
    assert.equal(execGit(['init'], { cwd: emptyGit }).exitCode, 0);
    try {
      const extGuard = prepareWriteRoleGuard(tmpDir, {
        allowedPaths: ['./src/app.ts'],
        snapshotDir: extSnap,
      });
      assert.equal(extGuard.ok, true);
      assert.equal(extGuard.guard.maxFixerFiles, 5);
      assert.deepEqual(extGuard.guard.allowedPaths, ['src/app.ts']);
      assert.equal(fs.existsSync(path.join(extSnap, 'manifest.json')), true);

      const noCommit = prepareWriteRoleGuard(emptyGit, { allowAnyPath: true });
      assert.equal(noCommit.ok, false);
      assert.match(noCommit.error, /git rev-parse HEAD failed/);
    } finally {
      cleanup(extSnap);
      cleanup(emptyGit);
    }
  });

  test('auditWriteRoleRound passing round, protected planning violation, baseline modification, git mv, and revertWriteRoleGuard failure', () => {
    fs.writeFileSync(path.join(tmpDir, '.planning', 'STATE.md'), 'state-v1');
    fs.writeFileSync(path.join(tmpDir, 'base-dirty.txt'), 'base-v1');

    const guardRes = prepareWriteRoleGuard(tmpDir, {
      allowedPaths: ['src/app.ts'],
      expectedDirtyFiles: ['./base-dirty.txt'],
    });
    assert.equal(guardRes.ok, true);
    assert.equal('snapshotDir' in guardRes.guard, false);

    // 1) Clean allowed edit with untouched baseline dirty file -> ok: true, reverted: false
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export const keep = 2;\n');
    const cleanAudit = auditWriteRoleRound(guardRes.guard);
    assert.equal(cleanAudit.ok, true);
    assert.equal(cleanAudit.reverted, false);
    assert.deepEqual(cleanAudit.violations, []);
    assert.ok(cleanAudit.touchedFiles.includes('src/app.ts'));

    // 2) Modify protected .planning/STATE.md + modify baseline dirty file -> violations & both restored
    fs.writeFileSync(path.join(tmpDir, '.planning', 'STATE.md'), 'hacked');
    fs.writeFileSync(path.join(tmpDir, 'base-dirty.txt'), 'base-hacked');
    const violAudit = auditWriteRoleRound(guardRes.guard);
    assert.equal(violAudit.ok, false);
    assert.equal(violAudit.reverted, true);
    assert.ok(violAudit.violations.some((v) => v.includes('Protected planning files modified: .planning/STATE.md')));
    assert.ok(violAudit.violations.some((v) => v.includes('Unauthorized files modified outside allowedPaths')));
    assert.equal(fs.readFileSync(path.join(tmpDir, '.planning', 'STATE.md'), 'utf8'), 'state-v1');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'base-dirty.txt'), 'utf8'), 'base-v1');

    // 3) git mv (porcelain R entry) parses cleanly in auditWriteRoleRound
    fs.unlinkSync(path.join(tmpDir, 'base-dirty.txt'));
    const mvGuard = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['src/renamed.ts', 'src/app.ts'], maxFixerFiles: 2 });
    assert.equal(mvGuard.ok, true);
    assert.equal(execGit(['mv', 'src/app.ts', 'src/renamed.ts'], { cwd: tmpDir }).exitCode, 0);
    const mvAudit = auditWriteRoleRound(mvGuard.guard);
    assert.equal(mvAudit.ok, true);
    assert.ok(mvAudit.touchedFiles.includes('src/renamed.ts'));

    // 4) revertWriteRoleGuard on non-git repo returns false
    const nonGit = createTempProject();
    try {
      assert.equal(revertWriteRoleGuard({ ...mvGuard.guard, repoRoot: nonGit }), false);
    } finally {
      cleanup(nonGit);
    }
  });

  test('detectPublicApiChanges covers module.exports, export removal, escaping untracked, and bad gitBefore', () => {
    const headBefore = execGit(['rev-parse', 'HEAD'], { cwd: tmpDir }).stdout.trim();

    // module.exports = added to .cjs -> violated
    fs.writeFileSync(path.join(tmpDir, 'src', 'mod.cjs'), 'const a = 1;\nmodule.exports = { a };\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/mod.cjs'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/mod.cjs'],
    });

    // Removing an export from .ts -> violated
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const keep = 1;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/app.ts'],
    });

    // Escaping untracked path + bad gitBefore hash
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['../escape.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['../escape.ts'],
    });
    assert.deepEqual(detectPublicApiChanges(tmpDir, '0000000000000000000000000000000000000000', ['src/app.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/app.ts'],
    });
  });

  test('restoreFromSnapshotDir handles bad JSON, deleted file recreation, and non-existent no-op', () => {
    const snapDir = createTempProject();
    try {
      const manifestPath = path.join(snapDir, 'manifest.json');
      fs.writeFileSync(manifestPath, '{bad json');
      assert.deepEqual(restoreFromSnapshotDir(tmpDir, snapDir), { ok: false, restored: [] });

      // Existed=true file deleted on disk -> recreated; existed=false file absent on disk -> no-op
      const delRel = 'sub/recreated.ts';
      const absentRel = 'sub/never-created.ts';
      const delBuf = Buffer.from('recreated-bytes');
      const delHash = crypto.createHash('sha256').update(delBuf).digest('hex');
      const delKey = crypto.createHash('sha256').update(delRel).digest('hex').slice(0, 16);
      const absentKey = crypto.createHash('sha256').update(absentRel).digest('hex').slice(0, 16);

      fs.writeFileSync(path.join(snapDir, `${delKey}.bak`), delBuf);
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          entries: [
            { relPath: delRel, existed: true, hash: delHash, key: delKey },
            { relPath: absentRel, existed: false, hash: null, key: absentKey },
          ],
        }),
      );

      const res = restoreFromSnapshotDir(tmpDir, snapDir);
      assert.deepEqual(res, { ok: true, restored: [delRel] });
      assert.equal(fs.readFileSync(path.join(tmpDir, delRel), 'utf8'), 'recreated-bytes');
      assert.equal(fs.existsSync(path.join(tmpDir, absentRel)), false);
    } finally {
      cleanup(snapDir);
    }
  });
});

describe('dispatch-verify mutation hardening round 3 (advice checklist 1-5)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'init\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const x = 1;\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'mod.js'), 'const y = 1;\n');
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('checklist 1: restoreFromSnapshotDir manifest validation table leaves target untouched', () => {
    const snapDir = createTempProject();
    try {
      const target = path.join(tmpDir, 'src', 'app.ts');
      const beforeContent = fs.readFileSync(target, 'utf8');
      const rel = 'src/app.ts';
      const validKey = crypto.createHash('sha256').update(rel).digest('hex').slice(0, 16);
      const buf = Buffer.from('new');
      const validHash = crypto.createHash('sha256').update(buf).digest('hex');
      fs.writeFileSync(path.join(snapDir, `${validKey}.bak`), buf);

      const cases = [
        { relPath: 123, existed: false, hash: null, key: validKey },
        { relPath: null, existed: false, hash: null, key: validKey },
        { relPath: rel, existed: false, hash: null, key: 123 },
        { relPath: rel, existed: false, hash: null, key: null },
        { relPath: rel, existed: false, hash: null, key: validKey.slice(0, 15) },
        { relPath: rel, existed: false, hash: null, key: `${validKey}0` },
        { relPath: rel, existed: false, hash: null, key: validKey.toUpperCase() },
        { relPath: rel, existed: false, hash: null, key: `${validKey.slice(0, 15)}g` },
        { relPath: rel, existed: true, hash: 123, key: validKey },
        { relPath: rel, existed: true, hash: null, key: validKey },
        { relPath: rel, existed: true, hash: validHash.slice(0, 63), key: validKey },
        { relPath: rel, existed: true, hash: `${validHash}0`, key: validKey },
        { relPath: rel, existed: true, hash: validHash.toUpperCase(), key: validKey },
        { relPath: rel, existed: true, hash: `${validHash.slice(0, 63)}z`, key: validKey },
      ];
      const manifestPath = path.join(snapDir, 'manifest.json');
      for (const entry of cases) {
        fs.writeFileSync(manifestPath, JSON.stringify({ entries: [entry] }));
        assert.deepEqual(restoreFromSnapshotDir(tmpDir, snapDir), { ok: false, restored: [] });
        assert.equal(fs.readFileSync(target, 'utf8'), beforeContent);
      }
    } finally {
      cleanup(snapDir);
    }
  });

  test('checklist 2: restoreFromSnapshotDir rollback on mid-restore failure and rollbackErrors throw', (t) => {
    const snapDir = createTempProject();
    try {
      // 1) Entry 1 existed=true on absent file (hadPrev=false) + Entry 2 existed=false on existing file (hadPrev=true)
      //    + Entry 3 fails on directory -> Entry 1 unlinked, Entry 2 recreated!
      const f1 = 'new-from-snap.txt';
      const f2 = 'was-present.txt';
      const f3 = 'dir-target';
      fs.writeFileSync(path.join(tmpDir, f2), 'prev-f2');
      fs.mkdirSync(path.join(tmpDir, f3), { recursive: true });

      const b1 = Buffer.from('snap-f1');
      const b3 = Buffer.from('snap-f3');
      const k1 = crypto.createHash('sha256').update(f1).digest('hex').slice(0, 16);
      const k2 = crypto.createHash('sha256').update(f2).digest('hex').slice(0, 16);
      const k3 = crypto.createHash('sha256').update(f3).digest('hex').slice(0, 16);
      fs.writeFileSync(path.join(snapDir, `${k1}.bak`), b1);
      fs.writeFileSync(path.join(snapDir, `${k3}.bak`), b3);

      const manifestPath = path.join(snapDir, 'manifest.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          entries: [
            { relPath: f1, existed: true, hash: crypto.createHash('sha256').update(b1).digest('hex'), key: k1 },
            { relPath: f2, existed: false, hash: null, key: k2 },
            { relPath: f3, existed: true, hash: crypto.createHash('sha256').update(b3).digest('hex'), key: k3 },
          ],
        }),
      );

      const rb = restoreFromSnapshotDir(tmpDir, snapDir);
      assert.deepEqual(rb, { ok: false, restored: [] });
      assert.equal(fs.existsSync(path.join(tmpDir, f1)), false);
      assert.equal(fs.readFileSync(path.join(tmpDir, f2), 'utf8'), 'prev-f2');

      // 2) Rollback itself fails -> throws Error('restoreFromSnapshotDir failed (...) and rollback failed (...)')
      const origUnlink = fs.unlinkSync.bind(fs);
      t.mock.method(fs, 'unlinkSync', (p) => {
        if (String(p).endsWith(f1)) {
          throw new Error('unlink-denied');
        }
        return origUnlink(p);
      });
      assert.throws(
        () => restoreFromSnapshotDir(tmpDir, snapDir),
        (err) =>
          err instanceof Error &&
          err.message.includes('restoreFromSnapshotDir failed') &&
          err.message.includes('and rollback failed') &&
          err.message.includes('new-from-snap.txt: unlink-denied'),
      );
    } finally {
      cleanup(snapDir);
    }
  });

  test('checklist 3: detectPublicApiChanges export regex positive/negative (+/- lines)', () => {
    const headBefore = execGit(['rev-parse', 'HEAD'], { cwd: tmpDir }).stdout.trim();

    // Negative: non-export lines in tracked .ts
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const x = 1;\nconst exported = 2;\n// export const c = 3;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: false,
      unauthorizedApiFiles: [],
    });

    // Positive + lines for every EXPORT_SIGNATURE_RE alternative
    const exportLines = [
      'export default function d() {}',
      "export * from './other';",
      'export { x };',
      'export declare const d: number;',
      'export abstract class A {}',
      'export async function af() {}',
      'export interface I {}',
      'export type T = string;',
      'export enum E { A }',
      'export = 42;',
    ];
    for (const line of exportLines) {
      fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), `const x = 1;\n${line}\n`);
      const res = detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []);
      assert.deepEqual(res, { violated: true, unauthorizedApiFiles: ['src/app.ts'] }, `Expected violation for +${line}`);
    }

    // Positive + and - exports.bar = in .js
    fs.writeFileSync(path.join(tmpDir, 'src', 'mod.js'), 'const y = 1;\nexports.bar = 1;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/mod.js'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/mod.js'],
    });
    assert.equal(execGit(['add', 'src/mod.js'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'add exports.bar'], { cwd: tmpDir }).exitCode, 0);
    const headWithBar = execGit(['rev-parse', 'HEAD'], { cwd: tmpDir }).stdout.trim();
    fs.writeFileSync(path.join(tmpDir, 'src', 'mod.js'), 'const y = 1;\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headWithBar, ['src/mod.js'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/mod.js'],
    });
  });

  test('checklist 4: prepareWriteRoleGuard snapshotDir boundaries, staged/root untracked revert, and probeErrors', () => {
    // 1) snapshotDir === repoRoot -> fail-closed
    const eqSnap = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true, snapshotDir: tmpDir });
    assert.equal(eqSnap.ok, false);
    assert.match(eqSnap.error, /snapshotDir inside repoRoot must be gitignored:/);

    // 2) snapshotDir === parent ('..') and sibling ('../snap-sib') -> allowed
    const parentSnap = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true, snapshotDir: path.dirname(tmpDir) });
    assert.equal(parentSnap.ok, true);
    const sibDir = path.join(path.dirname(tmpDir), `snap-sib-${Date.now()}`);
    try {
      const sibSnap = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true, snapshotDir: sibDir });
      assert.equal(sibSnap.ok, true);
    } finally {
      cleanup(sibDir);
    }

    // 3) Staged edit + untracked file directly at repoRoot (dir === resolvedRoot, ancestor loop does not touch repoRoot)
    const g = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['README.md'] });
    assert.equal(g.ok, true);
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'staged-change\n');
    assert.equal(execGit(['add', 'src/app.ts'], { cwd: tmpDir }).exitCode, 0);
    fs.writeFileSync(path.join(tmpDir, 'root-extra.txt'), 'extra');
    const stagedAudit = auditWriteRoleRound(g.guard);
    assert.equal(stagedAudit.ok, false);
    assert.equal(stagedAudit.reverted, true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'root-extra.txt')), false);
    assert.equal(fs.existsSync(tmpDir), true);

    // 4) Non-git repoRoot -> probeErrors populate violations and reverted=false
    const nonGit = createTempProject();
    try {
      const probeFail = auditWriteRoleRound({ ...g.guard, repoRoot: nonGit });
      assert.equal(probeFail.ok, false);
      assert.equal(probeFail.reverted, false);
      assert.ok(probeFail.violations.some((v) => v.startsWith('git rev-parse HEAD failed:')));
      assert.ok(probeFail.violations.some((v) => v.startsWith('git diff failed:')));
      assert.ok(probeFail.violations.some((v) => v.startsWith('git status failed:')));
    } finally {
      cleanup(nonGit);
    }
  });

  test('checklist 5: runVerifyCommands & runVerifyCommandsAsync error.message fallback, exit-err, and timeout hashes', async () => {
    const missingDir = path.join(tmpDir, 'missing-cwd');
    const cmd = 'node -v';
    const expectedErrId = `VR-${crypto.createHash('sha256').update(`${cmd}:exit-err`).digest('hex').slice(0, 8)}`;

    const syncErr = runVerifyCommands(missingDir, [cmd]);
    assert.equal(syncErr.passed, false);
    assert.equal(syncErr.results[0].exitCode, null);
    assert.equal(syncErr.results[0].timedOut, false);
    assert.ok(syncErr.results[0].stderr.length > 0);
    assert.equal(syncErr.findings[0].id, expectedErrId);
    assert.equal(syncErr.findings[0].title, `Verify command failed: ${cmd}`);
    assert.match(syncErr.findings[0].description, /failed \(exit-err\):/);

    const asyncErr = await runVerifyCommandsAsync(missingDir, [cmd]);
    assert.equal(asyncErr.passed, false);
    assert.equal(asyncErr.results[0].exitCode, null);
    assert.equal(asyncErr.results[0].stdout, '');
    assert.ok(asyncErr.results[0].stderr.length > 0);
    assert.equal(asyncErr.findings[0].id, expectedErrId);
    assert.match(asyncErr.findings[0].description, /failed \(exit-err\):/);

    const timeoutCmd = 'node -e "setTimeout(() => {}, 5000)"';
    const expectedTimeoutId = `VR-${crypto.createHash('sha256').update(`${timeoutCmd}:timeout`).digest('hex').slice(0, 8)}`;
    const asyncTo = await runVerifyCommandsAsync(tmpDir, [timeoutCmd], { timeoutMs: SHORT_VERIFY_TIMEOUT_MS });
    assert.equal(asyncTo.passed, false);
    assert.equal(asyncTo.results[0].timedOut, true);
    assert.equal(asyncTo.results[0].exitCode, null);
    assert.equal(asyncTo.findings[0].id, expectedTimeoutId);
    assert.match(asyncTo.findings[0].description, /failed \(timeout\):/);
  });
});

describe('dispatch-verify mutation hardening round 4 (mini checklist 1-7)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'init\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'export function keepFn() {\n  const inner = 1;\n  return inner;\n}\n');
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('items 1-3: parsePorcelainZPaths 1-char & empty, normalizeRepoRelPath ./, and truncateText non-string/trim', () => {
    // Item 1: 1-char filename 'a' -> `?? a\0` (length === 4); clean tree -> empty stdout
    fs.writeFileSync(path.join(tmpDir, 'a'), '1');
    const oneCharRefusal = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['a'] });
    assert.equal(oneCharRefusal.ok, false);
    assert.match(oneCharRefusal.error, /Working tree is not clean \(a\)/);

    const oneCharAllowed = prepareWriteRoleGuard(tmpDir, {
      allowedPaths: ['./a/b', 'a/b', './'],
      expectedDirtyFiles: ['a'],
    });
    assert.equal(oneCharAllowed.ok, true);
    // Item 2: normalizeRepoRelPath('./a/b') -> 'a/b', ('a/b') -> 'a/b', ('./') -> '.'
    assert.deepEqual(oneCharAllowed.guard.allowedPaths, ['a/b', 'a/b', '']);

    // Item 3: truncateText trims stderr and handles non-string stdout/stderr
    const trimRes = runVerifyCommands(tmpDir, ['node -e "process.stderr.write(\'  padded-err  \\n\'); process.exit(2)"']);
    assert.equal(trimRes.results[0].stdout, '');
    assert.equal(trimRes.results[0].stderr, 'padded-err');

    const missingRes = runVerifyCommands(path.join(tmpDir, 'missing-dir'), ['node -v']);
    assert.equal(missingRes.results[0].stdout, '');
    assert.ok(missingRes.results[0].stderr.length > 0);
  });

  test('item 4: detectPublicApiChanges +export, -export, and internal-only edit inside export function', () => {
    const headBefore = execGit(['rev-parse', 'HEAD'], { cwd: tmpDir }).stdout.trim();

    // Internal-only edit inside `export function keepFn()` -> hunk header has `export function keepFn()` without +/- -> not violated
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'app.ts'),
      'export function keepFn() {\n  const inner = 2;\n  return inner;\n}\n',
    );
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: false,
      unauthorizedApiFiles: [],
    });

    // + only export line
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'app.ts'),
      'export function keepFn() {\n  const inner = 1;\n  return inner;\n}\nexport const added = 1;\n',
    );
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/app.ts'],
    });

    // - only export line
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'function keepFn() {\n  const inner = 1;\n  return inner;\n}\n');
    assert.deepEqual(detectPublicApiChanges(tmpDir, headBefore, ['src/app.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['src/app.ts'],
    });
  });

  test('items 5-7: auditWriteRoleRound probeErrors, revertWriteRoleGuard diff/status matrix, and scopedRevertFiles dir walk', (t) => {
    const childProcess = require('node:child_process');
    const gRes = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['src/app.ts'] });
    assert.equal(gRes.ok, true);

    // Item 7: nested dir d1/d2/d3/extra.ts with d1/keep.txt (tracked) vs empty d4/d5/extra.ts
    fs.mkdirSync(path.join(tmpDir, 'd1', 'd2', 'd3'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'd1', 'keep.txt'), 'keep\n');
    assert.equal(execGit(['add', 'd1/keep.txt'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'keep'], { cwd: tmpDir }).exitCode, 0);

    const g2 = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['README.md'] });
    assert.equal(g2.ok, true);
    fs.mkdirSync(path.join(tmpDir, 'd1', 'd2', 'd3'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'd1', 'd2', 'd3', 'extra.ts'), 'x');
    fs.mkdirSync(path.join(tmpDir, 'd4', 'd5'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'd4', 'd5', 'extra.ts'), 'y');

    const nestedAudit = auditWriteRoleRound(g2.guard);
    assert.equal(nestedAudit.ok, false);
    assert.equal(nestedAudit.reverted, true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'd1', 'keep.txt')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'd1', 'd2')), false);
    assert.equal(fs.existsSync(path.join(tmpDir, 'd4')), false);
    assert.equal(fs.existsSync(tmpDir), true);

    // Item 6: revertWriteRoleGuard when diff fails (bad gitBefore) vs status fails -> returns false and skips revert
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'dirty-no-revert\n');
    assert.equal(revertWriteRoleGuard({ ...g2.guard, gitBefore: '0000000000000000000000000000000000000000' }), false);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf8'), 'dirty-no-revert\n');

    // Mock spawnSync to test Item 5 (diffExitCode=0 + status fail, diff fail with stderr trim/missing) and Item 6 (status fail with diff=0)
    const realSpawnSync = childProcess.spawnSync.bind(childProcess);
    let mockMode = 'diff-ok-status-fail';
    t.mock.method(childProcess, 'spawnSync', (cmd, args, opts) => {
      if (cmd === 'git' && Array.isArray(args)) {
        if (mockMode === 'diff-ok-status-fail' && args[0] === 'status') {
          return { status: 2, stdout: '', stderr: '  status-err  ' };
        }
        if (mockMode === 'diff-fail-no-stderr' && args[0] === 'diff') {
          return { status: 3, stdout: '', stderr: undefined };
        }
        if (mockMode === 'diff-fail-with-stderr' && args[0] === 'diff') {
          return { status: 4, stdout: '', stderr: '  diff-boom  \n' };
        }
      }
      return realSpawnSync(cmd, args, opts);
    });

    assert.equal(revertWriteRoleGuard(g2.guard), false);

    const statusFailAudit = auditWriteRoleRound(g2.guard);
    assert.equal(statusFailAudit.ok, false);
    assert.equal(statusFailAudit.reverted, false);
    assert.ok(statusFailAudit.violations.includes('git status failed: status-err'));

    mockMode = 'diff-fail-no-stderr';
    const diffFailNoStderr = auditWriteRoleRound(g2.guard);
    assert.equal(diffFailNoStderr.ok, false);
    assert.equal(diffFailNoStderr.reverted, false);
    assert.ok(diffFailNoStderr.violations.includes('git diff failed: '));

    mockMode = 'diff-fail-with-stderr';
    const diffFailStderr = auditWriteRoleRound(g2.guard);
    assert.equal(diffFailStderr.ok, false);
    assert.equal(diffFailStderr.reverted, false);
    assert.ok(diffFailStderr.violations.includes('git diff failed: diff-boom'));
  });
});

describe('dispatch-verify mutation hardening round 5 (micro checklist 1-6)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), 'init\n');
    fs.writeFileSync(path.join(tmpDir, 'src', 'app.ts'), 'const x = 1;\n');
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('micro 1-2: normalizeRepoRelPath backslash/trim & auditAndRestoreProtectedSnapshots 4-combo states', () => {
    // Micro 1: 'a\\b\\c' -> 'a/b/c', ' a/b ' -> 'a/b'
    const gNorm = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['a\\b\\c', ' a/b '] });
    assert.equal(gNorm.ok, true);
    assert.deepEqual(gNorm.guard.allowedPaths, ['a/b/c', 'a/b']);

    // Micro 2: 4 combinations of existed & content
    const p1 = '.planning/S1.md';
    const p2 = '.planning/S2.md';
    const p3 = '.planning/S3.md';
    const p4 = '.planning/S4.md';
    fs.writeFileSync(path.join(tmpDir, p1), 'orig-1');
    fs.writeFileSync(path.join(tmpDir, p2), 'orig-2');
    const s1 = captureProtectedSnapshots(tmpDir, [p1])[0];
    const s2 = { ...captureProtectedSnapshots(tmpDir, [p2])[0], content: null };
    const s3 = captureProtectedSnapshots(tmpDir, [p3])[0]; // existed: false
    const s4 = captureProtectedSnapshots(tmpDir, [p4])[0]; // existed: false

    fs.writeFileSync(path.join(tmpDir, p1), 'tampered-1');
    fs.writeFileSync(path.join(tmpDir, p2), 'tampered-2');
    fs.writeFileSync(path.join(tmpDir, p3), 'created-3');

    const audit = auditAndRestoreProtectedSnapshots(tmpDir, [s1, s2, s3, s4]);
    assert.deepEqual(audit, { violated: true, modifiedPaths: [p1, p2, p3] });
    assert.equal(fs.readFileSync(path.join(tmpDir, p1), 'utf8'), 'orig-1');
    assert.equal(fs.readFileSync(path.join(tmpDir, p2), 'utf8'), 'tampered-2');
    assert.equal(fs.existsSync(path.join(tmpDir, p3)), false);
    assert.equal(fs.existsSync(path.join(tmpDir, p4)), false);
  });

  test('micro 3-6: parsePorcelainZPaths R/C, snapshotDir exact paths, safePath=null, and status-fail fallback arrays', (t) => {
    const childProcess = require('node:child_process');
    const realSpawnSync = childProcess.spawnSync.bind(childProcess);

    // Micro 4: '..' vs '../sib' vs inside-repo unignored 'sub/snap'
    const parentSnap = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true, snapshotDir: path.dirname(tmpDir) });
    assert.equal(parentSnap.ok, true);
    assert.equal(parentSnap.guard.snapshotDir, path.dirname(tmpDir));

    const sibPath = path.join(path.dirname(tmpDir), `sib-${Date.now()}`);
    try {
      const sibSnap = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true, snapshotDir: sibPath });
      assert.equal(sibSnap.ok, true);
      assert.equal(sibSnap.guard.snapshotDir, sibPath);
    } finally {
      cleanup(sibPath);
    }

    const insideFail = prepareWriteRoleGuard(tmpDir, { allowAnyPath: true, snapshotDir: path.join(tmpDir, 'sub', 'snap') });
    assert.deepEqual(insideFail, {
      ok: false,
      error: 'snapshotDir inside repoRoot must be gitignored: sub/snap',
    });

    const baseGuardRes = prepareWriteRoleGuard(tmpDir, { allowedPaths: ['src/app.ts'] });
    assert.equal(baseGuardRes.ok, true);

    // Mock spawnSync for Micro 3 (R & C porcelain entries), Micro 5 (safePath=null), Micro 6 (status fail -> empty arrays)
    let mode = 'rc';
    t.mock.method(childProcess, 'spawnSync', (cmd, args, opts) => {
      if (cmd === 'git' && Array.isArray(args)) {
        if (mode === 'rc' && args[0] === 'status') {
          return {
            status: 0,
            stdout: 'R  src/new-r.ts\0src/old-r.ts\0C  src/new-c.ts\0src/old-c.ts\0',
            stderr: '',
          };
        }
        if (mode === 'escape-status' && args[0] === 'status') {
          return { status: 0, stdout: 'M  ../escape.ts\0', stderr: '' };
        }
        if (mode === 'escape-untracked' && args[0] === 'status') {
          return { status: 0, stdout: '?? ../escape-u.ts\0', stderr: '' };
        }
        if (mode === 'status-fail-with-stdout' && args[0] === 'status') {
          return { status: 2, stdout: 'M  ignored.ts\0?? untracked.ts\0', stderr: 'status-boom' };
        }
      }
      return realSpawnSync(cmd, args, opts);
    });

    // Micro 3: R & C entries skip old path token
    const rcGuard = prepareWriteRoleGuard(tmpDir, {
      allowAnyPath: true,
      expectedDirtyFiles: ['src/new-r.ts', 'src/new-c.ts'],
    });
    assert.equal(rcGuard.ok, true);
    assert.deepEqual(rcGuard.guard.baselineDirtyFiles, ['src/new-r.ts', 'src/new-c.ts']);

    // Micro 5a: scopedRevertFiles safePath=null -> reverted: false + exact violation
    mode = 'escape-status';
    const escAudit = auditWriteRoleRound(baseGuardRes.guard);
    assert.equal(escAudit.ok, false);
    assert.equal(escAudit.reverted, false);
    assert.ok(escAudit.violations.includes('Unauthorized files modified outside allowedPaths: ../escape.ts'));
    assert.ok(escAudit.violations.includes('Scoped revert failed for one or more modified files'));

    // Micro 5b: detectPublicApiChanges untracked safePath=null -> exact unauthorizedApiFiles
    mode = 'escape-untracked';
    assert.deepEqual(detectPublicApiChanges(tmpDir, baseGuardRes.guard.gitBefore, ['../escape-u.ts'], []), {
      violated: true,
      unauthorizedApiFiles: ['../escape-u.ts'],
    });

    // Micro 6: status fail ignores stdout and falls back to empty tracked/untracked arrays
    mode = 'status-fail-with-stdout';
    const statusFailRes = auditWriteRoleRound(baseGuardRes.guard);
    assert.deepEqual(statusFailRes, {
      ok: false,
      reverted: false,
      violations: ['git status failed: status-boom'],
      touchedFiles: [],
      untrackedFiles: [],
    });
  });
});
