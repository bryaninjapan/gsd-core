import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NormalizedFinding } from './dispatch-contract.cjs';
import { tryWithinRoot, PathAcceptance } from './security.cjs';
import { execGit, isSpawnTimeout, retryRenameSync } from './shell-command-projection.cjs';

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

/** Capture file-level sha256 + byte snapshots for gitignored `.planning/` files. */
export function captureProtectedSnapshots(
  repoRoot: string,
  relPaths: readonly string[] = PROTECTED_PLANNING_FILES,
): ProtectedSnapshotEntry[] {
  const entries: ProtectedSnapshotEntry[] = [];
  for (const relPath of relPaths) {
    const absPath = path.resolve(repoRoot, relPath);
    try {
      const buf = fs.readFileSync(absPath);
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      entries.push({ relPath, existed: true, hash, content: buf });
    } catch {
      entries.push({ relPath, existed: false, hash: null, content: null });
    }
  }
  return entries;
}

/** Detect and restore any unauthorized edits to snapshotted `.planning/` files. */
export function auditAndRestoreProtectedSnapshots(
  repoRoot: string,
  snapshots: readonly ProtectedSnapshotEntry[],
): { readonly violated: boolean; readonly modifiedPaths: readonly string[] } {
  const modifiedPaths: string[] = [];
  for (const snap of snapshots) {
    const absPath = path.resolve(repoRoot, snap.relPath);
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
        fs.writeFileSync(absPath, snap.content);
      } else if (!snap.existed && existsNow) {
        fs.unlinkSync(absPath);
      }
    }
  }
  return { violated: modifiedPaths.length > 0, modifiedPaths };
}

function parsePorcelainPaths(stdout: string): { tracked: string[]; untracked: string[] } {
  const tracked: string[] = [];
  const untracked: string[] = [];
  const lines = stdout.replace(/\r\n|\r/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(\?\?|[MADRCU?!]+)[ \t]+(.+)$/.exec(trimmed);
    if (!match) continue;
    const code = match[1];
    const filePart = match[2].trim();
    const arrowIdx = filePart.indexOf(' -> ');
    const filePath = (arrowIdx >= 0 ? filePart.slice(arrowIdx + 4) : filePart).replace(/\\/g, '/');
    if (code === '??') untracked.push(filePath);
    else tracked.push(filePath);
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
    const insideRepo = relSnap === '' || (!relSnap.startsWith('..') && !path.isAbsolute(relSnap));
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
  const statusRes = execGit(['status', '--porcelain', '-uall'], { cwd: repoRoot, timeout: 10_000 });
  if (statusRes.exitCode !== 0) {
    return { ok: false, error: `git status failed: ${statusRes.stderr.trim()}` };
  }
  const expectedSet = new Set((opts.expectedDirtyFiles ?? []).map((p) => p.replace(/\\/g, '/')));
  const porcelain = parsePorcelainPaths(statusRes.stdout);
  const currentDirty = [...porcelain.tracked, ...porcelain.untracked];
  const unexpectedDirty = currentDirty.filter((f) => !expectedSet.has(f));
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
  const snapshots = captureProtectedSnapshots(repoRoot, protectedPaths);
  const baselineSnapshots = captureProtectedSnapshots(repoRoot, currentDirty);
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
      ...(opts.allowedPaths ? { allowedPaths: opts.allowedPaths.map((p) => p.replace(/\\/g, '/')) } : {}),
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
  const violations: string[] = [];
  const snapAudit = auditAndRestoreProtectedSnapshots(guard.repoRoot, guard.snapshots);
  if (snapAudit.violated) {
    violations.push(`Protected planning files modified: ${snapAudit.modifiedPaths.join(', ')}`);
  }

  const diffRes = execGit(['diff', '--name-only', guard.gitBefore], {
    cwd: guard.repoRoot,
    timeout: 10_000,
  });
  if (diffRes.exitCode !== 0) {
    violations.push(`git diff failed: ${diffRes.stderr.trim()}`);
  }
  const committedOrStaged =
    diffRes.exitCode === 0
      ? diffRes.stdout
          .replace(/\r\n|\r/g, '\n')
          .split('\n')
          .map((s) => s.trim().replace(/\\/g, '/'))
          .filter(Boolean)
      : [];

  const statusRes = execGit(['status', '--porcelain', '-uall'], {
    cwd: guard.repoRoot,
    timeout: 10_000,
  });
  if (statusRes.exitCode !== 0) {
    violations.push(`git status failed: ${statusRes.stderr.trim()}`);
  }
  const porcelain =
    statusRes.exitCode === 0
      ? parsePorcelainPaths(statusRes.stdout)
      : { tracked: [], untracked: [] };
  const baselineSet = new Set(guard.baselineDirtyFiles);
  const touchedSet = new Set<string>([...committedOrStaged, ...porcelain.tracked, ...porcelain.untracked]);
  const touchedFiles = [...touchedSet];
  const roundNewOrChanged = touchedFiles.filter((f) => !baselineSet.has(f));

  if (roundNewOrChanged.length > guard.maxFixerFiles) {
    violations.push(
      `Diff file cap exceeded (${roundNewOrChanged.length} > max_fixer_files ${guard.maxFixerFiles})`,
    );
  }

  if (guard.allowedPaths) {
    const allowedSet = new Set(guard.allowedPaths);
    const unauthorized = roundNewOrChanged.filter((f) => !allowedSet.has(f));
    if (unauthorized.length > 0) {
      violations.push(`Unauthorized files modified outside allowedPaths: ${unauthorized.join(', ')}`);
    }
  }

  let reverted = false;
  if (violations.length > 0) {
    const resetRes = execGit(['reset', '--hard', guard.gitBefore], {
      cwd: guard.repoRoot,
      timeout: 15_000,
    });
    // `git clean -fd` removes untracked non-ignored files & directories while preserving gitignored `.planning/`.
    const cleanRes = execGit(['clean', '-fd'], {
      cwd: guard.repoRoot,
      timeout: 15_000,
    });
    for (const rel of porcelain.untracked) {
      const safePath = tryWithinRoot(rel, guard.repoRoot, PathAcceptance.RelativeOnly);
      if (safePath !== null && fs.existsSync(safePath)) {
        try {
          fs.unlinkSync(safePath);
        } catch {
          /* ignore if already removed by git clean */
        }
      }
    }
    if (resetRes.exitCode !== 0 || cleanRes.exitCode !== 0) {
      violations.push(
        `Revert failed (reset=${resetRes.exitCode ?? 'err'}, clean=${cleanRes.exitCode ?? 'err'})`,
      );
    } else {
      // Restore Round 1+ approved baseline changes so Round 2+ revert does not wipe prior valid fixes
      auditAndRestoreProtectedSnapshots(guard.repoRoot, guard.baselineSnapshots);
      reverted = true;
    }
  }

  return {
    ok: violations.length === 0,
    reverted,
    violations,
    touchedFiles,
    untrackedFiles: porcelain.untracked,
  };
}

/** Restore protected/baseline files from a persisted `snapshotDir` after a crash. */
export function restoreFromSnapshotDir(
  repoRoot: string,
  snapshotDir: string,
): { readonly ok: boolean; readonly restored: readonly string[] } {
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      entries?: Array<{ relPath: string; existed: boolean; hash: string | null; key: string }>;
    };
    if (!Array.isArray(parsed.entries)) return { ok: false, restored: [] };
    const restored: string[] = [];
    for (const entry of parsed.entries) {
      if (typeof entry.relPath !== 'string' || typeof entry.key !== 'string' || !/^[0-9a-f]{16}$/.test(entry.key)) {
        return { ok: false, restored };
      }
      const targetPath = tryWithinRoot(entry.relPath, repoRoot, PathAcceptance.RelativeOnly);
      if (targetPath === null) {
        return { ok: false, restored };
      }
      if (entry.existed) {
        const bakPath = path.join(snapshotDir, `${entry.key}.bak`);
        if (!fs.existsSync(bakPath)) {
          return { ok: false, restored };
        }
        const buf = fs.readFileSync(bakPath);
        const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
        if (entry.hash !== null && actualHash !== entry.hash) {
          return { ok: false, restored };
        }
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, buf);
        restored.push(entry.relPath);
      } else if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
        restored.push(entry.relPath);
      }
    }
    return { ok: true, restored };
  } catch {
    return { ok: false, restored: [] };
  }
}
