"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROTECTED_PLANNING_FILES = exports.DEFAULT_MAX_FIXER_FILES = exports.DEFAULT_VERIFY_TIMEOUT_MS = void 0;
exports.runVerifyCommands = runVerifyCommands;
exports.runVerifyCommandsAsync = runVerifyCommandsAsync;
exports.captureProtectedSnapshots = captureProtectedSnapshots;
exports.auditAndRestoreProtectedSnapshots = auditAndRestoreProtectedSnapshots;
exports.prepareWriteRoleGuard = prepareWriteRoleGuard;
exports.auditWriteRoleRound = auditWriteRoleRound;
exports.revertWriteRoleGuard = revertWriteRoleGuard;
exports.detectPublicApiChanges = detectPublicApiChanges;
exports.restoreFromSnapshotDir = restoreFromSnapshotDir;
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const read_only_git_env_cjs_1 = require("../read-only-git-env.cjs");
const security_cjs_1 = require("../security.cjs");
const shell_command_projection_cjs_1 = require("../shell-command-projection.cjs");
exports.DEFAULT_VERIFY_TIMEOUT_MS = 120_000;
exports.DEFAULT_MAX_FIXER_FILES = 5;
const MAX_OUTPUT_CHARS = 2000;
exports.PROTECTED_PLANNING_FILES = [
    '.planning/PROJECT.md',
    '.planning/ROADMAP.md',
    '.planning/STATE.md',
    '.planning/REQUIREMENTS.md',
    '.planning/config.json',
];
function truncateText(text, maxChars = MAX_OUTPUT_CHARS) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (s.length <= maxChars)
        return s;
    const half = Math.floor(maxChars / 2);
    return `${s.slice(0, half)}\n...[truncated]...\n${s.slice(s.length - half)}`;
}
function shortHash(input) {
    return node_crypto_1.default.createHash('sha256').update(input).digest('hex').slice(0, 8);
}
/**
 * Execute user-configured deterministic verify commands (`build`/`typecheck`/`lint`/`test`)
 * with bounded timeout and output truncation. Failures become in-scope `critical` findings.
 */
function runVerifyCommands(repoRoot, commands, opts = {}) {
    const results = [];
    const findings = [];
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
        const res = (0, node_child_process_1.spawnSync)(trimmed, [], {
            shell: true,
            cwd: repoRoot,
            timeout: opts.timeoutMs ?? 120_000,
            encoding: 'utf8',
            maxBuffer: 4 * 1024 * 1024,
        });
        const timedOut = (0, shell_command_projection_cjs_1.isSpawnTimeout)(res);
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
function runSingleVerifyCommandAsync(repoRoot, command, timeoutMs) {
    return new Promise((resolve) => {
        const child = (0, node_child_process_1.spawn)(command, [], {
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
        const finish = (status, errorMessage) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            resolve({ status, timedOut, stdout, stderr, errorMessage });
        };
        child.stdout?.on('data', (chunk) => {
            if (stdout.length < cap)
                stdout += chunk.toString('utf8');
        });
        child.stderr?.on('data', (chunk) => {
            if (stderr.length < cap)
                stderr += chunk.toString('utf8');
        });
        child.on('error', (err) => finish(null, err.message));
        child.on('close', (code) => finish(timedOut ? null : code, timedOut ? 'verify command timed out' : ''));
        const timer = setTimeout(() => {
            timedOut = true;
            if (process.platform === 'win32' && typeof child.pid === 'number' && child.pid > 0) {
                (0, node_child_process_1.spawnSync)('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
                    encoding: 'utf8',
                    timeout: 5_000,
                });
            }
            try {
                child.kill('SIGKILL');
            }
            catch {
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
async function runVerifyCommandsAsync(repoRoot, commands, opts = {}) {
    const results = [];
    const findings = [];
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
        const res = await runSingleVerifyCommandAsync(repoRoot, trimmed, opts.timeoutMs ?? exports.DEFAULT_VERIFY_TIMEOUT_MS);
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
function normalizeRepoRelPath(p) {
    const posix = node_path_1.default.posix.normalize(p.replace(/\\/g, '/').trim());
    return posix.startsWith('./') ? posix.slice(2) : posix;
}
function comparableRelPath(p) {
    const norm = normalizeRepoRelPath(p);
    return (0, shell_command_projection_cjs_1.toComparablePathKey)(norm);
}
/** Capture file-level sha256 + byte snapshots for repo-relative files (confined to `repoRoot`). */
function captureProtectedSnapshots(repoRoot, relPaths = exports.PROTECTED_PLANNING_FILES) {
    const entries = [];
    for (const relPath of relPaths) {
        const absPath = (0, security_cjs_1.tryWithinRoot)(relPath, repoRoot, security_cjs_1.PathAcceptance.RelativeOnly);
        if (absPath === null) {
            throw new Error(`Protected path escapes repoRoot or is invalid: ${relPath}`);
        }
        try {
            const buf = node_fs_1.default.readFileSync(absPath);
            const hash = node_crypto_1.default.createHash('sha256').update(buf).digest('hex');
            entries.push({ relPath: normalizeRepoRelPath(relPath), existed: true, hash, content: buf });
        }
        catch {
            entries.push({ relPath: normalizeRepoRelPath(relPath), existed: false, hash: null, content: null });
        }
    }
    return entries;
}
/** Detect and restore any unauthorized edits to snapshotted files. */
function auditAndRestoreProtectedSnapshots(repoRoot, snapshots) {
    const modifiedPaths = [];
    for (const snap of snapshots) {
        const absPath = (0, security_cjs_1.tryWithinRoot)(snap.relPath, repoRoot, security_cjs_1.PathAcceptance.RelativeOnly);
        if (absPath === null) {
            modifiedPaths.push(snap.relPath);
            continue;
        }
        let currentHash = null;
        let existsNow = false;
        try {
            const buf = node_fs_1.default.readFileSync(absPath);
            existsNow = true;
            currentHash = node_crypto_1.default.createHash('sha256').update(buf).digest('hex');
        }
        catch {
            existsNow = false;
        }
        const changed = snap.existed !== existsNow || snap.hash !== currentHash;
        if (changed) {
            modifiedPaths.push(snap.relPath);
            if (snap.existed && snap.content !== null) {
                node_fs_1.default.mkdirSync(node_path_1.default.dirname(absPath), { recursive: true });
                node_fs_1.default.writeFileSync(absPath, snap.content);
            }
            else if (!snap.existed && existsNow) {
                node_fs_1.default.unlinkSync(absPath);
            }
        }
    }
    return { violated: modifiedPaths.length > 0, modifiedPaths };
}
function execGitPorcelainZ(repoRoot) {
    const timeoutMs = 10_000;
    const res = (0, node_child_process_1.spawnSync)('git', ['status', '--porcelain', '-z', '-uall'], {
        cwd: repoRoot,
        env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(),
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
function parsePorcelainZPaths(stdout) {
    const tracked = [];
    const untracked = [];
    const tokens = stdout.split('\0');
    for (let i = 0; i < tokens.length; i += 1) {
        const entry = tokens[i];
        if (!entry || entry.length < 4)
            continue;
        const code = entry.slice(0, 2);
        const filePath = normalizeRepoRelPath(entry.slice(3));
        if (code === '??') {
            untracked.push(filePath);
        }
        else {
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
function prepareWriteRoleGuard(repoRoot, opts = {}) {
    if (opts.allowedPaths === undefined && opts.allowAnyPath !== true) {
        return {
            ok: false,
            error: 'allowedPaths is required for write-role dispatch (pass allowAnyPath: true to bypass)',
        };
    }
    if (opts.snapshotDir) {
        const resolvedRepo = node_path_1.default.resolve(repoRoot);
        const resolvedSnap = node_path_1.default.resolve(opts.snapshotDir);
        const relSnap = node_path_1.default.relative(resolvedRepo, resolvedSnap).replace(/\\/g, '/');
        const insideRepo = relSnap === '' || (relSnap !== '..' && !relSnap.startsWith('../') && !node_path_1.default.isAbsolute(relSnap));
        if (insideRepo) {
            const ignoreCheck = (0, shell_command_projection_cjs_1.execGit)(['check-ignore', '-q', relSnap], { cwd: repoRoot, timeout: 5_000 });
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
    const headRes = (0, shell_command_projection_cjs_1.execGit)(['rev-parse', 'HEAD'], { cwd: repoRoot, timeout: 10_000 });
    if (headRes.exitCode !== 0) {
        return { ok: false, error: `git rev-parse HEAD failed: ${headRes.stderr.trim()}` };
    }
    const protectedPaths = [...new Set([
            ...exports.PROTECTED_PLANNING_FILES,
            ...(opts.extraProtectedPaths ?? []),
        ])];
    let snapshots;
    let baselineSnapshots;
    try {
        snapshots = captureProtectedSnapshots(repoRoot, protectedPaths);
        baselineSnapshots = captureProtectedSnapshots(repoRoot, currentDirty);
    }
    catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (opts.snapshotDir) {
        node_fs_1.default.mkdirSync(opts.snapshotDir, { recursive: true });
        const manifest = [];
        for (const entry of [...snapshots, ...baselineSnapshots]) {
            const key = node_crypto_1.default.createHash('sha256').update(entry.relPath).digest('hex').slice(0, 16);
            if (entry.existed && entry.content !== null) {
                node_fs_1.default.writeFileSync(node_path_1.default.join(opts.snapshotDir, `${key}.bak`), entry.content);
            }
            manifest.push({ relPath: entry.relPath, existed: entry.existed, hash: entry.hash, key });
        }
        const manifestPath = node_path_1.default.join(opts.snapshotDir, 'manifest.json');
        const tmpManifest = `${manifestPath}.tmp.${process.pid}`;
        node_fs_1.default.writeFileSync(tmpManifest, `${JSON.stringify({ gitBefore: headRes.stdout.trim(), entries: manifest }, null, 2)}\n`, 'utf8');
        (0, shell_command_projection_cjs_1.retryRenameSync)(tmpManifest, manifestPath);
    }
    return {
        ok: true,
        guard: {
            repoRoot,
            gitBefore: headRes.stdout.trim(),
            snapshots,
            baselineSnapshots,
            maxFixerFiles: opts.maxFixerFiles ?? exports.DEFAULT_MAX_FIXER_FILES,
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
function auditWriteRoleRound(guard) {
    const probeErrors = [];
    const violations = [];
    const snapAudit = auditAndRestoreProtectedSnapshots(guard.repoRoot, guard.snapshots);
    if (snapAudit.violated) {
        violations.push(`Protected planning files modified: ${snapAudit.modifiedPaths.join(', ')}`);
    }
    const headNowRes = (0, shell_command_projection_cjs_1.execGit)(['rev-parse', 'HEAD'], { cwd: guard.repoRoot, timeout: 10_000 });
    if (headNowRes.exitCode !== 0) {
        probeErrors.push(`git rev-parse HEAD failed: ${headNowRes.stderr.trim()}`);
    }
    else if (headNowRes.stdout.trim() !== guard.gitBefore) {
        violations.push(`HEAD changed during round: expected ${guard.gitBefore}, got ${headNowRes.stdout.trim()}`);
    }
    const diffRes = (0, node_child_process_1.spawnSync)('git', ['diff', '--name-only', '-z', guard.gitBefore], {
        cwd: guard.repoRoot,
        env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(),
        encoding: 'utf8',
        timeout: 10_000,
        maxBuffer: 4 * 1024 * 1024,
    });
    const diffExitCode = diffRes.status ?? (diffRes.error ? 1 : 0);
    if (diffExitCode !== 0) {
        probeErrors.push(`git diff failed: ${(diffRes.stderr ?? '').trim()}`);
    }
    const committedOrStaged = diffExitCode === 0
        ? (diffRes.stdout ?? '')
            .split('\0')
            .filter(Boolean)
            .map((s) => normalizeRepoRelPath(s))
        : [];
    const statusRes = execGitPorcelainZ(guard.repoRoot);
    if (statusRes.exitCode !== 0) {
        probeErrors.push(`git status failed: ${statusRes.stderr.trim()}`);
    }
    const porcelain = statusRes.exitCode === 0
        ? parsePorcelainZPaths(statusRes.stdout)
        : { tracked: [], untracked: [] };
    const baselineSet = new Set(guard.baselineDirtyFiles.map((p) => comparableRelPath(p)));
    const baselineModifiedInRound = new Set();
    const baselineDeletedInRound = [];
    for (const bSnap of guard.baselineSnapshots) {
        const absPath = (0, security_cjs_1.tryWithinRoot)(bSnap.relPath, guard.repoRoot, security_cjs_1.PathAcceptance.RelativeOnly);
        if (absPath === null)
            continue;
        let nowHash = null;
        let existsNow = false;
        try {
            const buf = node_fs_1.default.readFileSync(absPath);
            existsNow = true;
            nowHash = node_crypto_1.default.createHash('sha256').update(buf).digest('hex');
        }
        catch {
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
    const touchedSet = new Set([
        ...committedOrStaged,
        ...porcelain.tracked,
        ...porcelain.untracked,
        ...baselineDeletedInRound,
    ]);
    const touchedFiles = [...touchedSet];
    const roundNewOrChanged = touchedFiles.filter((f) => !baselineSet.has(comparableRelPath(f)) || baselineModifiedInRound.has(comparableRelPath(f)));
    if (roundNewOrChanged.length > guard.maxFixerFiles) {
        violations.push(`Diff file cap exceeded (${roundNewOrChanged.length} > max_fixer_files ${guard.maxFixerFiles})`);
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
function scopedRevertFiles(guard, targetFiles, untrackedFiles, violationsOut) {
    const untrackedSet = new Set(untrackedFiles.map((u) => comparableRelPath(u)));
    const baselineSnapshotMap = new Map(guard.baselineSnapshots.map((s) => [comparableRelPath(s.relPath), s]));
    let allOk = true;
    for (const rel of targetFiles) {
        const norm = normalizeRepoRelPath(rel);
        const safePath = (0, security_cjs_1.tryWithinRoot)(norm, guard.repoRoot, security_cjs_1.PathAcceptance.RelativeOnly);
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
                if (node_fs_1.default.existsSync(safePath))
                    node_fs_1.default.unlinkSync(safePath);
                const resolvedRoot = node_fs_1.default.existsSync(guard.repoRoot)
                    ? node_fs_1.default.realpathSync(guard.repoRoot)
                    : node_path_1.default.resolve(guard.repoRoot);
                let dir = node_path_1.default.dirname(safePath);
                while (dir.length > resolvedRoot.length && dir.startsWith(`${resolvedRoot}${node_path_1.default.sep}`)) { // allow-handrolled-containment: ancestor-walk loop condition stopping at resolvedRoot
                    const entries = node_fs_1.default.readdirSync(dir);
                    if (entries.length > 0)
                        break;
                    node_fs_1.default.rmdirSync(dir);
                    dir = node_path_1.default.dirname(dir);
                }
            }
            catch {
                allOk = false;
            }
            continue;
        }
        const coRes = (0, shell_command_projection_cjs_1.execGit)(['checkout', guard.gitBefore, '--', norm], {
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
    }
    catch (restoreErr) {
        allOk = false;
        if (violationsOut) {
            violationsOut.push(`Snapshot restore failed: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}`);
        }
    }
    if (!allOk && violationsOut) {
        violationsOut.push('Scoped revert failed for one or more modified files');
    }
    return allOk;
}
/** Force-revert working tree changes touched in this guard round and restore protected + baseline snapshots. */
function revertWriteRoleGuard(guard) {
    const diffRes = (0, node_child_process_1.spawnSync)('git', ['diff', '--name-only', '-z', guard.gitBefore], {
        cwd: guard.repoRoot,
        env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(),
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
const EXPORT_SIGNATURE_RE = /^[+-]?\s*(?:export\s*(?:=|default\b|\*|\{|(?:declare|abstract|async)\s+|(?:function|class|interface|type|const|let|var|enum)\b)|(?:module\.)?exports(?:\.[A-Za-z_$][\w$]*)?\s*=)/;
/**
 * Detect unrequested `export` signature changes in source files outside `allowedApiFiles`
 * (where `allowedApiFiles` is derived solely from open `critical` findings targeting those files).
 */
function detectPublicApiChanges(repoRoot, gitBefore, diffFiles, allowedApiFiles) {
    const allowedSet = new Set(allowedApiFiles.map((p) => comparableRelPath(p)));
    const unauthorizedApiFiles = [];
    const statusRes = execGitPorcelainZ(repoRoot);
    if (statusRes.exitCode !== 0) {
        return {
            violated: true,
            unauthorizedApiFiles: ['git-status-failed'],
        };
    }
    const untrackedSet = new Set(parsePorcelainZPaths(statusRes.stdout).untracked.map((u) => comparableRelPath(u)));
    for (const rel of diffFiles) {
        const norm = normalizeRepoRelPath(rel);
        if (!/\.(?:cts|mts|ts|js|cjs|mjs|tsx|jsx)$/.test(norm))
            continue;
        if (allowedSet.has(comparableRelPath(norm)))
            continue;
        if (untrackedSet.has(comparableRelPath(norm))) {
            const safePath = (0, security_cjs_1.tryWithinRoot)(norm, repoRoot, security_cjs_1.PathAcceptance.RelativeOnly);
            if (safePath === null) {
                unauthorizedApiFiles.push(norm);
                continue;
            }
            try {
                const lines = node_fs_1.default.readFileSync(safePath, 'utf8').split(/\r?\n/);
                if (lines.some((line) => EXPORT_SIGNATURE_RE.test(line))) {
                    unauthorizedApiFiles.push(norm);
                }
            }
            catch {
                unauthorizedApiFiles.push(norm);
            }
            continue;
        }
        const diff = (0, node_child_process_1.spawnSync)('git', ['diff', '-U0', gitBefore, '--', norm], {
            cwd: repoRoot,
            env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(),
            encoding: 'utf8',
            timeout: 10_000,
            maxBuffer: 4 * 1024 * 1024,
        });
        if ((diff.status ?? 1) !== 0) {
            unauthorizedApiFiles.push(norm);
            continue;
        }
        const lines = (diff.stdout ?? '').split(/\r?\n/);
        const hasExportChange = lines.some((line) => (line.startsWith('+') || line.startsWith('-')) && EXPORT_SIGNATURE_RE.test(line));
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
function restoreFromSnapshotDir(repoRoot, snapshotDir, opts = {}) {
    const excludedSet = new Set((opts.excludeRelPaths ?? []).map((p) => comparableRelPath(p)));
    const manifestPath = node_path_1.default.join(snapshotDir, 'manifest.json');
    try {
        const raw = node_fs_1.default.readFileSync(manifestPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.entries))
            return { ok: false, restored: [] };
        // Pass 1: validate EVERY entry before mutating any file on disk (no partial restore).
        const planned = [];
        for (const entry of parsed.entries) {
            if (typeof entry.relPath !== 'string' || typeof entry.key !== 'string' || !/^[0-9a-f]{16}$/.test(entry.key)) {
                return { ok: false, restored: [] };
            }
            const expectedKey = node_crypto_1.default.createHash('sha256').update(entry.relPath).digest('hex').slice(0, 16);
            if (entry.key !== expectedKey) {
                return { ok: false, restored: [] };
            }
            const targetPath = (0, security_cjs_1.tryWithinRoot)(entry.relPath, repoRoot, security_cjs_1.PathAcceptance.RelativeOnly);
            if (targetPath === null) {
                return { ok: false, restored: [] };
            }
            if (entry.existed) {
                if (typeof entry.hash !== 'string' || !/^[0-9a-f]{64}$/.test(entry.hash)) {
                    return { ok: false, restored: [] };
                }
                const bakPath = node_path_1.default.join(snapshotDir, `${entry.key}.bak`);
                if (!node_fs_1.default.existsSync(bakPath)) {
                    return { ok: false, restored: [] };
                }
                const buf = node_fs_1.default.readFileSync(bakPath);
                const actualHash = node_crypto_1.default.createHash('sha256').update(buf).digest('hex');
                if (actualHash !== entry.hash) {
                    return { ok: false, restored: [] };
                }
                planned.push({ relPath: entry.relPath, existed: true, targetPath, buf });
            }
            else {
                planned.push({ relPath: entry.relPath, existed: false, targetPath, buf: null });
            }
        }
        // Pass 2: capture rollback state and apply all validated restores atomically.
        const rollback = [];
        const restored = [];
        try {
            for (const item of planned) {
                if (excludedSet.has(comparableRelPath(item.relPath)))
                    continue;
                const hadPrev = node_fs_1.default.existsSync(item.targetPath);
                const prevBuf = hadPrev ? node_fs_1.default.readFileSync(item.targetPath) : null;
                if (item.existed && item.buf !== null) {
                    rollback.push({ targetPath: item.targetPath, existed: hadPrev, prevBuf });
                    node_fs_1.default.mkdirSync(node_path_1.default.dirname(item.targetPath), { recursive: true });
                    node_fs_1.default.writeFileSync(item.targetPath, item.buf);
                    restored.push(item.relPath);
                }
                else if (!item.existed && hadPrev) {
                    rollback.push({ targetPath: item.targetPath, existed: true, prevBuf });
                    node_fs_1.default.unlinkSync(item.targetPath);
                    restored.push(item.relPath);
                }
            }
        }
        catch (restoreErr) {
            const rollbackErrors = [];
            for (let i = rollback.length - 1; i >= 0; i -= 1) {
                const rb = rollback[i];
                try {
                    if (rb.existed && rb.prevBuf !== null) {
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(rb.targetPath), { recursive: true });
                        node_fs_1.default.writeFileSync(rb.targetPath, rb.prevBuf);
                    }
                    else if (!rb.existed && node_fs_1.default.existsSync(rb.targetPath)) {
                        node_fs_1.default.unlinkSync(rb.targetPath);
                    }
                }
                catch (rbErr) {
                    rollbackErrors.push(`${rb.targetPath}: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
                }
            }
            if (rollbackErrors.length > 0) {
                const baseMsg = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
                throw new Error(`restoreFromSnapshotDir failed (${baseMsg}) and rollback failed (${rollbackErrors.join('; ')})`);
            }
            return { ok: false, restored: [] };
        }
        return { ok: true, restored };
    }
    catch (err) {
        if (err instanceof Error && err.message.startsWith('restoreFromSnapshotDir failed')) {
            throw err;
        }
        return { ok: false, restored: [] };
    }
}
