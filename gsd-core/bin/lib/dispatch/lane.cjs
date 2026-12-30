"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS = exports.DEFAULT_IDLE_POLL_MS = exports.DEFAULT_IDLE_TIMEOUT_MS = void 0;
exports.strictReadDispatchLoopConfig = strictReadDispatchLoopConfig;
exports.readDispatchLoopConfig = readDispatchLoopConfig;
exports.probeOpenCodeReadOnly = probeOpenCodeReadOnly;
exports.createAsyncWatchdogSpawn = createAsyncWatchdogSpawn;
exports.assembleRolePrompt = assembleRolePrompt;
exports.resolveDispatchIsolationOrAbort = resolveDispatchIsolationOrAbort;
exports.executeDispatchRole = executeDispatchRole;
exports.acquireControllerLock = acquireControllerLock;
exports.runDispatchLoopController = runDispatchLoopController;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const config_loader_cjs_1 = __importDefault(require("../config-loader.cjs"));
const project_context_cjs_1 = require("../project-context.cjs");
const plan_scan_cjs_1 = __importDefault(require("../plan-scan.cjs"));
const contract_cjs_1 = require("./contract.cjs");
const loop_cjs_1 = require("./loop.cjs");
const verify_cjs_1 = require("./verify.cjs");
const calibration_cjs_1 = require("./calibration.cjs");
const logbook_cjs_1 = require("./logbook.cjs");
const review_lane_descriptor_cjs_1 = require("../review-lane-descriptor.cjs");
const review_lane_invocation_cjs_1 = require("../review-lane-invocation.cjs");
const review_lane_runner_cjs_1 = require("../review-lane-runner.cjs");
const shell_command_projection_cjs_1 = require("../shell-command-projection.cjs");
const read_only_git_env_cjs_1 = require("../read-only-git-env.cjs");
exports.DEFAULT_IDLE_TIMEOUT_MS = 90_000;
exports.DEFAULT_IDLE_POLL_MS = 2_000;
exports.DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS = 300_000;
const PROBE_TIMEOUT_MS = 10_000;
const KILL_TREE_TIMEOUT_MS = 5_000;
const HARD_SETTLE_GRACE_MS = 2_000;
const MAX_CAPTURE_BYTES = 4 * 1024 * 1024;
const ALLOWED_DISPATCH_LOOP_KEYS = new Set([
    'enabled',
    'zero_warning',
    'allow_empty_verify',
    'max_rounds',
    'max_fixer_files',
    'max_total_retries',
    'verify_commands',
    'verify_timeout_ms',
    'idle_timeout_ms',
]);
const ALLOWED_REVIEW_KEYS = new Set([
    'timeouts',
    'models',
    'max_prompt_tokens',
    'max_prompt_tokens_per_reviewer',
    'context_window_tokens',
    'effort',
    'llama_cpp_host',
    'lm_studio_host',
    'ollama_host',
    'lanes',
    'enabled',
]);
function readNumStrict(obj, key, fallback, min, max) {
    const val = obj[key];
    if (val === undefined)
        return { ok: true, value: fallback };
    if (typeof val !== 'number' || !Number.isInteger(val) || val < min || (max !== undefined && val > max)) {
        return {
            ok: false,
            error: `Invalid config workflow.dispatch_loop.${key}: expected integer >= ${min}${max !== undefined ? ` and <= ${max}` : ''}`,
        };
    }
    return { ok: true, value: val };
}
function readBoolStrict(obj, key, fallback) {
    const val = obj[key];
    if (val === undefined)
        return { ok: true, value: fallback };
    if (typeof val !== 'boolean') {
        return { ok: false, error: `Invalid config workflow.dispatch_loop.${key}: expected boolean` };
    }
    return { ok: true, value: val };
}
/** Strict fail-closed config reader for `workflow.dispatch_loop.*`. */
function strictReadDispatchLoopConfig(repoRoot) {
    let raw;
    try {
        raw = config_loader_cjs_1.default.loadConfig((0, project_context_cjs_1.resolveProjectContext)(repoRoot), { persist: false });
    }
    catch (err) {
        return {
            ok: false,
            error: `Failed to load config: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
    const diskConfigPath = node_path_1.default.join(repoRoot, '.planning', 'config.json'); // allow-adhoc-config-merge: inspect raw review.* keys before configLoader strips unknown keys
    if (node_fs_1.default.existsSync(diskConfigPath)) {
        try {
            const rawDiskText = node_fs_1.default.readFileSync(diskConfigPath, 'utf8'); // allow-adhoc-config-merge: inspect raw review.* keys before configLoader strips unknown keys
            const diskRaw = JSON.parse(rawDiskText);
            if (diskRaw.review !== undefined && diskRaw.review !== null) {
                if (typeof diskRaw.review !== 'object' || Array.isArray(diskRaw.review)) {
                    return { ok: false, error: 'Invalid config review: expected object' };
                }
                for (const key of Object.keys(diskRaw.review)) {
                    if (!ALLOWED_REVIEW_KEYS.has(key)) {
                        return { ok: false, error: `Unknown config key review.${key}` };
                    }
                }
            }
        }
        catch {
            /* configLoader already handles JSON parse errors */
        }
    }
    const workflow = (raw.workflow && typeof raw.workflow === 'object' ? raw.workflow : {});
    const dlSource = raw.dispatch_loop !== undefined && raw.dispatch_loop !== null
        ? raw.dispatch_loop
        : workflow.dispatch_loop;
    if (dlSource !== undefined && dlSource !== null && (typeof dlSource !== 'object' || Array.isArray(dlSource))) {
        return { ok: false, error: 'Invalid config workflow.dispatch_loop: expected object' };
    }
    const dl = (dlSource && typeof dlSource === 'object' ? dlSource : {});
    for (const key of Object.keys(dl)) {
        if (!ALLOWED_DISPATCH_LOOP_KEYS.has(key)) {
            return { ok: false, error: `Unknown config key workflow.dispatch_loop.${key}` };
        }
    }
    const enabled = readBoolStrict(dl, 'enabled', false);
    if (!enabled.ok)
        return enabled;
    const zeroWarning = readBoolStrict(dl, 'zero_warning', false);
    if (!zeroWarning.ok)
        return zeroWarning;
    const allowEmptyVerify = readBoolStrict(dl, 'allow_empty_verify', false);
    if (!allowEmptyVerify.ok)
        return allowEmptyVerify;
    const maxRounds = readNumStrict(dl, 'max_rounds', 3, 1, loop_cjs_1.MAX_DISPATCH_ROUNDS);
    if (!maxRounds.ok)
        return maxRounds;
    const maxFixerFiles = readNumStrict(dl, 'max_fixer_files', 5, 1, 100);
    if (!maxFixerFiles.ok)
        return maxFixerFiles;
    const maxTotalRetries = readNumStrict(dl, 'max_total_retries', 2, 0, 10);
    if (!maxTotalRetries.ok)
        return maxTotalRetries;
    const verifyTimeoutMs = readNumStrict(dl, 'verify_timeout_ms', 120_000, 100, 600_000);
    if (!verifyTimeoutMs.ok)
        return verifyTimeoutMs;
    const idleTimeoutMs = readNumStrict(dl, 'idle_timeout_ms', exports.DEFAULT_IDLE_TIMEOUT_MS, 50, 600_000);
    if (!idleTimeoutMs.ok)
        return idleTimeoutMs;
    if (dl.verify_commands !== undefined && !Array.isArray(dl.verify_commands)) {
        return { ok: false, error: 'Invalid config workflow.dispatch_loop.verify_commands: expected string[]' };
    }
    const rawVerify = Array.isArray(dl.verify_commands) ? dl.verify_commands : [];
    if (!rawVerify.every((c) => typeof c === 'string')) {
        return { ok: false, error: 'Invalid config workflow.dispatch_loop.verify_commands: all entries must be strings' };
    }
    const verifyCommands = rawVerify.map((c) => c.trim()).filter(Boolean);
    const review = (raw.review && typeof raw.review === 'object' ? raw.review : {});
    for (const key of Object.keys(review)) {
        if (!ALLOWED_REVIEW_KEYS.has(key)) {
            return { ok: false, error: `Unknown config key review.${key}` };
        }
    }
    if (review.timeouts !== undefined && review.timeouts !== null && (typeof review.timeouts !== 'object' || Array.isArray(review.timeouts))) {
        return { ok: false, error: 'Invalid config review.timeouts: expected object' };
    }
    if (review.models !== undefined && review.models !== null && (typeof review.models !== 'object' || Array.isArray(review.models))) {
        return { ok: false, error: 'Invalid config review.models: expected object' };
    }
    const timeouts = (review.timeouts && typeof review.timeouts === 'object' ? review.timeouts : {});
    const models = (review.models && typeof review.models === 'object' ? review.models : {});
    if (timeouts.opencode !== undefined &&
        (typeof timeouts.opencode !== 'number' ||
            !Number.isFinite(timeouts.opencode) ||
            timeouts.opencode < 100 ||
            timeouts.opencode > 600_000)) {
        return { ok: false, error: 'Invalid config review.timeouts.opencode: expected number >= 100 and <= 600000' };
    }
    if (models.opencode !== undefined &&
        (typeof models.opencode !== 'string' || models.opencode.trim().length === 0)) {
        return { ok: false, error: 'Invalid config review.models.opencode: expected non-empty string' };
    }
    const totalTimeoutMs = typeof timeouts.opencode === 'number' ? timeouts.opencode : exports.DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS;
    return {
        ok: true,
        config: {
            enabled: enabled.value,
            zeroWarning: zeroWarning.value,
            maxRounds: maxRounds.value,
            maxFixerFiles: maxFixerFiles.value,
            maxTotalRetries: maxTotalRetries.value,
            verifyCommands,
            verifyTimeoutMs: verifyTimeoutMs.value,
            allowEmptyVerify: allowEmptyVerify.value,
            idleTimeoutMs: idleTimeoutMs.value,
            totalTimeoutMs,
            ...(typeof models.opencode === 'string' && models.opencode.trim() ? { model: models.opencode.trim() } : {}),
        },
    };
}
/** Read `workflow.dispatch_loop.*` and `review.timeouts.opencode` via `config-loader.cts`. */
function readDispatchLoopConfig(repoRoot) {
    const res = strictReadDispatchLoopConfig(repoRoot);
    if (!res.ok) {
        throw new Error(res.error);
    }
    return res.config;
}
/** Probe installed `opencode` binary and `--agent plan` read-only capability. */
function probeOpenCodeReadOnly(binary = 'opencode') {
    let spawnBin = binary;
    let prefixArgs = [];
    if (process.platform === 'win32' && binary !== process.execPath) {
        const resolved = (0, shell_command_projection_cjs_1.resolveExecutableBinary)(binary) ?? binary;
        if (/\.(?:cmd|bat)$/i.test(resolved)) {
            spawnBin = process.env.ComSpec || 'cmd.exe';
            prefixArgs = ['/d', '/s', '/c', resolved];
        }
        else {
            spawnBin = resolved;
        }
    }
    const ver = (0, node_child_process_1.spawnSync)(spawnBin, [...prefixArgs, '--version'], {
        encoding: 'utf8',
        timeout: PROBE_TIMEOUT_MS,
        maxBuffer: 256 * 1024,
    });
    if (ver.error || ver.status !== 0) {
        return {
            available: false,
            readOnlyAgentSupported: false,
            detail: ver.error ? ver.error.message : `exit ${ver.status ?? 'unknown'}`,
        };
    }
    const runHelp = (0, node_child_process_1.spawnSync)(spawnBin, [...prefixArgs, 'run', '--help'], {
        encoding: 'utf8',
        timeout: PROBE_TIMEOUT_MS,
        maxBuffer: 256 * 1024,
    });
    const helpOut = `${runHelp.stdout ?? ''}\n${runHelp.stderr ?? ''}`;
    const hasPlanAgent = (runHelp.status ?? 1) === 0 && /--agent\b/i.test(helpOut);
    return {
        available: true,
        readOnlyAgentSupported: hasPlanAgent,
        version: (ver.stdout ?? '').trim(),
        detail: hasPlanAgent ? 'opencode run --agent supported' : 'opencode available; --agent flag not confirmed',
    };
}
function killProcessTree(pid, fallbackKill) {
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
        fallbackKill();
        return;
    }
    if (process.platform === 'win32') {
        const tk = (0, node_child_process_1.spawnSync)('taskkill', ['/T', '/F', '/PID', String(pid)], {
            encoding: 'utf8',
            timeout: KILL_TREE_TIMEOUT_MS,
        });
        if ((tk.status ?? 1) !== 0) {
            fallbackKill();
        }
        return;
    }
    try {
        // Second guard prevents Stryker mutations of the outer guard (e.g. pid <= 0 -> pid < 0)
        // from calling process.kill(-0, 'SIGKILL'), which signals the entire process group (SIGKILL 137).
        if (typeof pid === 'number' && pid > 0) {
            process.kill(-pid, 'SIGKILL');
        }
        else {
            fallbackKill();
        }
    }
    catch {
        fallbackKill();
    }
}
/**
 * Cross-platform async `spawn` with idle-output watchdog (polling stdout/stderr byte growth)
 * and total per-dispatch timeout, killing child process trees on Windows and POSIX.
 */
function createAsyncWatchdogSpawn(defaults = {}) {
    return (binary, argv, opts) => new Promise((resolve) => {
        const idleTimeoutMs = opts.idleTimeoutMs ?? defaults.idleTimeoutMs ?? exports.DEFAULT_IDLE_TIMEOUT_MS;
        const pollIntervalMs = opts.pollIntervalMs ?? defaults.pollIntervalMs ?? exports.DEFAULT_IDLE_POLL_MS;
        const totalTimeoutMs = opts.totalTimeoutMs ?? defaults.totalTimeoutMs ?? exports.DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS;
        let spawnBin = binary;
        let spawnArgv = [...argv];
        if (process.platform === 'win32' && binary !== process.execPath) {
            const resolved = (0, shell_command_projection_cjs_1.resolveExecutableBinary)(binary) ?? binary;
            if (/\.(?:cmd|bat)$/i.test(resolved)) {
                spawnBin = process.env.ComSpec || 'cmd.exe';
                spawnArgv = ['/d', '/s', '/c', resolved, ...argv];
            }
            else {
                spawnBin = resolved;
            }
        }
        const child = (0, node_child_process_1.spawn)(spawnBin, spawnArgv, {
            cwd: opts.cwd,
            env: opts.env ? { ...process.env, ...opts.env } : process.env,
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
            shell: false,
        });
        let stdout = '';
        let stderr = '';
        let stdoutBytes = 0;
        let stderrBytes = 0;
        let lastActivityAt = Date.now();
        let settled = false;
        let idleTimedOut = false;
        let totalTimedOut = false;
        let killAttempted = false;
        let settleTimer;
        const finish = (status, errorCode) => {
            if (settled)
                return;
            settled = true;
            clearInterval(pollTimer);
            clearTimeout(totalTimer);
            if (settleTimer)
                clearTimeout(settleTimer);
            resolve({
                status,
                stdout,
                stderr,
                idleTimedOut,
                ...(errorCode ? { errorCode } : {}),
            });
        };
        const terminateChild = (isIdle) => {
            if (settled || killAttempted)
                return;
            killAttempted = true;
            if (isIdle)
                idleTimedOut = true;
            else
                totalTimedOut = true;
            killProcessTree(child.pid, () => {
                try {
                    child.kill('SIGKILL');
                }
                catch {
                    /* ignore already exited */
                }
            });
            settleTimer = setTimeout(() => {
                finish(null, 'ETIMEDOUT');
            }, HARD_SETTLE_GRACE_MS);
        };
        const pollTimer = setInterval(() => {
            if (Date.now() - lastActivityAt >= idleTimeoutMs) {
                terminateChild(true);
            }
        }, Math.min(pollIntervalMs, Math.max(20, Math.floor(idleTimeoutMs / 2))));
        const totalTimer = setTimeout(() => {
            terminateChild(false);
        }, totalTimeoutMs);
        child.stdout?.on('data', (chunk) => {
            const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
            lastActivityAt = Date.now();
            if (stdoutBytes < MAX_CAPTURE_BYTES) {
                const remain = MAX_CAPTURE_BYTES - stdoutBytes;
                const slice = Buffer.byteLength(str) <= remain ? str : Buffer.from(str).subarray(0, remain).toString('utf8');
                stdout += slice;
                stdoutBytes += Buffer.byteLength(slice);
            }
        });
        child.stderr?.on('data', (chunk) => {
            const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
            lastActivityAt = Date.now();
            if (stderrBytes < MAX_CAPTURE_BYTES) {
                const remain = MAX_CAPTURE_BYTES - stderrBytes;
                const slice = Buffer.byteLength(str) <= remain ? str : Buffer.from(str).subarray(0, remain).toString('utf8');
                stderr += slice;
                stderrBytes += Buffer.byteLength(slice);
            }
        });
        child.on('error', (err) => {
            finish(null, err.code ?? 'SPAWN_ERROR');
        });
        child.on('close', (code) => {
            if (idleTimedOut || totalTimedOut) {
                finish(code, 'ETIMEDOUT');
            }
            else {
                finish(code);
            }
        });
        if (opts.input !== undefined && child.stdin) {
            child.stdin.write(opts.input);
            child.stdin.end();
        }
        else if (child.stdin) {
            child.stdin.end();
        }
    });
}
function resolveInstallRoot(repoRoot) {
    const candidates = [
        node_path_1.default.resolve(__dirname, '..', '..', '..', '..'),
        node_path_1.default.resolve(__dirname, '..', '..', '..'),
        repoRoot,
    ];
    for (const c of candidates) {
        if (node_fs_1.default.existsSync(node_path_1.default.join(c, 'agents', 'gsd-plan-checker.md'))) {
            return c;
        }
    }
    return repoRoot;
}
/** Assemble role-specific prompt from installed `agents/gsd-*.md` and `gsd-core/references/revision-loop.md`. */
function assembleRolePrompt(opts) {
    const agentFileMap = {
        check: 'gsd-plan-checker.md',
        revise: 'gsd-planner.md',
        'code-review': 'gsd-code-reviewer.md',
        'code-fixer': 'gsd-code-fixer.md',
    };
    const installRoot = resolveInstallRoot(opts.repoRoot);
    const agentPath = node_path_1.default.join(installRoot, 'agents', agentFileMap[opts.role]);
    const revLoopPath = node_path_1.default.join(installRoot, 'gsd-core', 'references', 'revision-loop.md');
    if (!node_fs_1.default.existsSync(agentPath)) {
        throw new Error(`Missing agent specification at ${agentPath}`);
    }
    if (!node_fs_1.default.existsSync(revLoopPath)) {
        throw new Error(`Missing revision-loop reference at ${revLoopPath}`);
    }
    const agentPrompt = node_fs_1.default.readFileSync(agentPath, 'utf8');
    const revLoopRef = node_fs_1.default.readFileSync(revLoopPath, 'utf8');
    if (agentPrompt.trim().length === 0) {
        throw new Error(`Empty agent specification at ${agentPath}`);
    }
    if (revLoopRef.trim().length === 0) {
        throw new Error(`Empty revision-loop reference at ${revLoopPath}`);
    }
    const findingsBlock = opts.openFindings
        .map((f) => `- [${f.severity}] ${f.id}: ${f.description}${f.evidenceFile ? ` (${f.evidenceFile}:${f.evidenceLine ?? 1})` : ''}`)
        .join('\n');
    let roundFiles = opts.allowedPaths && opts.allowedPaths.length > 0
        ? opts.allowedPaths
        : opts.role === 'check'
            ? collectPhasePlanFiles(opts.repoRoot, opts.phaseDir)
            : [
                ...new Set(opts.openFindings
                    .map((f) => f.evidenceFile)
                    .filter((p) => typeof p === 'string' && p.trim().length > 0)),
            ];
    if (opts.role === 'code-review' && roundFiles.length === 0) {
        try {
            const ls = (0, node_child_process_1.spawnSync)('git', ['ls-files'], {
                cwd: opts.repoRoot,
                env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(),
                encoding: 'utf8',
                timeout: 5_000,
                maxBuffer: 1024 * 1024,
            });
            if ((ls.status ?? 1) === 0 && ls.stdout) {
                roundFiles = ls.stdout
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(0, 50);
            }
        }
        catch {
            /* ignore non-git fallback */
        }
    }
    const outputContract = opts.role === 'check'
        ? '## Required Output Format\nEmit either structured `## Issues` YAML items (`severity: BLOCKER|WARNING|INFO`, `plan`, `task`, `required_property`, `description`) followed by bare `VERDICT: FAIL`, or end with a bare standalone line `VERDICT: PASS` (do NOT wrap the verdict line in Markdown bold `**`).'
        : opts.role === 'code-review'
            ? '## Required Output Format\nEmit either `### CR|BL|WR|IN-NN: <title>` findings with `file:line` citations followed by bare `VERDICT: FAIL`, or end with a bare standalone line `VERDICT: PASS` (do NOT wrap the verdict line in Markdown bold `**`).'
            : '';
    const parts = [
        `# Dispatch Role: ${opts.role}`,
        `Phase directory: ${opts.phaseDir}`,
        roundFiles.length > 0 ? `Files in scope: ${roundFiles.join(', ')}` : '',
        opts.allowedPaths && opts.allowedPaths.length > 0
            ? `Allowed paths: ${opts.allowedPaths.join(', ')}`
            : 'Allowed paths: NONE (read-only role)',
        outputContract,
        `## Agent Specification\n${agentPrompt}`,
        `## Revision Loop Reference\n${revLoopRef}`,
        findingsBlock ? `## Open Findings\n${findingsBlock}` : '',
        opts.zeroWarning && (opts.role === 'revise' || opts.role === 'code-fixer')
            ? '## Strict Zero-Warning Rule\n`zero_warning: true` is active. Do NOT use "explain why acceptable" to skip any WARNING or BLOCKER. Fix every open BLOCKER and WARNING.'
            : '',
        opts.extraInstructions ? `## Additional Instructions\n${opts.extraInstructions}` : '',
    ].filter(Boolean);
    return `${parts.join('\n\n')}\n`;
}
/** Resolve `dispatch-isolation` fail-closed: `unknown` or resolver failure aborts. */
function resolveDispatchIsolationOrAbort(repoRoot, override, allowNonWorktreeForTest = false) {
    if (override) {
        const res = override();
        if (!res.ok || res.mode === 'unknown') {
            return { ok: false, mode: 'unknown', reason: res.reason ?? 'isolation mode unknown (fail-closed)' };
        }
        if ((res.mode === 'harness-worktree' || res.mode === 'orchestrator-worktree') && !allowNonWorktreeForTest) {
            const dotGit = node_path_1.default.join(repoRoot, '.git');
            const isLinkedWorktree = node_fs_1.default.existsSync(dotGit) && node_fs_1.default.statSync(dotGit).isFile();
            if (!isLinkedWorktree) {
                return {
                    ok: false,
                    mode: 'unknown',
                    reason: `Worktree mode "${res.mode}" requires linked worktree (.git file), not main repo`,
                };
            }
        }
        return res;
    }
    const selfToolsPath = node_path_1.default.resolve(__dirname, '..', '..', 'gsd-tools.cjs');
    const repoToolsPath = node_path_1.default.join(repoRoot, 'gsd-core', 'bin', 'gsd-tools.cjs');
    const toolsPath = node_fs_1.default.existsSync(selfToolsPath) ? selfToolsPath : repoToolsPath;
    if (!node_fs_1.default.existsSync(toolsPath)) {
        return { ok: false, mode: 'unknown', reason: `gsd-tools.cjs not found at ${toolsPath}` };
    }
    const res = (0, node_child_process_1.spawnSync)(process.execPath, [toolsPath, 'query', 'inspect-dispatch-isolation', '--json'], { cwd: repoRoot, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS, maxBuffer: 512 * 1024 });
    if (res.error || res.status !== 0) {
        return {
            ok: false,
            mode: 'unknown',
            reason: `dispatch-isolation query failed: ${res.error ? res.error.message : res.stderr}`,
        };
    }
    try {
        const parsed = JSON.parse((res.stdout ?? '').trim());
        const mode = parsed.isolation;
        if (mode === 'none') {
            return { ok: true, mode };
        }
        if (mode === 'harness-worktree' || mode === 'orchestrator-worktree') {
            const dotGit = node_path_1.default.join(repoRoot, '.git');
            const isLinkedWorktree = parsed.isWorktree === true ||
                (node_fs_1.default.existsSync(dotGit) && node_fs_1.default.statSync(dotGit).isFile());
            if (isLinkedWorktree) {
                return { ok: true, mode };
            }
            return {
                ok: false,
                mode: 'unknown',
                reason: `Isolation "${mode}" requires running inside an isolated worktree (current repoRoot is not a linked worktree)`,
            };
        }
        return { ok: false, mode: 'unknown', reason: `Unsupported or unknown dispatch-isolation: ${String(mode)}` };
    }
    catch (err) {
        return {
            ok: false,
            mode: 'unknown',
            reason: `Invalid dispatch-isolation JSON: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
}
function collectPhasePlanFiles(repoRoot, phaseDir) {
    try {
        return (0, plan_scan_cjs_1.default)(phaseDir).planFiles.map((f) => node_path_1.default.relative(repoRoot, node_path_1.default.join(phaseDir, f)).replace(/\\/g, '/'));
    }
    catch {
        return [];
    }
}
function collectExtraProtectedPaths(repoRoot, phaseDir, stateFilePath, role) {
    const extra = [];
    const stateRel = node_path_1.default.relative(repoRoot, stateFilePath).replace(/\\/g, '/');
    if (!stateRel.startsWith('..'))
        extra.push(stateRel);
    const logbookRel = node_path_1.default.relative(repoRoot, node_path_1.default.join(phaseDir, logbook_cjs_1.LOGBOOK_FILENAME)).replace(/\\/g, '/');
    if (!logbookRel.startsWith('..'))
        extra.push(logbookRel);
    try {
        const scanned = (0, plan_scan_cjs_1.default)(phaseDir);
        const targets = role === 'revise' ? scanned.summaryFiles : [...scanned.planFiles, ...scanned.summaryFiles];
        for (const f of targets) {
            const rel = node_path_1.default.relative(repoRoot, node_path_1.default.join(phaseDir, f)).replace(/\\/g, '/');
            if (!rel.startsWith('..'))
                extra.push(rel);
        }
    }
    catch {
        /* ignore missing phaseDir */
    }
    return extra;
}
function extractOpenCodeSessionId(rawStdout) {
    for (const line of rawStdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{'))
            continue;
        try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed.sessionID === 'string' && parsed.sessionID.trim())
                return parsed.sessionID.trim();
            if (typeof parsed.session_id === 'string' && parsed.session_id.trim())
                return parsed.session_id.trim();
        }
        catch {
            /* ignore non-JSON lines */
        }
    }
    return undefined;
}
/**
 * Execute a single OpenCode role (`check`, `revise`, `code-review`, `code-fixer`)
 * with `resolveLanePlan` + `applyPromptOverride` + `refuseIfOverCap` + async idle watchdog +
 * `dispatch-isolation` + pre/post `prepareWriteRoleGuard` / `auditWriteRoleRound`.
 */
async function executeDispatchRole(opts) {
    if (!opts.config.enabled && opts.force !== true) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: 'workflow.dispatch_loop.enabled is false (pass force: true to override)',
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const isReadOnlyRole = opts.role === 'check' || opts.role === 'code-review';
    if (isReadOnlyRole && !opts.readOnlyAgentSupported) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: 'Read-only --agent plan is not confirmed on opencode (fail-closed; refusing --auto fallback)',
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const calRes = (0, calibration_cjs_1.verifyCalibratedModel)(opts.repoRoot, opts.config.model ?? '');
    if (!calRes.ok) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: calRes.reason,
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const iso = resolveDispatchIsolationOrAbort(opts.repoRoot, opts.isolationOverride, opts.allowNonWorktreeForTest);
    if (!iso.ok) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: iso.reason ?? 'dispatch-isolation failed closed',
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const isReadOnly = opts.role === 'check' || opts.role === 'code-review';
    const snapshotDir = opts.snapshotDir ??
        node_path_1.default.join(opts.repoRoot, '.planning', '.dispatch-snapshots', node_path_1.default.basename(opts.phaseDir));
    const extraProtectedPaths = collectExtraProtectedPaths(opts.repoRoot, opts.phaseDir, opts.stateFilePath, opts.role);
    let allowedPaths = [];
    let maxFixerFiles = 0;
    if (!isReadOnly) {
        if (opts.role === 'revise') {
            allowedPaths = collectPhasePlanFiles(opts.repoRoot, opts.phaseDir);
            maxFixerFiles = Math.max(1, allowedPaths.length);
        }
        else {
            allowedPaths = [
                ...new Set(opts.openFindings
                    .map((f) => f.evidenceFile)
                    .filter((p) => typeof p === 'string' && p.trim().length > 0)),
            ];
            maxFixerFiles = opts.config.maxFixerFiles;
        }
    }
    const guardPrep = (0, verify_cjs_1.prepareWriteRoleGuard)(opts.repoRoot, {
        maxFixerFiles,
        allowedPaths,
        allowAnyPath: false,
        extraProtectedPaths,
        ...(opts.expectedDirtyFiles ? { expectedDirtyFiles: opts.expectedDirtyFiles } : {}),
        snapshotDir,
    });
    if (!guardPrep.ok) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: guardPrep.error,
            },
            rawOutput: '',
            touchedFiles: [],
            guardViolation: guardPrep.error,
        };
    }
    const openCodeLane = review_lane_descriptor_cjs_1.REVIEWER_LANES.find((l) => l.slug === 'opencode');
    if (!openCodeLane) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: 'opencode lane descriptor not found in REVIEWER_LANES',
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    let promptText;
    try {
        promptText = assembleRolePrompt({
            repoRoot: opts.repoRoot,
            phaseDir: opts.phaseDir,
            role: opts.role,
            zeroWarning: opts.config.zeroWarning,
            openFindings: opts.openFindings,
            ...(opts.extraInstructions ? { extraInstructions: opts.extraInstructions } : {}),
            allowedPaths,
        });
    }
    catch (err) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: err instanceof Error ? err.message : String(err),
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const promptPath = node_path_1.default.join(snapshotDir, `prompt-${opts.role}.md`);
    node_fs_1.default.mkdirSync(snapshotDir, { recursive: true });
    node_fs_1.default.writeFileSync(promptPath, promptText, 'utf8');
    let loadedReviewCfg = {};
    try {
        const rawLoaded = config_loader_cjs_1.default.loadConfig((0, project_context_cjs_1.resolveProjectContext)(opts.repoRoot), { persist: false });
        if (rawLoaded.review && typeof rawLoaded.review === 'object') {
            loadedReviewCfg = rawLoaded.review;
        }
    }
    catch {
        /* fallback to opts.config */
    }
    const configGet = (key) => {
        if (key === 'review.models.opencode' && opts.config.model)
            return opts.config.model;
        if (key === 'review.timeouts.opencode')
            return opts.config.totalTimeoutMs;
        if (key.startsWith('review.')) {
            const subKey = key.slice('review.'.length);
            if (subKey in loadedReviewCfg)
                return loadedReviewCfg[subKey];
        }
        return undefined;
    };
    const resolved = (0, review_lane_invocation_cjs_1.resolveLanePlan)({
        lane: openCodeLane,
        configGet,
        repoRoot: opts.repoRoot,
        runDir: snapshotDir,
    });
    if (!resolved.ok) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: `${resolved.reason}: ${resolved.detail}`,
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const capCheck = (0, review_lane_invocation_cjs_1.refuseIfOverCap)({
        lane: openCodeLane,
        estimatedTokens: Math.ceil(Buffer.byteLength(promptText) / 4),
        configGet,
    });
    if (capCheck !== null) {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: `${capCheck.reason}: ${capCheck.detail}`,
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    let planWithPrompt = (0, review_lane_invocation_cjs_1.applyPromptOverride)(resolved.plan, promptPath, opts.repoRoot);
    if (planWithPrompt.transport === 'spawn') {
        const argv = [...planWithPrompt.argv];
        if (argv[0] === 'run') {
            const existingFlags = new Set(argv);
            const standaloneFlag = `--${'standalone'}`;
            const autoFlag = `--${'auto'}`;
            const injected = ['run'];
            if (!existingFlags.has(standaloneFlag))
                injected.push(standaloneFlag);
            if (!existingFlags.has(autoFlag))
                injected.push(autoFlag);
            if (isReadOnly && opts.readOnlyAgentSupported)
                injected.push('--agent', 'plan');
            planWithPrompt = { ...planWithPrompt, argv: [...injected, ...argv.slice(1)] };
        }
        else if (isReadOnly && opts.readOnlyAgentSupported) {
            planWithPrompt = { ...planWithPrompt, argv: ['--agent', 'plan', ...argv] };
        }
    }
    if (planWithPrompt.transport !== 'spawn') {
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: `Unsupported lane transport "${planWithPrompt.transport}" (expected spawn)`,
            },
            rawOutput: '',
            touchedFiles: [],
        };
    }
    const asyncSpawn = opts.asyncSpawn ??
        createAsyncWatchdogSpawn({
            idleTimeoutMs: opts.config.idleTimeoutMs,
            totalTimeoutMs: opts.config.totalTimeoutMs,
        });
    const captured = await asyncSpawn(planWithPrompt.binary, planWithPrompt.argv, {
        cwd: opts.repoRoot,
        input: promptText,
        idleTimeoutMs: opts.config.idleTimeoutMs,
        totalTimeoutMs: opts.config.totalTimeoutMs,
    });
    const deps = {
        spawn: () => ({
            status: captured.status,
            stdout: captured.stdout,
            stderr: captured.stderr,
            ...(captured.errorCode ? { errorCode: captured.errorCode } : {}),
        }),
        httpJson: () => Promise.resolve({ ok: false, status: 0, body: '', error: 'http disabled in dispatch-lane' }),
        readFile: (p) => node_fs_1.default.readFileSync(p, 'utf8'),
        writeFile: (p, content) => {
            node_fs_1.default.mkdirSync(node_path_1.default.dirname(p), { recursive: true });
            node_fs_1.default.writeFileSync(p, content, 'utf8');
        },
        exists: (p) => node_fs_1.default.existsSync(p),
        readPlanBounded: (p, maxBytes) => {
            try {
                return node_fs_1.default.readFileSync(p).subarray(0, maxBytes).toString('utf8');
            }
            catch {
                return null;
            }
        },
        hasBinary: opts.hasBinaryOverride ?? (() => true),
        configGet,
        homeDir: node_os_1.default.homedir(),
        warn: () => { },
    };
    const laneResult = await (0, review_lane_runner_cjs_1.runLane)(planWithPrompt, deps, {
        repoRoot: opts.repoRoot,
        explicitlyRequested: true,
    });
    const extractedOutput = !laneResult.stubbed && laneResult.reviewPath && node_fs_1.default.existsSync(laneResult.reviewPath)
        ? node_fs_1.default.readFileSync(laneResult.reviewPath, 'utf8')
        : captured.stdout;
    const execOutcome = {
        ...(captured.status !== null ? { status: captured.status } : {}),
        ...(captured.errorCode ? { errorCode: captured.errorCode } : {}),
        idleTimedOut: captured.idleTimedOut,
        reviewText: extractedOutput,
    };
    const dispatchStatus = (0, contract_cjs_1.mapLaneOutcomeToDispatchStatus)(laneResult, execOutcome);
    const sessionId = extractOpenCodeSessionId(captured.stdout);
    const audit = (0, verify_cjs_1.auditWriteRoleRound)(guardPrep.guard);
    if (!audit.ok) {
        const revertedOk = audit.reverted || (0, verify_cjs_1.revertWriteRoleGuard)(guardPrep.guard);
        return {
            dispatchStatus: {
                kind: 'dispatch_failed',
                slug: 'opencode',
                reason: 'unavailable',
                detail: `Write-role guard violation: ${audit.violations.join('; ')}`,
            },
            rawOutput: extractedOutput,
            touchedFiles: audit.touchedFiles,
            guardViolation: `${audit.violations.join('; ')}${revertedOk ? '' : ' (revert failed)'}`,
        };
    }
    if (!isReadOnly && dispatchStatus.kind === 'dispatch_failed') {
        const revertedOk = (0, verify_cjs_1.revertWriteRoleGuard)(guardPrep.guard);
        return {
            dispatchStatus,
            rawOutput: extractedOutput,
            touchedFiles: [],
            ...(!revertedOk ? { guardViolation: 'Write-role failed and revert to git_before failed' } : {}),
        };
    }
    if (!isReadOnly && opts.role === 'code-fixer') {
        const allowedApiFiles = opts.openFindings
            .filter((f) => f.severity === 'critical' && typeof f.evidenceFile === 'string')
            .map((f) => f.evidenceFile);
        const apiAudit = (0, verify_cjs_1.detectPublicApiChanges)(opts.repoRoot, guardPrep.guard.gitBefore, audit.touchedFiles, allowedApiFiles);
        if (apiAudit.violated) {
            const revertedOk = (0, verify_cjs_1.revertWriteRoleGuard)(guardPrep.guard);
            return {
                dispatchStatus: {
                    kind: 'dispatch_failed',
                    slug: 'opencode',
                    reason: 'unavailable',
                    detail: `Unrequested public API export change in: ${apiAudit.unauthorizedApiFiles.join(', ')}${revertedOk ? '' : ' (revert failed)'}`,
                },
                rawOutput: extractedOutput,
                touchedFiles: [],
                guardViolation: `Public API modified: ${apiAudit.unauthorizedApiFiles.join(', ')}${revertedOk ? '' : ' (revert failed)'}`,
            };
        }
    }
    return {
        dispatchStatus,
        rawOutput: extractedOutput,
        touchedFiles: audit.touchedFiles,
        ...(sessionId ? { sessionId } : {}),
    };
}
function parseRevisionConflictFromOutput(rawOutput) {
    const line = rawOutput
        .replace(/\r\n|\r/g, '\n')
        .split('\n')
        .find((l) => l.includes('REVISION_CONFLICT') && l.includes('required_property:'));
    if (!line)
        return null;
    const segments = line.split('required_property:');
    const head = segments[0] ?? '';
    const tail = segments[1] ?? '';
    const headerMatch = /REVISION_CONFLICT\s+([^/\s]+)\/([^\s—-]+)/.exec(head);
    if (!headerMatch)
        return null;
    const parts = tail.split('conflicts with:');
    const requiredProperty = (parts[0] ?? '').trim();
    const restParts = (parts[1] ?? '').split('alternatives:');
    const conflictsWith = (restParts[0] ?? '').trim();
    const alternatives = (restParts[1] ?? '').trim();
    if (!requiredProperty || !conflictsWith)
        return null;
    return {
        dimension: headerMatch[1].trim(),
        target: headerMatch[2].trim(),
        requiredProperty,
        conflictsWith,
        alternatives,
    };
}
function listGitDirtyRelPaths(repoRoot) {
    const res = (0, node_child_process_1.spawnSync)('git', ['status', '--porcelain', '-z', '-uall'], {
        cwd: repoRoot,
        env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(),
        encoding: 'utf8',
        timeout: PROBE_TIMEOUT_MS,
        maxBuffer: MAX_CAPTURE_BYTES,
    });
    if (res.error || (res.status ?? 1) !== 0) {
        return {
            ok: false,
            error: `git status failed: ${res.error ? res.error.message : (res.stderr ?? '').trim() || `exit ${res.status ?? 'unknown'}`}`,
        };
    }
    const out = [];
    const tokens = (res.stdout ?? '').split('\0');
    let skipNext = false;
    for (const entry of tokens) {
        if (skipNext) {
            skipNext = false;
            continue;
        }
        if (!entry || entry.length < 4)
            continue;
        const code = entry.slice(0, 2);
        out.push(entry.slice(3).replace(/\\/g, '/'));
        if (code[0] === 'R' || code[0] === 'C')
            skipNext = true;
    }
    return { ok: true, files: out };
}
function isControllerPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (err) {
        return err.code === 'EPERM';
    }
}
function acquireControllerLock(phaseDir, totalTimeoutMs, opts = {}) {
    node_fs_1.default.mkdirSync(phaseDir, { recursive: true });
    const lockPath = node_path_1.default.join(phaseDir, 'DISPATCH-LOOP.lock');
    const lockToken = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
    opts.onToken?.(lockToken);
    const staleMs = opts.staleMs ??
        Math.max(60_000, totalTimeoutMs * 2, (opts.verifyTimeoutMs ?? 120_000) * 2);
    let fd;
    try {
        fd = node_fs_1.default.openSync(lockPath, 'wx');
        node_fs_1.default.writeSync(fd, `${lockToken}\n`);
    }
    catch (err) {
        const code = err.code;
        if (code === 'EEXIST') {
            const stealLockPath = `${lockPath}.steal`;
            let stealFd = null;
            try {
                const st = node_fs_1.default.statSync(lockPath);
                const ownerRaw = node_fs_1.default.readFileSync(lockPath, 'utf8').trim();
                const ownerPid = Number(ownerRaw.split(':')[0]);
                if (Date.now() - st.mtimeMs <= staleMs || isControllerPidAlive(ownerPid)) {
                    throw new Error(`Another dispatch-loop controller holds lock: ${lockPath}`);
                }
                try {
                    stealFd = node_fs_1.default.openSync(stealLockPath, 'wx');
                    node_fs_1.default.writeSync(stealFd, `${lockToken}\n`);
                }
                catch (stealErr) {
                    if (stealErr.code === 'EEXIST') {
                        try {
                            const stealSt = node_fs_1.default.statSync(stealLockPath);
                            const stealOwner = node_fs_1.default.readFileSync(stealLockPath, 'utf8').trim();
                            const stealPid = Number(stealOwner.split(':')[0]);
                            if (Date.now() - stealSt.mtimeMs > staleMs && !isControllerPidAlive(stealPid)) {
                                const claimStealPath = `${stealLockPath}.claim.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
                                (0, shell_command_projection_cjs_1.retryRenameSync)(stealLockPath, claimStealPath);
                                try {
                                    node_fs_1.default.unlinkSync(claimStealPath);
                                }
                                catch {
                                    /* ignore */
                                }
                                stealFd = node_fs_1.default.openSync(stealLockPath, 'wx');
                                node_fs_1.default.writeSync(stealFd, `${lockToken}\n`);
                            }
                            else {
                                throw new Error(`Another dispatch-loop controller holds lock: ${lockPath}`);
                            }
                        }
                        catch (nestedSteal) {
                            if (nestedSteal.message.includes('holds lock'))
                                throw nestedSteal;
                            throw new Error(`Another dispatch-loop controller holds lock: ${lockPath}`);
                        }
                    }
                    else {
                        throw stealErr;
                    }
                }
                const reSt = node_fs_1.default.statSync(lockPath);
                const reOwnerRaw = node_fs_1.default.readFileSync(lockPath, 'utf8').trim();
                const reOwnerPid = Number(reOwnerRaw.split(':')[0]);
                if (Date.now() - reSt.mtimeMs <= staleMs || isControllerPidAlive(reOwnerPid)) {
                    throw new Error(`Another dispatch-loop controller holds lock: ${lockPath}`);
                }
                const claimPath = `${lockPath}.stale.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
                (0, shell_command_projection_cjs_1.retryRenameSync)(lockPath, claimPath);
                try {
                    node_fs_1.default.unlinkSync(claimPath);
                }
                catch {
                    /* ignore */
                }
                fd = node_fs_1.default.openSync(lockPath, 'wx');
                node_fs_1.default.writeSync(fd, `${lockToken}\n`);
            }
            catch (inner) {
                if (inner.message.includes('holds lock'))
                    throw inner;
                throw new Error(`Failed to acquire controller lock: ${lockPath}`);
            }
            finally {
                if (stealFd !== null) {
                    try {
                        node_fs_1.default.closeSync(stealFd);
                    }
                    catch {
                        /* ignore */
                    }
                    try {
                        if (node_fs_1.default.existsSync(stealLockPath) && node_fs_1.default.readFileSync(stealLockPath, 'utf8').trim() === lockToken) {
                            node_fs_1.default.unlinkSync(stealLockPath);
                        }
                    }
                    catch {
                        /* ignore */
                    }
                }
            }
        }
        else {
            throw err;
        }
    }
    const heartbeat = setInterval(() => {
        try {
            if (!node_fs_1.default.existsSync(lockPath) || node_fs_1.default.readFileSync(lockPath, 'utf8').trim() !== lockToken) {
                clearInterval(heartbeat);
                opts.onHeartbeat?.(false);
                return;
            }
            const now = new Date();
            node_fs_1.default.utimesSync(lockPath, now, now);
            opts.onHeartbeat?.(true);
        }
        catch {
            clearInterval(heartbeat);
            opts.onHeartbeat?.(false);
        }
    }, opts.heartbeatIntervalMs ?? 10_000);
    heartbeat.unref();
    return () => {
        clearInterval(heartbeat);
        try {
            node_fs_1.default.closeSync(fd);
        }
        catch {
            /* ignore */
        }
        try {
            if (node_fs_1.default.existsSync(lockPath) && node_fs_1.default.readFileSync(lockPath, 'utf8').trim() === lockToken) {
                node_fs_1.default.unlinkSync(lockPath);
            }
        }
        catch {
            /* ignore */
        }
    };
}
/**
 * Full Phase 3 loop controller orchestrating:
 * lock -> strict config -> strict state load/mode check -> audit/restore ->
 * execute check -> parseCheckOutput -> runVerifyCommands -> evaluateRound ->
 * write-role dispatch -> auditWriteRoleRound -> state persistence.
 */
async function runDispatchLoopController(opts) {
    const cfgRes = strictReadDispatchLoopConfig(opts.repoRoot);
    const stateFilePath = node_path_1.default.join(opts.phaseDir, 'DISPATCH-STATE.json');
    const snapshotDir = node_path_1.default.join(opts.repoRoot, '.planning', '.dispatch-snapshots', `${node_path_1.default.basename(opts.phaseDir)}-${opts.mode}`);
    if (!cfgRes.ok) {
        const fallback = (0, loop_cjs_1.createInitialLoopState)(opts.mode, { autoMode: opts.autoMode ?? false });
        return { ok: false, state: fallback, verifySkipped: false, error: cfgRes.error };
    }
    const cfg = cfgRes.config;
    if (!cfg.enabled && opts.force !== true) {
        const initial = (0, loop_cjs_1.createInitialLoopState)(opts.mode, {
            maxRounds: cfg.maxRounds,
            zeroWarning: cfg.zeroWarning,
            maxTotalRetries: cfg.maxTotalRetries,
            autoMode: opts.autoMode ?? false,
        });
        return {
            ok: false,
            state: initial,
            verifySkipped: false,
            error: 'workflow.dispatch_loop.enabled is false (pass --force / force: true to override)',
        };
    }
    if (cfg.verifyCommands.length === 0 && !cfg.allowEmptyVerify) {
        const initial = (0, loop_cjs_1.createInitialLoopState)(opts.mode, {
            maxRounds: cfg.maxRounds,
            zeroWarning: cfg.zeroWarning,
            maxTotalRetries: cfg.maxTotalRetries,
            autoMode: opts.autoMode ?? false,
        });
        return {
            ok: false,
            state: initial,
            verifySkipped: false,
            error: 'workflow.dispatch_loop.verify_commands is empty (fail-closed; set allow_empty_verify: true to bypass)',
        };
    }
    const calRes = (0, calibration_cjs_1.verifyCalibratedModel)(opts.repoRoot, cfg.model ?? '');
    if (!calRes.ok) {
        const initial = (0, loop_cjs_1.createInitialLoopState)(opts.mode, {
            maxRounds: cfg.maxRounds,
            zeroWarning: cfg.zeroWarning,
            maxTotalRetries: cfg.maxTotalRetries,
            autoMode: opts.autoMode ?? false,
        });
        return { ok: false, state: initial, verifySkipped: false, error: calRes.reason };
    }
    const logbookPath = node_path_1.default.join(opts.phaseDir, logbook_cjs_1.LOGBOOK_FILENAME);
    const lbTail = (0, logbook_cjs_1.validateLogbookTail)(logbookPath);
    if (!lbTail.ok) {
        const initial = (0, loop_cjs_1.createInitialLoopState)(opts.mode, {
            maxRounds: cfg.maxRounds,
            zeroWarning: cfg.zeroWarning,
            maxTotalRetries: cfg.maxTotalRetries,
            autoMode: opts.autoMode ?? false,
        });
        return { ok: false, state: initial, verifySkipped: false, error: lbTail.error };
    }
    let lockLost = false;
    let ownedLockToken = '';
    const controllerLockPath = node_path_1.default.join(opts.phaseDir, 'DISPATCH-LOOP.lock');
    const isControllerLockHeld = () => {
        if (lockLost)
            return false;
        try {
            return (node_fs_1.default.existsSync(controllerLockPath) &&
                node_fs_1.default.readFileSync(controllerLockPath, 'utf8').trim() === ownedLockToken);
        }
        catch {
            return false;
        }
    };
    let releaseLock;
    try {
        releaseLock = acquireControllerLock(opts.phaseDir, cfg.totalTimeoutMs, {
            verifyTimeoutMs: cfg.verifyTimeoutMs,
            onToken: (token) => {
                ownedLockToken = token;
            },
            onHeartbeat: (active) => {
                if (!active)
                    lockLost = true;
            },
        });
    }
    catch (err) {
        const fallback = (0, loop_cjs_1.createInitialLoopState)(opts.mode, { autoMode: opts.autoMode ?? false });
        return {
            ok: false,
            state: fallback,
            verifySkipped: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
    const persistOrThrowIfLockLost = (nextState) => {
        if (!isControllerLockHeld()) {
            lockLost = true;
            throw new Error('Controller lock lost during execution (aborting state write fail-closed)');
        }
        return (0, loop_cjs_1.saveDispatchState)(stateFilePath, nextState);
    };
    try {
        const loaded = (0, loop_cjs_1.loadDispatchStateStrict)(stateFilePath);
        if (loaded.status === 'corrupt') {
            const fallback = (0, loop_cjs_1.createInitialLoopState)(opts.mode, { autoMode: opts.autoMode ?? false });
            return { ok: false, state: fallback, verifySkipped: false, error: loaded.error };
        }
        let state;
        const currentConfigSnapshot = {
            verifyCommands: [...cfg.verifyCommands],
            allowEmptyVerify: cfg.allowEmptyVerify,
            maxFixerFiles: cfg.maxFixerFiles,
        };
        if (loaded.status === 'ok') {
            state = loaded.state;
            const snap = state.configSnapshot;
            const snapMismatch = snap !== undefined &&
                (JSON.stringify(snap.verifyCommands) !== JSON.stringify(currentConfigSnapshot.verifyCommands) ||
                    snap.allowEmptyVerify !== currentConfigSnapshot.allowEmptyVerify ||
                    snap.maxFixerFiles !== currentConfigSnapshot.maxFixerFiles);
            if (state.mode !== opts.mode ||
                state.zeroWarning !== cfg.zeroWarning ||
                state.maxRounds !== cfg.maxRounds ||
                state.maxTotalRetries !== cfg.maxTotalRetries ||
                (opts.autoMode !== undefined && opts.autoMode !== state.autoMode) ||
                snapMismatch) {
                const escalated = {
                    ...state,
                    state: 'ESCALATED',
                    escalationReason: `Config/mode mismatch with persisted DISPATCH-STATE.json (state=${state.mode}/${state.zeroWarning}/${state.maxRounds}/${state.maxTotalRetries}/${state.autoMode} vs current=${opts.mode}/${cfg.zeroWarning}/${cfg.maxRounds}/${cfg.maxTotalRetries}/${opts.autoMode ?? state.autoMode}${snapMismatch ? '; verify/fixer config mismatch' : ''})`,
                };
                persistOrThrowIfLockLost(escalated);
                return {
                    ok: false,
                    state: escalated,
                    verifySkipped: escalated.verify_skipped === true || escalated.verifySkipped === true,
                    error: escalated.escalationReason ?? undefined,
                };
            }
            if (!snap) {
                state = { ...state, configSnapshot: currentConfigSnapshot };
            }
        }
        else {
            state = {
                ...(0, loop_cjs_1.createInitialLoopState)(opts.mode, {
                    maxRounds: cfg.maxRounds,
                    zeroWarning: cfg.zeroWarning,
                    maxTotalRetries: cfg.maxTotalRetries,
                    autoMode: opts.autoMode ?? false,
                }),
                configSnapshot: currentConfigSnapshot,
            };
        }
        if (opts.force === true) {
            const forceEntry = {
                timestamp: new Date().toISOString(),
                mode: opts.mode,
                reason: (opts.forceReason && opts.forceReason.trim()) || 'manual-force-cli',
            };
            state = {
                ...state,
                forcedRuns: [...(state.forcedRuns ?? []), forceEntry],
            };
            (0, logbook_cjs_1.appendLogbookEntry)(logbookPath, {
                timestamp: forceEntry.timestamp,
                event: 'force_run',
                phase: node_path_1.default.basename(opts.phaseDir),
                mode: opts.mode,
                state: state.state,
                ...(state.stateSeq !== undefined ? { stateSeq: state.stateSeq } : {}),
                forced: true,
                reason: forceEntry.reason,
            });
        }
        if (state.state === 'IDLE') {
            const initDirtyRes = listGitDirtyRelPaths(opts.repoRoot);
            const initDirty = initDirtyRes.ok ? initDirtyRes.files : [];
            state = {
                ...(0, loop_cjs_1.startLoop)(state),
                roundBaselineDirtyFiles: initDirty,
                expectedDirtyFiles: initDirty,
            };
            state = persistOrThrowIfLockLost(state);
        }
        else if (opts.force === true) {
            state = persistOrThrowIfLockLost(state);
        }
        const probe = opts.hasBinaryOverride ? { available: true, readOnlyAgentSupported: true } : probeOpenCodeReadOnly();
        const initialDirtyProbe = listGitDirtyRelPaths(opts.repoRoot);
        const currentDirtySet = new Set(initialDirtyProbe.ok ? initialDirtyProbe.files : []);
        let roundBaselineDirtyFiles = (state.roundBaselineDirtyFiles ?? []).filter((f) => currentDirtySet.has(f));
        let verifyDirtyFiles = (state.verifyDirtyFiles ?? []).filter((f) => currentDirtySet.has(f));
        let fixerOnlyDirtyFiles = (state.expectedDirtyFiles ?? []).filter((f) => currentDirtySet.has(f) && !roundBaselineDirtyFiles.includes(f) && !verifyDirtyFiles.includes(f));
        let expectedDirtyFiles = [
            ...new Set([...roundBaselineDirtyFiles, ...verifyDirtyFiles, ...fixerOnlyDirtyFiles]),
        ];
        let verifySkipped = state.verify_skipped === true || state.verifySkipped === true;
        while (state.state === 'CHECKING' ||
            state.state === 'REVISING' ||
            state.state === 'FAILED') {
            if (!isControllerLockHeld()) {
                lockLost = true;
                throw new Error('Controller lock lost during execution (aborting loop fail-closed)');
            }
            if (state.state === 'FAILED') {
                if (state.failedStep === 'REVISING' && node_fs_1.default.existsSync(node_path_1.default.join(snapshotDir, 'manifest.json'))) {
                    const relStatePath = node_path_1.default.relative(opts.repoRoot, stateFilePath);
                    const restored = (0, verify_cjs_1.restoreFromSnapshotDir)(opts.repoRoot, snapshotDir, {
                        excludeRelPaths: [relStatePath],
                    });
                    if (!restored.ok) {
                        state = {
                            ...state,
                            state: 'ESCALATED',
                            escalationReason: 'Snapshot restore failed before write-role retry (fail-closed)',
                        };
                        state = persistOrThrowIfLockLost(state);
                        break;
                    }
                }
                state = (0, loop_cjs_1.retryFailedStep)(state, state.failedStep ?? 'CHECKING');
                state = persistOrThrowIfLockLost(state);
                if (state.state === 'ESCALATED')
                    break;
            }
            if (state.state === 'CHECKING') {
                const beforeVerifyRes = listGitDirtyRelPaths(opts.repoRoot);
                if (!beforeVerifyRes.ok) {
                    state = {
                        ...state,
                        state: 'ESCALATED',
                        escalationReason: `Pre-verify git status probe failed: ${beforeVerifyRes.error}`,
                    };
                    state = persistOrThrowIfLockLost(state);
                    break;
                }
                const beforeVerifyDirty = new Set(beforeVerifyRes.files);
                // Reset per-round baseline against live git status (dropping committed/deleted files)
                roundBaselineDirtyFiles = beforeVerifyRes.files.filter((f) => !fixerOnlyDirtyFiles.includes(f) && !verifyDirtyFiles.includes(f));
                fixerOnlyDirtyFiles = fixerOnlyDirtyFiles.filter((f) => beforeVerifyDirty.has(f));
                verifyDirtyFiles = verifyDirtyFiles.filter((f) => beforeVerifyDirty.has(f));
                expectedDirtyFiles = [
                    ...new Set([...roundBaselineDirtyFiles, ...verifyDirtyFiles, ...fixerOnlyDirtyFiles]),
                ];
                const verifyRes = await (0, verify_cjs_1.runVerifyCommandsAsync)(opts.repoRoot, cfg.verifyCommands, {
                    timeoutMs: cfg.verifyTimeoutMs,
                    allowEmpty: cfg.allowEmptyVerify,
                });
                if (!isControllerLockHeld()) {
                    lockLost = true;
                    throw new Error('Controller lock lost during verify execution (aborting fail-closed)');
                }
                if (verifyRes.skipped) {
                    verifySkipped = true;
                    state = { ...state, verifySkipped: true, verify_skipped: true };
                    state = persistOrThrowIfLockLost(state);
                }
                const afterVerifyRes = listGitDirtyRelPaths(opts.repoRoot);
                if (!afterVerifyRes.ok) {
                    state = {
                        ...state,
                        state: 'ESCALATED',
                        escalationReason: `Post-verify git status probe failed: ${afterVerifyRes.error}`,
                    };
                    state = persistOrThrowIfLockLost(state);
                    break;
                }
                const verifyCreatedDirty = afterVerifyRes.files.filter((f) => !beforeVerifyDirty.has(f));
                if (verifyCreatedDirty.length > 0) {
                    verifyDirtyFiles = [...new Set([...verifyDirtyFiles, ...verifyCreatedDirty])];
                    expectedDirtyFiles = [
                        ...new Set([...roundBaselineDirtyFiles, ...verifyDirtyFiles, ...fixerOnlyDirtyFiles]),
                    ];
                }
                const checkRole = opts.mode === 'plan-check' ? 'check' : 'code-review';
                const checkOutcome = await executeDispatchRole({
                    repoRoot: opts.repoRoot,
                    phaseDir: opts.phaseDir,
                    stateFilePath,
                    role: checkRole,
                    config: cfg,
                    force: opts.force,
                    openFindings: state.activeFindings,
                    expectedDirtyFiles,
                    readOnlyAgentSupported: probe.readOnlyAgentSupported,
                    snapshotDir,
                    ...(opts.asyncSpawn ? { asyncSpawn: opts.asyncSpawn } : {}),
                    ...(opts.isolationOverride ? { isolationOverride: opts.isolationOverride } : {}),
                    ...(opts.allowNonWorktreeForTest ? { allowNonWorktreeForTest: opts.allowNonWorktreeForTest } : {}),
                    ...(opts.hasBinaryOverride ? { hasBinaryOverride: opts.hasBinaryOverride } : {}),
                });
                if (!isControllerLockHeld()) {
                    lockLost = true;
                    throw new Error('Controller lock lost during check role (aborting fail-closed)');
                }
                if (checkOutcome.sessionId) {
                    state = {
                        ...state,
                        opencodeSessions: [
                            ...(state.opencodeSessions ?? []),
                            {
                                round: state.iteration,
                                role: checkRole,
                                sessionId: checkOutcome.sessionId,
                                timestamp: new Date().toISOString(),
                            },
                        ],
                    };
                }
                if (checkOutcome.guardViolation) {
                    state = (0, loop_cjs_1.recordAuditViolation)(state, [checkOutcome.guardViolation]);
                    state = persistOrThrowIfLockLost(state);
                    break;
                }
                let effectiveStatus = checkOutcome.dispatchStatus;
                let parsedFindings = [];
                if (effectiveStatus.kind === 'ok') {
                    const parsedCheck = (0, contract_cjs_1.parseCheckOutput)(opts.mode, checkOutcome.rawOutput);
                    if (!parsedCheck.ok) {
                        effectiveStatus = {
                            kind: 'dispatch_failed',
                            slug: 'opencode',
                            reason: parsedCheck.reason,
                            detail: parsedCheck.detail,
                        };
                    }
                    else {
                        parsedFindings = parsedCheck.findings;
                    }
                }
                state = (0, loop_cjs_1.recordCheckOutcome)(state, effectiveStatus);
                state = persistOrThrowIfLockLost(state);
                if (state.state === 'FAILED' || state.state === 'ESCALATED')
                    continue;
                let combined = parsedFindings;
                if (opts.mode === 'code-review') {
                    const hist = (0, contract_cjs_1.loadOpenFindingsWithHistory)(opts.phaseDir, { includeCurrentReview: false });
                    if (!hist.ok) {
                        state = {
                            ...state,
                            state: 'ESCALATED',
                            escalationReason: `Review history ledger load failed: ${hist.error}`,
                        };
                        state = persistOrThrowIfLockLost(state);
                        break;
                    }
                    combined = (0, contract_cjs_1.deduplicateCrossFormatFindings)(parsedFindings, hist.findings);
                }
                const verified = combined.map((f) => (0, contract_cjs_1.verifyFindingEvidence)(f, opts.mode === 'code-review' ? { repoRoot: opts.repoRoot } : { phaseDir: opts.phaseDir }));
                const withVerify = [...verified, ...verifyRes.findings];
                let openConflicts = 0;
                const reviewsPath = node_path_1.default.join(opts.phaseDir, 'REVIEWS.md');
                if (node_fs_1.default.existsSync(reviewsPath)) {
                    try {
                        openConflicts = (0, loop_cjs_1.countOpenConflictsInSlot)(node_fs_1.default.readFileSync(reviewsPath, 'utf8'));
                    }
                    catch (err) {
                        state = {
                            ...state,
                            state: 'ESCALATED',
                            escalationReason: `Failed to read REVIEWS.md conflict slot: ${err instanceof Error ? err.message : String(err)}`,
                        };
                        state = persistOrThrowIfLockLost(state);
                        break;
                    }
                }
                state = {
                    ...(0, loop_cjs_1.evaluateRound)(state, withVerify, {
                        openConflictsInSlot: openConflicts,
                        ...(opts.mode === 'code-review'
                            ? { fixerDiffFiles: fixerOnlyDirtyFiles }
                            : { planDiffFiles: fixerOnlyDirtyFiles }),
                    }),
                    verifySkipped,
                    verify_skipped: verifySkipped,
                    roundBaselineDirtyFiles,
                    verifyDirtyFiles,
                    expectedDirtyFiles,
                };
                state = persistOrThrowIfLockLost(state);
                const lbEvent = state.state === 'CONVERGED'
                    ? 'converged'
                    : state.state === 'ESCALATED'
                        ? 'escalated'
                        : 'round_complete';
                (0, logbook_cjs_1.appendLogbookEntry)(logbookPath, {
                    timestamp: new Date().toISOString(),
                    event: lbEvent,
                    phase: node_path_1.default.basename(opts.phaseDir),
                    mode: opts.mode,
                    state: state.state,
                    ...(state.stateSeq !== undefined ? { stateSeq: state.stateSeq } : {}),
                    ...(state.escalationReason ? { reason: state.escalationReason } : {}),
                });
                continue;
            }
            if (state.state === 'REVISING') {
                const writeRole = opts.mode === 'plan-check' ? 'revise' : 'code-fixer';
                const writeOutcome = await executeDispatchRole({
                    repoRoot: opts.repoRoot,
                    phaseDir: opts.phaseDir,
                    stateFilePath,
                    role: writeRole,
                    config: cfg,
                    force: opts.force,
                    openFindings: state.activeFindings,
                    expectedDirtyFiles,
                    snapshotDir,
                    ...(opts.asyncSpawn ? { asyncSpawn: opts.asyncSpawn } : {}),
                    ...(opts.isolationOverride ? { isolationOverride: opts.isolationOverride } : {}),
                    ...(opts.allowNonWorktreeForTest ? { allowNonWorktreeForTest: opts.allowNonWorktreeForTest } : {}),
                    ...(opts.hasBinaryOverride ? { hasBinaryOverride: opts.hasBinaryOverride } : {}),
                });
                if (!isControllerLockHeld()) {
                    lockLost = true;
                    throw new Error('Controller lock lost during write role (aborting fail-closed)');
                }
                if (writeOutcome.sessionId) {
                    state = {
                        ...state,
                        opencodeSessions: [
                            ...(state.opencodeSessions ?? []),
                            {
                                round: state.iteration,
                                role: writeRole,
                                sessionId: writeOutcome.sessionId,
                                timestamp: new Date().toISOString(),
                            },
                        ],
                    };
                }
                if (writeOutcome.guardViolation) {
                    state = (0, loop_cjs_1.recordAuditViolation)(state, [writeOutcome.guardViolation]);
                    state = persistOrThrowIfLockLost(state);
                    break;
                }
                const conflict = parseRevisionConflictFromOutput(writeOutcome.rawOutput);
                if (conflict) {
                    const reviewsPath = node_path_1.default.join(opts.phaseDir, 'REVIEWS.md');
                    const existing = node_fs_1.default.existsSync(reviewsPath) ? node_fs_1.default.readFileSync(reviewsPath, 'utf8') : '';
                    node_fs_1.default.writeFileSync(reviewsPath, (0, loop_cjs_1.upsertConflictSlot)(existing, conflict), 'utf8');
                    state = (0, loop_cjs_1.recordRevisionOutcome)(state, { kind: 'conflict', conflict });
                    state = persistOrThrowIfLockLost(state);
                    break;
                }
                if (writeOutcome.dispatchStatus.kind === 'dispatch_failed') {
                    state = (0, loop_cjs_1.recordRevisionOutcome)(state, {
                        kind: 'failed',
                        status: writeOutcome.dispatchStatus,
                    });
                }
                else {
                    expectedDirtyFiles = [
                        ...new Set([...roundBaselineDirtyFiles, ...verifyDirtyFiles, ...fixerOnlyDirtyFiles, ...writeOutcome.touchedFiles]),
                    ];
                    fixerOnlyDirtyFiles = [...new Set([...fixerOnlyDirtyFiles, ...writeOutcome.touchedFiles])];
                    state = {
                        ...(0, loop_cjs_1.recordRevisionOutcome)(state, { kind: 'revised' }),
                        roundBaselineDirtyFiles,
                        verifyDirtyFiles,
                        expectedDirtyFiles,
                    };
                }
                state = persistOrThrowIfLockLost(state);
            }
        }
        return {
            ok: state.state === 'CONVERGED' || state.state === 'ESCALATED_PROCEEDED',
            state,
            verifySkipped,
        };
    }
    catch (err) {
        if (lockLost) {
            return {
                ok: false,
                state: (0, loop_cjs_1.createInitialLoopState)(opts.mode, { autoMode: opts.autoMode ?? false }),
                verifySkipped: false,
                error: err instanceof Error ? err.message : String(err),
            };
        }
        throw err;
    }
    finally {
        releaseLock();
    }
}
