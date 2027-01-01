import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NormalizedFinding } from './contract.cjs';
import { readOnlyGitEnv } from '../read-only-git-env.cjs';
import { tryWithinRoot, PathAcceptance } from '../security.cjs';
import { execGit, isSpawnTimeout, platformRestoreFileSync, retryRenameSync, toComparablePathKey } from '../shell-command-projection.cjs';

export const DEFAULT_VERIFY_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_FIXER_FILES = 5;
const MAX_OUTPUT_CHARS = 2000;

export const PROTECTED_PLANNING_FILES = [
  '.planning/PROJECT.md',
  '.planning/ROADMAP.md',
  '.planning/STATE.md',
  '.planning/REQUIREMENTS.md',
  '.planning/config.json',
] as const;

export interface VerifyCommandResult {
  readonly command: string;
  readonly passed: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export interface VerifyRunOutcome {
  readonly passed: boolean;
  readonly skipped: boolean;
  readonly results: readonly VerifyCommandResult[];
  readonly findings: NormalizedFinding[];
}

export interface ProtectedSnapshotEntry {
  readonly relPath: string;
  readonly existed: boolean;
  readonly hash: string | null;
  readonly content: Buffer | null;
}

export interface WriteRoleGuard {
  readonly repoRoot: string;
  readonly gitBefore: string;
  readonly snapshots: readonly ProtectedSnapshotEntry[];
  readonly baselineSnapshots: readonly ProtectedSnapshotEntry[];
  readonly maxFixerFiles: number;
  readonly allowedPaths?: readonly string[];
  readonly baselineDirtyFiles: readonly string[];
  readonly snapshotDir?: string;
}

export interface WriteRoleAuditResult {
  readonly ok: boolean;
  readonly reverted: boolean;
  readonly violations: readonly string[];
  readonly touchedFiles: readonly string[];
  readonly untrackedFiles: readonly string[];
}

function truncateText(text: unknown, maxChars = MAX_OUTPUT_CHARS): string {
  const s = typeof text === 'string' ? text.trim() : '';
  if (s.length <= maxChars) return s;
  const half = Math.floor(maxChars / 2);
  return `${s.slice(0, half)}\n...[truncated]...\n${s.slice(s.length - half)}`;
}

function shortHash(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 8);
}

/**
 * Execute user-configured deterministic verify commands (`build`/`typecheck`/`lint`/`test`)
 * with bounded timeout and output truncation. Failures become in-scope `critical` findings.
 */
export function runVerifyCommands(
  repoRoot: string,
  commands: readonly string[],
  opts: { readonly timeoutMs?: number; readonly allowEmpty?: boolean } = {},
): VerifyRunOutcome {
  const results: VerifyCommandResult[] = [];
  const findings: NormalizedFinding[] = [];
  const nonEmptyCommands = commands.map((c) => c.trim()).filter(Boolean);

  if (nonEmptyCommands.length === 0) {
    if (opts.allowEmpty === true) {
      return { passed: true, skipped: true, results, findings };
    }
    findings.push({
      id: 'VR-empty',
      sourceKind: 'code',
      severity: 'critical',
      preDowngradeSeverity: 'critical',
      downgraded: false,
      dimension: 'verify-runner',
      title: 'No verify commands configured',
      description: 'verify_commands is empty (fail-closed; pass allowEmpty: true to bypass)',
      recurrence: 1,
      disposition: 'open',
      driftDetected: false,
      driftFields: [],
    });
    return { passed: false, skipped: true, results, findings };
  }

  for (const trimmed of nonEmptyCommands) {
    const res = spawnSync(trimmed, [], {
      shell: true,
      cwd: repoRoot,
      timeout: opts.timeoutMs ?? 120_000,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    const timedOut = isSpawnTimeout(res);
    const passed = !timedOut && res.status === 0 && !res.error;
    const stdout = truncateText(res.stdout);
    const stderr = truncateText(res.stderr || (res.error ? res.error.message : ''));

    results.push({
      command: trimmed,
      passed,
      exitCode: res.status,
      timedOut,
      stdout,
      stderr,
    });

    if (!passed) {
      const sig = timedOut ? 'timeout' : `exit-${res.status ?? 'err'}`;
      const id = `VR-${shortHash(`${trimmed}:${sig}`)}`;
      const evidenceSnippet = stderr || stdout || `command failed (${sig})`;
      findings.push({
        id,
        sourceKind: 'code',
        severity: 'critical',
        preDowngradeSeverity: 'critical',
        downgraded: false,
        dimension: 'verify-runner',
        title: `Verify command failed: ${trimmed}`,
        description: `Command "${trimmed}" failed (${sig}): ${evidenceSnippet}`,
        recurrence: 1,
        disposition: 'open',
        driftDetected: false,
        driftFields: [],
      });
    }
  }

  return {
    passed: findings.length === 0,
    skipped: results.length === 0,
    results,
    findings,
  };
}

function runSingleVerifyCommandAsync(
  repoRoot: string,
  command: string,
  timeoutMs: number,
): Promise<{ status: number | null; timedOut: boolean; stdout: string; stderr: string; errorMessage: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, [], {
      shell: true,
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const cap = 4 * 1024 * 1024;

    const finish = (status: number | null, errorMessage: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, timedOut, stdout, stderr, errorMessage });
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < cap) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < cap) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) =>
      finish(timedOut ? null : code, timedOut ? 'verify command timed out' : ''),
    );

    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && typeof child.pid === 'number' && child.pid > 0) {
        spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
          encoding: 'utf8',
          timeout: 5_000,
        });
      }
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      setTimeout(() => finish(null, 'verify command timed out'), 250).unref();
    }, timeoutMs);
    timer.unref();
  });
}

/**
 * Non-blocking async variant of `runVerifyCommands` so the controller event loop
 * (e.g. lock heartbeats) keeps running while verify commands execute.
 */
export async function runVerifyCommandsAsync(
  repoRoot: string,
  commands: readonly string[],
  opts: { readonly timeoutMs?: number; readonly allowEmpty?: boolean } = {},
): Promise<VerifyRunOutcome> {
  const results: VerifyCommandResult[] = [];
  const findings: NormalizedFinding[] = [];
  const nonEmptyCommands = commands.map((c) => c.trim()).filter(Boolean);

  if (nonEmptyCommands.length === 0) {
    if (opts.allowEmpty === true) {
      return { passed: true, skipped: true, results, findings };
    }
    findings.push({
      id: 'VR-empty',
      sourceKind: 'code',
      severity: 'critical',
      preDowngradeSeverity: 'critical',
      downgraded: false,
      dimension: 'verify-runner',
      title: 'No verify commands configured',
      description: 'verify_commands is empty (fail-closed; pass allowEmpty: true to bypass)',
      recurrence: 1,
      disposition: 'open',
      driftDetected: false,
      driftFields: [],
    });
    return { passed: false, skipped: true, results, findings };
  }

  for (const trimmed of nonEmptyCommands) {
    const res = await runSingleVerifyCommandAsync(repoRoot, trimmed, opts.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS);
    const passed = !res.timedOut && res.status === 0 && !res.errorMessage;
    const stdout = truncateText(res.stdout);
    const stderr = truncateText(res.stderr || res.errorMessage);

    results.push({
      command: trimmed,
      passed,
      exitCode: res.status,
      timedOut: res.timedOut,
      stdout,
      stderr,
    });

    if (!passed) {
      const sig = res.timedOut ? 'timeout' : `exit-${res.status ?? 'err'}`;
      const id = `VR-${shortHash(`${trimmed}:${sig}`)}`;
      const evidenceSnippet = stderr || stdout || `command failed (${sig})`;
      findings.push({
        id,
        sourceKind: 'code',
        severity: 'critical',
        preDowngradeSeverity: 'critical',
        downgraded: false,
        dimension: 'verify-runner',
        title: `Verify command failed: ${trimmed}`,
        description: `Command "${trimmed}" failed (${sig}): ${evidenceSnippet}`,
        recurrence: 1,
        disposition: 'open',
        driftDetected: false,
        driftFields: [],
      });
    }
  }

  return {
    passed: findings.length === 0,
    skipped: results.length === 0,
    results,
    findings,
  };
}

function normalizeRepoRelPath(p: string): string {
  const posix = path.posix.normalize(p.replace(/\\/g, '/').trim());
  return posix.startsWith('./') ? posix.slice(2) : posix;
}

function comparableRelPath(p: string): string {
  const norm = normalizeRepoRelPath(p);
  return toComparablePathKey(norm);
}

function restoreProtectedFile(targetPath: string, content: Buffer): void {
  if (path.basename(targetPath) === 'STATE.md') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- #5120: lazy load avoids circular import with state.cjs
    const { withStateLock } = require('../state.cjs') as {
      withStateLock: <T>(statePath: string, fn: () => T) => T;
    };
    withStateLock(targetPath, () => platformRestoreFileSync(targetPath, content));
    return;
  }
  platformRestoreFileSync(targetPath, content);
}

/** Capture file-level sha256 + byte snapshots for repo-relative files (confined to `repoRoot`). */
export function captureProtectedSnapshots(
  repoRoot: string,
  relPaths: readonly string[] = PROTECTED_PLANNING_FILES,
): ProtectedSnapshotEntry[] {
  const entries: ProtectedSnapshotEntry[] = [];
  for (const relPath of relPaths) {
    const absPath = tryWithinRoot(relPath, repoRoot, PathAcceptance.RelativeOnly);
    if (absPath === null) {
      throw new Error(`Protected path escapes repoRoot or is invalid: ${relPath}`);
    }
    try {
      const buf = fs.readFileSync(absPath);
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      entries.push({ relPath: normalizeRepoRelPath(relPath), existed: true, hash, content: buf });
    } catch {
      entries.push({ relPath: normalizeRepoRelPath(relPath), existed: false, hash: null, content: null });
    }
  }
  return entries;
}

/** Detect and restore any unauthorized edits to snapshotted files. */
export function auditAndRestoreProtectedSnapshots(
  repoRoot: string,
  snapshots: readonly ProtectedSnapshotEntry[],
): { readonly violated: boolean; readonly modifiedPaths: readonly string[] } {
  const modifiedPaths: string[] = [];
  for (const snap of snapshots) {
    const absPath = tryWithinRoot(snap.relPath, repoRoot, PathAcceptance.RelativeOnly);
    if (absPath === null) {
      modifiedPaths.push(snap.relPath);
      continue;
    }
    let currentHash: string | null = null;
    let existsNow = false;
    try {
      const buf = fs.readFileSync(absPath);
      existsNow = true;
      currentHash = crypto.createHash('sha256').update(buf).digest('hex');
    } catch {
      existsNow = false;
    }

    const changed = snap.existed !== existsNow || snap.hash !== currentHash;
    if (changed) {
      modifiedPaths.push(snap.relPath);
      if (snap.existed && snap.content !== null) {
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        restoreProtectedFile(absPath, snap.content);
      } else if (!snap.existed && existsNow) {
        fs.unlinkSync(absPath);
      }
    }
  }
  return { violated: modifiedPaths.length > 0, modifiedPaths };
}

function execGitPorcelainZ(repoRoot: string): { exitCode: number; stdout: string; stderr: string } {
  const timeoutMs = 10_000;
  const res = spawnSync('git', ['status', '--porcelain', '-z', '-uall'], {
    cwd: repoRoot,
    env: readOnlyGitEnv(),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    exitCode: res.status ?? (res.error ? 1 : 0),
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? (res.error ? res.error.message : ''),
  };
}

function parsePorcelainZPaths(stdout: string): { tracked: string[]; untracked: string[] } {
  const tracked: string[] = [];
  const untracked: string[] = [];
  const tokens = stdout.split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const filePath = normalizeRepoRelPath(entry.slice(3));
    if (code === '??') {
      untracked.push(filePath);
    } else {
      tracked.push(filePath);
      // In `git status --porcelain -z`, R/C entries emit `XY new\0old\0`.
      if (code[0] === 'R' || code[0] === 'C') {
        i += 1;
      }
    }
  }
  return { tracked, untracked };
}

/**
 * Prepare write-role guard: requires a clean git working tree before dispatch,
 * records `git_before`, and captures `.planning/` file snapshots.
 */
export function prepareWriteRoleGuard(
  repoRoot: string,
  opts: {
    readonly maxFixerFiles?: number;
    readonly extraProtectedPaths?: readonly string[];
    readonly allowedPaths?: readonly string[];
    readonly allowAnyPath?: boolean;
    readonly expectedDirtyFiles?: readonly string[];
    readonly snapshotDir?: string;
  } = {},
): { readonly ok: true; readonly guard: WriteRoleGuard } | { readonly ok: false; readonly error: string } {
  if (opts.allowedPaths === undefined && opts.allowAnyPath !== true) {
    return {
      ok: false,
      error: 'allowedPaths is required for write-role dispatch (pass allowAnyPath: true to bypass)',
    };
  }
  if (opts.snapshotDir) {
    const resolvedRepo = path.resolve(repoRoot);
    const resolvedSnap = path.resolve(opts.snapshotDir);
    const relSnap = path.relative(resolvedRepo, resolvedSnap).replace(/\\/g, '/');
    const insideRepo =
      relSnap === '' || (relSnap !== '..' && !relSnap.startsWith('../') && !path.isAbsolute(relSnap));
    if (insideRepo) {
      const ignoreCheck = execGit(['check-ignore', '-q', relSnap], { cwd: repoRoot, timeout: 5_000 });
      if (ignoreCheck.exitCode !== 0) {
        return {
          ok: false,
          error: `snapshotDir inside repoRoot must be gitignored: ${relSnap}`,
        };
      }
    }
  }
  const statusRes = execGitPorcelainZ(repoRoot);
  if (statusRes.exitCode !== 0) {
    return { ok: false, error: `git status failed: ${statusRes.stderr.trim()}` };
  }
  const expectedSet = new Set((opts.expectedDirtyFiles ?? []).map((p) => comparableRelPath(p)));
  const porcelain = parsePorcelainZPaths(statusRes.stdout);
  const currentDirty = [...porcelain.tracked, ...porcelain.untracked];
  const unexpectedDirty = currentDirty.filter((f) => !expectedSet.has(comparableRelPath(f)));
  if (unexpectedDirty.length > 0) {
    return {
      ok: false,
      error: `Working tree is not clean (${unexpectedDirty.join(', ')}); commit or stash changes before write-role dispatch`,
    };
  }
  const headRes = execGit(['rev-parse', 'HEAD'], { cwd: repoRoot, timeout: 10_000 });
  if (headRes.exitCode !== 0) {
    return { ok: false, error: `git rev-parse HEAD failed: ${headRes.stderr.trim()}` };
  }
  const protectedPaths = [...new Set([
    ...PROTECTED_PLANNING_FILES,
    ...(opts.extraProtectedPaths ?? []),
  ])];
  let snapshots: ProtectedSnapshotEntry[];
  let baselineSnapshots: ProtectedSnapshotEntry[];
  try {
    snapshots = captureProtectedSnapshots(repoRoot, protectedPaths);
    baselineSnapshots = captureProtectedSnapshots(repoRoot, currentDirty);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (opts.snapshotDir) {
    fs.mkdirSync(opts.snapshotDir, { recursive: true });
    const manifest: Array<{ relPath: string; existed: boolean; hash: string | null; key: string }> = [];
    for (const entry of [...snapshots, ...baselineSnapshots]) {
      const key = crypto.createHash('sha256').update(entry.relPath).digest('hex').slice(0, 16);
      if (entry.existed && entry.content !== null) {
        fs.writeFileSync(path.join(opts.snapshotDir, `${key}.bak`), entry.content);
      }
      manifest.push({ relPath: entry.relPath, existed: entry.existed, hash: entry.hash, key });
    }
    const manifestPath = path.join(opts.snapshotDir, 'manifest.json');
    const tmpManifest = `${manifestPath}.tmp.${process.pid}`;
    fs.writeFileSync(
      tmpManifest,
      `${JSON.stringify({ gitBefore: headRes.stdout.trim(), entries: manifest }, null, 2)}\n`,
      'utf8',
    );
    retryRenameSync(tmpManifest, manifestPath);
  }
  return {
    ok: true,
    guard: {
      repoRoot,
      gitBefore: headRes.stdout.trim(),
      snapshots,
      baselineSnapshots,
      maxFixerFiles: opts.maxFixerFiles ?? DEFAULT_MAX_FIXER_FILES,
      ...(opts.allowedPaths ? { allowedPaths: opts.allowedPaths.map((p) => normalizeRepoRelPath(p)) } : {}),
      baselineDirtyFiles: currentDirty,
      ...(opts.snapshotDir ? { snapshotDir: opts.snapshotDir } : {}),
    },
  };
}

/**
 * Post-round audit for write-role dispatches:
 * - Restores any modified protected `.planning/` files via snapshot
 * - Checks tracked + untracked changed files against `maxFixerFiles`
 * - On any violation, resets tracked files to `git_before` and removes worker untracked files
 */
export function auditWriteRoleRound(guard: WriteRoleGuard): WriteRoleAuditResult {
  const probeErrors: string[] = [];
  const violations: string[] = [];
  const snapAudit = auditAndRestoreProtectedSnapshots(guard.repoRoot, guard.snapshots);
  if (snapAudit.violated) {
    violations.push(`Protected planning files modified: ${snapAudit.modifiedPaths.join(', ')}`);
  }

  const headNowRes = execGit(['rev-parse', 'HEAD'], { cwd: guard.repoRoot, timeout: 10_000 });
  if (headNowRes.exitCode !== 0) {
    probeErrors.push(`git rev-parse HEAD failed: ${headNowRes.stderr.trim()}`);
  } else if (headNowRes.stdout.trim() !== guard.gitBefore) {
    violations.push(`HEAD changed during round: expected ${guard.gitBefore}, got ${headNowRes.stdout.trim()}`);
  }

  const diffRes = spawnSync('git', ['diff', '--name-only', '-z', guard.gitBefore], {
    cwd: guard.repoRoot,
    env: readOnlyGitEnv(),
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const diffExitCode = diffRes.status ?? (diffRes.error ? 1 : 0);
  if (diffExitCode !== 0) {
    probeErrors.push(`git diff failed: ${(diffRes.stderr ?? '').trim()}`);
  }
  const committedOrStaged =
    diffExitCode === 0
      ? (diffRes.stdout ?? '')
          .split('\0')
          .filter(Boolean)
          .map((s) => normalizeRepoRelPath(s))
      : [];

  const statusRes = execGitPorcelainZ(guard.repoRoot);
  if (statusRes.exitCode !== 0) {
    probeErrors.push(`git status failed: ${statusRes.stderr.trim()}`);
  }
  const porcelain =
    statusRes.exitCode === 0
      ? parsePorcelainZPaths(statusRes.stdout)
      : { tracked: [], untracked: [] };
  const baselineSet = new Set(guard.baselineDirtyFiles.map((p) => comparableRelPath(p)));
  const baselineModifiedInRound = new Set<string>();
  const baselineDeletedInRound: string[] = [];
  for (const bSnap of guard.baselineSnapshots) {
    const absPath = tryWithinRoot(bSnap.relPath, guard.repoRoot, PathAcceptance.RelativeOnly);
    if (absPath === null) continue;
    let nowHash: string | null = null;
    let existsNow = false;
    try {
      const buf = fs.readFileSync(absPath);
      existsNow = true;
      nowHash = crypto.createHash('sha256').update(buf).digest('hex');
    } catch {
      existsNow = false;
    }
    if (bSnap.existed && !existsNow) {
      baselineDeletedInRound.push(bSnap.relPath);
      violations.push(`Baseline dirty file deleted: ${bSnap.relPath}`);
    }
    if (bSnap.existed !== existsNow || bSnap.hash !== nowHash) {
      baselineModifiedInRound.add(comparableRelPath(bSnap.relPath));
    }
  }
  const touchedSet = new Set<string>([
    ...committedOrStaged,
    ...porcelain.tracked,
    ...porcelain.untracked,
    ...baselineDeletedInRound,
  ]);
  const touchedFiles = [...touchedSet];
  const roundNewOrChanged = touchedFiles.filter(
    (f) => !baselineSet.has(comparableRelPath(f)) || baselineModifiedInRound.has(comparableRelPath(f)),
  );

  if (roundNewOrChanged.length > guard.maxFixerFiles) {
    violations.push(
      `Diff file cap exceeded (${roundNewOrChanged.length} > max_fixer_files ${guard.maxFixerFiles})`,
    );
  }

  if (guard.allowedPaths) {
    const allowedSet = new Set(guard.allowedPaths.map((p) => comparableRelPath(p)));
    const unauthorized = roundNewOrChanged.filter((f) => !allowedSet.has(comparableRelPath(f)));
    if (unauthorized.length > 0) {
      violations.push(`Unauthorized files modified outside allowedPaths: ${unauthorized.join(', ')}`);
    }
  }

  if (probeErrors.length > 0) {
    return {
      ok: false,
      reverted: false,
      violations: [...probeErrors, ...violations],
      touchedFiles,
      untrackedFiles: porcelain.untracked,
    };
  }

  let reverted = false;
  if (violations.length > 0) {
    reverted = scopedRevertFiles(guard, roundNewOrChanged, porcelain.untracked, violations);
  }

  return {
    ok: violations.length === 0,
    reverted,
    violations,
    touchedFiles,
    untrackedFiles: porcelain.untracked,
  };
}

function scopedRevertFiles(
  guard: WriteRoleGuard,
  targetFiles: readonly string[],
  untrackedFiles: readonly string[],
  violationsOut?: string[],
): boolean {
  const untrackedSet = new Set(untrackedFiles.map((u) => comparableRelPath(u)));
  const baselineSnapshotMap = new Map(
    guard.baselineSnapshots.map((s) => [comparableRelPath(s.relPath), s]),
  );
  let allOk = true;
  for (const rel of targetFiles) {
    const norm = normalizeRepoRelPath(rel);
    const safePath = tryWithinRoot(norm, guard.repoRoot, PathAcceptance.RelativeOnly);
    if (safePath === null) {
      allOk = false;
      continue;
    }
    const baselineSnap = baselineSnapshotMap.get(comparableRelPath(norm));
    if (baselineSnap && baselineSnap.existed && baselineSnap.content !== null) {
      // Untracked or baseline-dirty file: restored via baselineSnapshots below rather than git checkout.
      continue;
    }
    if (untrackedSet.has(comparableRelPath(norm))) {
      try {
        if (fs.existsSync(safePath)) fs.unlinkSync(safePath);
        const resolvedRoot = fs.existsSync(guard.repoRoot)
          ? fs.realpathSync(guard.repoRoot)
          : path.resolve(guard.repoRoot);
        let dir = path.dirname(safePath);
        while (dir.length > resolvedRoot.length && dir.startsWith(`${resolvedRoot}${path.sep}`)) { // allow-handrolled-containment: ancestor-walk loop condition stopping at resolvedRoot
          const entries = fs.readdirSync(dir);
          if (entries.length > 0) break;
          fs.rmdirSync(dir);
          dir = path.dirname(dir);
        }
      } catch {
        allOk = false;
      }
      continue;
    }
    const coRes = execGit(['checkout', guard.gitBefore, '--', norm], {
      cwd: guard.repoRoot,
      timeout: 10_000,
    });
    if (coRes.exitCode !== 0) {
      allOk = false;
    }
  }
  try {
    auditAndRestoreProtectedSnapshots(guard.repoRoot, guard.snapshots);
    auditAndRestoreProtectedSnapshots(guard.repoRoot, guard.baselineSnapshots);
  } catch (restoreErr) {
    allOk = false;
    if (violationsOut) {
      violationsOut.push(
        `Snapshot restore failed: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}`,
      );
    }
  }
  if (!allOk && violationsOut) {
    violationsOut.push('Scoped revert failed for one or more modified files');
  }
  return allOk;
}

/** Force-revert working tree changes touched in this guard round and restore protected + baseline snapshots. */
export function revertWriteRoleGuard(guard: WriteRoleGuard): boolean {
  const diffRes = spawnSync('git', ['diff', '--name-only', '-z', guard.gitBefore], {
    cwd: guard.repoRoot,
    env: readOnlyGitEnv(),
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const statusRes = execGitPorcelainZ(guard.repoRoot);
  if ((diffRes.status ?? 1) !== 0 || statusRes.exitCode !== 0) {
    return false;
  }
  const committedOrStaged = (diffRes.stdout ?? '').split('\0').filter(Boolean).map((s) => normalizeRepoRelPath(s));
  const porcelain = parsePorcelainZPaths(statusRes.stdout);
  const touched = [...new Set([...committedOrStaged, ...porcelain.tracked, ...porcelain.untracked])];
  const baselineSet = new Set(guard.baselineDirtyFiles.map((p) => comparableRelPath(p)));
  const targets = touched.filter((f) => !baselineSet.has(comparableRelPath(f)));
  return scopedRevertFiles(guard, targets, porcelain.untracked);
}

const EXPORT_SIGNATURE_RE =
  /^[+-]?\s*(?:export\s*(?:=|default\b|\*|\{|(?:declare|abstract|async)\s+|(?:function|class|interface|type|const|let|var|enum)\b)|(?:module\.)?exports(?:\.[A-Za-z_$][\w$]*)?\s*=)/;

/**
 * Detect unrequested `export` signature changes in source files outside `allowedApiFiles`
 * (where `allowedApiFiles` is derived solely from open `critical` findings targeting those files).
 */
export function detectPublicApiChanges(
  repoRoot: string,
  gitBefore: string,
  diffFiles: readonly string[],
  allowedApiFiles: readonly string[],
): { readonly violated: boolean; readonly unauthorizedApiFiles: readonly string[] } {
  const allowedSet = new Set(allowedApiFiles.map((p) => comparableRelPath(p)));
  const unauthorizedApiFiles: string[] = [];
  const statusRes = execGitPorcelainZ(repoRoot);
  if (statusRes.exitCode !== 0) {
    return {
      violated: true,
      unauthorizedApiFiles: ['git-status-failed'],
    };
  }
  const untrackedSet = new Set(
    parsePorcelainZPaths(statusRes.stdout).untracked.map((u) => comparableRelPath(u)),
  );

  for (const rel of diffFiles) {
    const norm = normalizeRepoRelPath(rel);
    if (!/\.(?:cts|mts|ts|js|cjs|mjs|tsx|jsx)$/.test(norm)) continue;
    if (allowedSet.has(comparableRelPath(norm))) continue;
    if (untrackedSet.has(comparableRelPath(norm))) {
      const safePath = tryWithinRoot(norm, repoRoot, PathAcceptance.RelativeOnly);
      if (safePath === null) {
        unauthorizedApiFiles.push(norm);
        continue;
      }
      try {
        const lines = fs.readFileSync(safePath, 'utf8').split(/\r?\n/);
        if (lines.some((line) => EXPORT_SIGNATURE_RE.test(line))) {
          unauthorizedApiFiles.push(norm);
        }
      } catch {
        unauthorizedApiFiles.push(norm);
      }
      continue;
    }
    const diff = spawnSync('git', ['diff', '-U0', gitBefore, '--', norm], {
      cwd: repoRoot,
      env: readOnlyGitEnv(),
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if ((diff.status ?? 1) !== 0) {
      unauthorizedApiFiles.push(norm);
      continue;
    }
    const lines = (diff.stdout ?? '').split(/\r?\n/);
    const hasExportChange = lines.some(
      (line) => (line.startsWith('+') || line.startsWith('-')) && EXPORT_SIGNATURE_RE.test(line),
    );
    if (hasExportChange) {
      unauthorizedApiFiles.push(norm);
    }
  }
  return {
    violated: unauthorizedApiFiles.length > 0,
    unauthorizedApiFiles,
  };
}

/** Restore protected/baseline files from a persisted `snapshotDir` after a crash (pre-validated before any write). */
export function restoreFromSnapshotDir(
  repoRoot: string,
  snapshotDir: string,
  opts: { readonly excludeRelPaths?: readonly string[] } = {},
): { readonly ok: boolean; readonly restored: readonly string[] } {
  const excludedSet = new Set((opts.excludeRelPaths ?? []).map((p) => comparableRelPath(p)));
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      entries?: Array<{ relPath: string; existed: boolean; hash: string | null; key: string }>;
    };
    if (!Array.isArray(parsed.entries)) return { ok: false, restored: [] };

    // Pass 1: validate EVERY entry before mutating any file on disk (no partial restore).
    const planned: Array<{ relPath: string; existed: boolean; targetPath: string; buf: Buffer | null }> = [];
    for (const entry of parsed.entries) {
      if (typeof entry.relPath !== 'string' || typeof entry.key !== 'string' || !/^[0-9a-f]{16}$/.test(entry.key)) {
        return { ok: false, restored: [] };
      }
      const expectedKey = crypto.createHash('sha256').update(entry.relPath).digest('hex').slice(0, 16);
      if (entry.key !== expectedKey) {
        return { ok: false, restored: [] };
      }
      const targetPath = tryWithinRoot(entry.relPath, repoRoot, PathAcceptance.RelativeOnly);
      if (targetPath === null) {
        return { ok: false, restored: [] };
      }
      if (entry.existed) {
        if (typeof entry.hash !== 'string' || !/^[0-9a-f]{64}$/.test(entry.hash)) {
          return { ok: false, restored: [] };
        }
        const bakPath = path.join(snapshotDir, `${entry.key}.bak`);
        if (!fs.existsSync(bakPath)) {
          return { ok: false, restored: [] };
        }
        const buf = fs.readFileSync(bakPath);
        const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
        if (actualHash !== entry.hash) {
          return { ok: false, restored: [] };
        }
        planned.push({ relPath: entry.relPath, existed: true, targetPath, buf });
      } else {
        planned.push({ relPath: entry.relPath, existed: false, targetPath, buf: null });
      }
    }

    // Pass 2: capture rollback state and apply all validated restores atomically.
    const rollback: Array<{ targetPath: string; existed: boolean; prevBuf: Buffer | null }> = [];
    const restored: string[] = [];
    try {
      for (const item of planned) {
        if (excludedSet.has(comparableRelPath(item.relPath))) continue;
        const hadPrev = fs.existsSync(item.targetPath);
        const prevBuf = hadPrev ? fs.readFileSync(item.targetPath) : null;
        if (item.existed && item.buf !== null) {
          rollback.push({ targetPath: item.targetPath, existed: hadPrev, prevBuf });
          fs.mkdirSync(path.dirname(item.targetPath), { recursive: true });
          restoreProtectedFile(item.targetPath, item.buf);
          restored.push(item.relPath);
        } else if (!item.existed && hadPrev) {
          rollback.push({ targetPath: item.targetPath, existed: true, prevBuf });
          fs.unlinkSync(item.targetPath);
          restored.push(item.relPath);
        }
      }
    } catch (restoreErr) {
      const rollbackErrors: string[] = [];
      for (let i = rollback.length - 1; i >= 0; i -= 1) {
        const rb = rollback[i];
        try {
          if (rb.existed && rb.prevBuf !== null) {
            fs.mkdirSync(path.dirname(rb.targetPath), { recursive: true });
            restoreProtectedFile(rb.targetPath, rb.prevBuf);
          } else if (!rb.existed && fs.existsSync(rb.targetPath)) {
            fs.unlinkSync(rb.targetPath);
          }
        } catch (rbErr) {
          rollbackErrors.push(
            `${rb.targetPath}: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`,
          );
        }
      }
      if (rollbackErrors.length > 0) {
        const baseMsg = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
        throw new Error(
          `restoreFromSnapshotDir failed (${baseMsg}) and rollback failed (${rollbackErrors.join('; ')})`,
        );
      }
      return { ok: false, restored: [] };
    }
    return { ok: true, restored };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('restoreFromSnapshotDir failed')) {
      throw err;
    }
    return { ok: false, restored: [] };
  }
}
