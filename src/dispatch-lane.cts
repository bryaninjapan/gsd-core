import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import configLoader from './config-loader.cjs';
import { resolveProjectContext } from './project-context.cjs';
import scanPhasePlans from './plan-scan.cjs';
import {
  deduplicateCrossFormatFindings,
  loadOpenFindingsWithHistory,
  mapLaneOutcomeToDispatchStatus,
  parseCurrentReviewFindings,
  parsePlanIssuesToFindings,
  verifyFindingEvidence,
  type DispatchStatus,
  type LaneExecOutcome,
  type NormalizedFinding,
} from './dispatch-contract.cjs';
import {
  countOpenConflictsInSlot,
  createInitialLoopState,
  evaluateRound,
  loadDispatchState,
  recordAuditViolation,
  recordCheckOutcome,
  recordRevisionOutcome,
  retryFailedStep,
  saveDispatchState,
  startLoop,
  upsertConflictSlot,
  type DispatchLoopState,
  type LoopMode,
  type RevisionConflict,
} from './dispatch-loop.cjs';
import {
  auditWriteRoleRound,
  detectPublicApiChanges,
  prepareWriteRoleGuard,
  restoreFromSnapshotDir,
  revertWriteRoleGuard,
  runVerifyCommands,
  type WriteRoleGuard,
} from './dispatch-verify.cjs';
import { REVIEWER_LANES } from './review-lane-descriptor.cjs';
import { applyPromptOverride, refuseIfOverCap, resolveLanePlan } from './review-lane-invocation.cjs';
import { runLane, type LaneRunResult, type RunnerDeps, type SpawnOutcome } from './review-lane-runner.cjs';

export type DispatchRole = 'check' | 'revise' | 'code-review' | 'code-fixer';

export const DEFAULT_IDLE_TIMEOUT_MS = 90_000;
export const DEFAULT_IDLE_POLL_MS = 2_000;
export const DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS = 300_000;
const PROBE_TIMEOUT_MS = 10_000;
const KILL_TREE_TIMEOUT_MS = 5_000;
const MAX_PROMPT_SOURCE_BYTES = 32_768;

export interface AsyncSpawnResult extends SpawnOutcome {
  readonly idleTimedOut: boolean;
}

export type AsyncSpawnFn = (
  binary: string,
  argv: readonly string[],
  opts: {
    readonly cwd: string;
    readonly input?: string;
    readonly idleTimeoutMs?: number;
    readonly pollIntervalMs?: number;
    readonly totalTimeoutMs?: number;
    readonly env?: Readonly<Record<string, string>>;
  },
) => Promise<AsyncSpawnResult>;

export interface OpenCodeReadOnlyProbe {
  readonly available: boolean;
  readonly readOnlyAgentSupported: boolean;
  readonly version?: string;
  readonly detail: string;
}

export interface IsolationResolution {
  readonly ok: boolean;
  readonly mode: 'none' | 'harness-worktree' | 'orchestrator-worktree' | 'unknown';
  readonly reason?: string;
}

export interface DispatchLoopRuntimeConfig {
  readonly enabled: boolean;
  readonly zeroWarning: boolean;
  readonly maxRounds: number;
  readonly maxFixerFiles: number;
  readonly maxTotalRetries: number;
  readonly verifyCommands: readonly string[];
  readonly verifyTimeoutMs: number;
  readonly allowEmptyVerify: boolean;
  readonly idleTimeoutMs: number;
  readonly totalTimeoutMs: number;
  readonly model?: string;
}

function readNum(val: unknown, fallback: number, min: number): number {
  return typeof val === 'number' && Number.isFinite(val) && val >= min ? val : fallback;
}

/** Read `workflow.dispatch_loop.*` and `review.timeouts.opencode` via `config-loader.cts`. */
export function readDispatchLoopConfig(repoRoot: string): DispatchLoopRuntimeConfig {
  let raw: Record<string, unknown> = {};
  try {
    raw = configLoader.loadConfig(resolveProjectContext(repoRoot), { persist: false });
  } catch {
    raw = {};
  }
  const workflow = (raw.workflow && typeof raw.workflow === 'object' ? raw.workflow : {}) as Record<string, unknown>;
  const dlSource =
    raw.dispatch_loop && typeof raw.dispatch_loop === 'object'
      ? raw.dispatch_loop
      : workflow.dispatch_loop;
  const dl = (dlSource && typeof dlSource === 'object' ? dlSource : {}) as Record<string, unknown>;
  const review = (raw.review && typeof raw.review === 'object' ? raw.review : {}) as Record<string, unknown>;
  const timeouts = (
    review.timeouts && typeof review.timeouts === 'object' ? review.timeouts : {}
  ) as Record<string, unknown>;
  const models = (review.models && typeof review.models === 'object' ? review.models : {}) as Record<string, unknown>;

  const verifyCommands = Array.isArray(dl.verify_commands)
    ? dl.verify_commands.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
    : [];

  return {
    enabled: dl.enabled === true,
    zeroWarning: dl.zero_warning === true,
    maxRounds: readNum(dl.max_rounds, 3, 1),
    maxFixerFiles: readNum(dl.max_fixer_files, 5, 1),
    maxTotalRetries: readNum(dl.max_total_retries, 2, 0),
    verifyCommands,
    verifyTimeoutMs: readNum(dl.verify_timeout_ms, 120_000, 100),
    allowEmptyVerify: dl.allow_empty_verify === true,
    idleTimeoutMs: readNum(dl.idle_timeout_ms, DEFAULT_IDLE_TIMEOUT_MS, 50),
    totalTimeoutMs: readNum(timeouts.opencode, DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS, 100),
    ...(typeof models.opencode === 'string' && models.opencode.trim() ? { model: models.opencode.trim() } : {}),
  };
}

/** Probe installed `opencode` binary and `--agent plan` read-only capability. */
export function probeOpenCodeReadOnly(binary = 'opencode'): OpenCodeReadOnlyProbe {
  const ver = spawnSync(binary, ['--version'], {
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
  const agents = spawnSync(binary, ['agent', 'list'], {
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
    maxBuffer: 256 * 1024,
  });
  const listOut = `${agents.stdout ?? ''}\n${agents.stderr ?? ''}`;
  const hasPlanAgent = (agents.status ?? 1) === 0 && /\bplan\b/i.test(listOut);
  return {
    available: true,
    readOnlyAgentSupported: hasPlanAgent,
    version: (ver.stdout ?? '').trim(),
    detail: hasPlanAgent ? 'opencode --agent plan detected' : 'opencode available; --agent plan not confirmed',
  };
}

function killProcessTree(pid: number | undefined, fallbackKill: () => void): void {
  if (typeof pid !== 'number' || pid <= 0) {
    fallbackKill();
    return;
  }
  if (process.platform === 'win32') {
    const tk = spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], {
      encoding: 'utf8',
      timeout: KILL_TREE_TIMEOUT_MS,
    });
    if ((tk.status ?? 1) !== 0) {
      fallbackKill();
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    fallbackKill();
  }
}

/**
 * Cross-platform async `spawn` with idle-output watchdog (polling stdout/stderr byte growth)
 * and total per-dispatch timeout, killing child process trees on Windows and POSIX.
 */
export function createAsyncWatchdogSpawn(
  defaults: {
    readonly idleTimeoutMs?: number;
    readonly pollIntervalMs?: number;
    readonly totalTimeoutMs?: number;
  } = {},
): AsyncSpawnFn {
  return (binary, argv, opts) =>
    new Promise((resolve) => {
      const idleTimeoutMs = opts.idleTimeoutMs ?? defaults.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
      const pollIntervalMs = opts.pollIntervalMs ?? defaults.pollIntervalMs ?? DEFAULT_IDLE_POLL_MS;
      const totalTimeoutMs = opts.totalTimeoutMs ?? defaults.totalTimeoutMs ?? DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS;

      const child = spawn(binary, [...argv], {
        cwd: opts.cwd,
        env: opts.env ? { ...process.env, ...opts.env } : process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        shell: process.platform === 'win32' && binary !== process.execPath,
      });

      let stdout = '';
      let stderr = '';
      let totalBytes = 0;
      let lastActivityAt = Date.now();
      let settled = false;
      let idleTimedOut = false;
      let totalTimedOut = false;

      const finish = (status: number | null, errorCode?: string): void => {
        if (settled) return;
        settled = true;
        clearInterval(pollTimer);
        clearTimeout(totalTimer);
        resolve({
          status,
          stdout,
          stderr,
          idleTimedOut,
          ...(errorCode ? { errorCode } : {}),
        });
      };

      const terminateChild = (isIdle: boolean): void => {
        if (settled) return;
        if (isIdle) idleTimedOut = true;
        else totalTimedOut = true;
        killProcessTree(child.pid, () => {
          try {
            child.kill('SIGKILL');
          } catch {
            /* ignore already exited */
          }
        });
      };

      const pollTimer = setInterval(() => {
        if (Date.now() - lastActivityAt >= idleTimeoutMs) {
          terminateChild(true);
        }
      }, Math.min(pollIntervalMs, Math.max(20, Math.floor(idleTimeoutMs / 2))));

      const totalTimer = setTimeout(() => {
        terminateChild(false);
      }, totalTimeoutMs);

      child.stdout?.on('data', (chunk: Buffer | string) => {
        const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        stdout += str;
        totalBytes += Buffer.byteLength(str);
        lastActivityAt = Date.now();
      });

      child.stderr?.on('data', (chunk: Buffer | string) => {
        const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        stderr += str;
        totalBytes += Buffer.byteLength(str);
        lastActivityAt = Date.now();
      });

      child.on('error', (err: NodeJS.ErrnoException) => {
        finish(null, err.code ?? 'SPAWN_ERROR');
      });

      child.on('close', (code) => {
        if (idleTimedOut || totalTimedOut) {
          finish(code, 'ETIMEDOUT');
        } else {
          finish(code);
        }
      });

      if (opts.input !== undefined && child.stdin) {
        child.stdin.write(opts.input);
        child.stdin.end();
      } else if (child.stdin) {
        child.stdin.end();
      }
      void totalBytes;
    });
}

/** Assemble role-specific prompt from `gsd-core/agents/gsd-*.md` and `references/revision-loop.md`. */
export function assembleRolePrompt(opts: {
  readonly repoRoot: string;
  readonly phaseDir: string;
  readonly role: DispatchRole;
  readonly zeroWarning: boolean;
  readonly openFindings: readonly NormalizedFinding[];
  readonly extraInstructions?: string;
}): string {
  const agentFileMap: Record<DispatchRole, string> = {
    check: 'gsd-plan-checker.md',
    revise: 'gsd-planner.md',
    'code-review': 'gsd-code-reviewer.md',
    'code-fixer': 'gsd-code-fixer.md',
  };
  const readBounded = (absPath: string): string => {
    try {
      const buf = fs.readFileSync(absPath);
      return buf.subarray(0, MAX_PROMPT_SOURCE_BYTES).toString('utf8');
    } catch {
      return '';
    }
  };
  const agentPrompt = readBounded(path.join(opts.repoRoot, 'agents', agentFileMap[opts.role]));
  const revLoopRef = readBounded(path.join(opts.repoRoot, 'gsd-core', 'references', 'revision-loop.md'));
  const findingsBlock = opts.openFindings
    .map((f) => `- [${f.severity}] ${f.id}: ${f.description}${f.evidenceFile ? ` (${f.evidenceFile}:${f.evidenceLine ?? 1})` : ''}`)
    .join('\n');

  const parts = [
    `# Dispatch Role: ${opts.role}`,
    `Phase directory: ${opts.phaseDir}`,
    agentPrompt ? `## Agent Specification\n${agentPrompt}` : '',
    revLoopRef ? `## Revision Loop Reference\n${revLoopRef}` : '',
    findingsBlock ? `## Open Findings\n${findingsBlock}` : '',
    opts.zeroWarning && (opts.role === 'revise' || opts.role === 'code-fixer')
      ? '## Strict Zero-Warning Rule\n`zero_warning: true` is active. Do NOT use "explain why acceptable" to skip any WARNING or BLOCKER. Fix every open BLOCKER and WARNING.'
      : '',
    opts.extraInstructions ? `## Additional Instructions\n${opts.extraInstructions}` : '',
  ].filter(Boolean);

  return `${parts.join('\n\n')}\n`;
}

/** Resolve `dispatch-isolation` fail-closed: `unknown` or resolver failure aborts. */
export function resolveDispatchIsolationOrAbort(
  repoRoot: string,
  override?: () => IsolationResolution,
): IsolationResolution {
  if (override) {
    const res = override();
    if (!res.ok || res.mode === 'unknown') {
      return { ok: false, mode: 'unknown', reason: res.reason ?? 'isolation mode unknown (fail-closed)' };
    }
    return res;
  }
  const selfToolsPath = path.resolve(__dirname, '..', 'gsd-tools.cjs');
  const repoToolsPath = path.join(repoRoot, 'gsd-core', 'bin', 'gsd-tools.cjs');
  const toolsPath = fs.existsSync(selfToolsPath) ? selfToolsPath : repoToolsPath;
  if (!fs.existsSync(toolsPath)) {
    return { ok: false, mode: 'unknown', reason: `gsd-tools.cjs not found at ${toolsPath}` };
  }
  const res = spawnSync(
    process.execPath,
    [toolsPath, 'query', 'inspect-dispatch-isolation', '--json'],
    { cwd: repoRoot, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS, maxBuffer: 512 * 1024 },
  );
  if (res.error || res.status !== 0) {
    return {
      ok: false,
      mode: 'unknown',
      reason: `dispatch-isolation query failed: ${res.error ? res.error.message : res.stderr}`,
    };
  }
  try {
    const parsed = JSON.parse((res.stdout ?? '').trim()) as { isolation?: string };
    const mode = parsed.isolation;
    if (mode === 'none' || mode === 'harness-worktree' || mode === 'orchestrator-worktree') {
      return { ok: true, mode };
    }
    return { ok: false, mode: 'unknown', reason: `Unsupported or unknown dispatch-isolation: ${String(mode)}` };
  } catch (err) {
    return {
      ok: false,
      mode: 'unknown',
      reason: `Invalid dispatch-isolation JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function collectPhasePlanFiles(repoRoot: string, phaseDir: string): string[] {
  try {
    return scanPhasePlans(phaseDir).planFiles.map((f: string) =>
      path.relative(repoRoot, path.join(phaseDir, f)).replace(/\\/g, '/'),
    );
  } catch {
    return [];
  }
}

function collectExtraProtectedPaths(
  repoRoot: string,
  phaseDir: string,
  stateFilePath: string,
  role: DispatchRole,
): string[] {
  const extra: string[] = [];
  const stateRel = path.relative(repoRoot, stateFilePath).replace(/\\/g, '/');
  if (!stateRel.startsWith('..')) extra.push(stateRel);
  try {
    const scanned = scanPhasePlans(phaseDir);
    const targets = role === 'revise' ? scanned.summaryFiles : [...scanned.planFiles, ...scanned.summaryFiles];
    for (const f of targets) {
      const rel = path.relative(repoRoot, path.join(phaseDir, f)).replace(/\\/g, '/');
      if (!rel.startsWith('..')) extra.push(rel);
    }
  } catch {
    /* ignore missing phaseDir */
  }
  return extra;
}

export interface ExecuteRoleOptions {
  readonly repoRoot: string;
  readonly phaseDir: string;
  readonly stateFilePath: string;
  readonly role: DispatchRole;
  readonly config: DispatchLoopRuntimeConfig;
  readonly openFindings: readonly NormalizedFinding[];
  readonly expectedDirtyFiles?: readonly string[];
  readonly readOnlyAgentSupported?: boolean;
  readonly asyncSpawn?: AsyncSpawnFn;
  readonly isolationOverride?: () => IsolationResolution;
  readonly hasBinaryOverride?: (name: string) => boolean;
}

export interface ExecuteRoleOutcome {
  readonly dispatchStatus: DispatchStatus;
  readonly rawOutput: string;
  readonly touchedFiles: readonly string[];
  readonly guardViolation?: string;
}

/**
 * Execute a single OpenCode role (`check`, `revise`, `code-review`, `code-fixer`)
 * with `resolveLanePlan` + `applyPromptOverride` + `refuseIfOverCap` + async idle watchdog +
 * `dispatch-isolation` + pre/post `prepareWriteRoleGuard` / `auditWriteRoleRound`.
 */
export async function executeDispatchRole(opts: ExecuteRoleOptions): Promise<ExecuteRoleOutcome> {
  const iso = resolveDispatchIsolationOrAbort(opts.repoRoot, opts.isolationOverride);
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
  const snapshotDir = path.join(opts.repoRoot, '.planning', '.dispatch-snapshots');
  const extraProtectedPaths = collectExtraProtectedPaths(opts.repoRoot, opts.phaseDir, opts.stateFilePath, opts.role);

  let allowedPaths: string[] = [];
  let maxFixerFiles = 0;
  if (!isReadOnly) {
    if (opts.role === 'revise') {
      allowedPaths = collectPhasePlanFiles(opts.repoRoot, opts.phaseDir);
      maxFixerFiles = Math.max(1, allowedPaths.length);
    } else {
      allowedPaths = [
        ...new Set(
          opts.openFindings
            .map((f) => f.evidenceFile)
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0),
        ),
      ];
      maxFixerFiles = opts.config.maxFixerFiles;
    }
  }

  const guardPrep = prepareWriteRoleGuard(opts.repoRoot, {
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

  const openCodeLane = REVIEWER_LANES.find((l) => l.slug === 'opencode');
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

  const promptText = assembleRolePrompt({
    repoRoot: opts.repoRoot,
    phaseDir: opts.phaseDir,
    role: opts.role,
    zeroWarning: opts.config.zeroWarning,
    openFindings: opts.openFindings,
  });
  const promptPath = path.join(snapshotDir, `prompt-${opts.role}.md`);
  fs.mkdirSync(snapshotDir, { recursive: true });
  fs.writeFileSync(promptPath, promptText, 'utf8');

  const configGet = (key: string): unknown => {
    if (key === 'review.models.opencode' && opts.config.model) return opts.config.model;
    if (key === 'review.timeouts.opencode') return opts.config.totalTimeoutMs;
    return undefined;
  };
  const resolved = resolveLanePlan({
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

  const capCheck = refuseIfOverCap({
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

  let planWithPrompt = applyPromptOverride(resolved.plan, promptPath, opts.repoRoot);
  if (isReadOnly && opts.readOnlyAgentSupported && planWithPrompt.transport === 'spawn') {
    const argv = [...planWithPrompt.argv];
    if (argv[0] === 'run') {
      planWithPrompt = { ...planWithPrompt, argv: ['run', '--agent', 'plan', ...argv.slice(1)] };
    } else {
      planWithPrompt = { ...planWithPrompt, argv: ['--agent', 'plan', ...argv] };
    }
  }

  const asyncSpawn =
    opts.asyncSpawn ??
    createAsyncWatchdogSpawn({
      idleTimeoutMs: opts.config.idleTimeoutMs,
      totalTimeoutMs: opts.config.totalTimeoutMs,
    });

  let captured: AsyncSpawnResult = { status: 1, stdout: '', stderr: 'not run', idleTimedOut: false };
  if (planWithPrompt.transport === 'spawn') {
    captured = await asyncSpawn(planWithPrompt.binary, planWithPrompt.argv, {
      cwd: opts.repoRoot,
      input: promptText,
      idleTimeoutMs: opts.config.idleTimeoutMs,
      totalTimeoutMs: opts.config.totalTimeoutMs,
    });
  }

  const deps: RunnerDeps = {
    spawn: () => ({
      status: captured.status,
      stdout: captured.stdout,
      stderr: captured.stderr,
      ...(captured.errorCode ? { errorCode: captured.errorCode } : {}),
    }),
    httpJson: () => Promise.resolve({ ok: false, status: 0, body: '', error: 'http disabled in dispatch-lane' }),
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    writeFile: (p, content) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content, 'utf8');
    },
    exists: (p) => fs.existsSync(p),
    readPlanBounded: (p, maxBytes) => {
      try {
        return fs.readFileSync(p).subarray(0, maxBytes).toString('utf8');
      } catch {
        return null;
      }
    },
    hasBinary: opts.hasBinaryOverride ?? (() => true),
    configGet,
    homeDir: os.homedir(),
    warn: () => {},
  };

  const laneResult = await runLane(planWithPrompt, deps, {
    repoRoot: opts.repoRoot,
    explicitlyRequested: true,
  });

  const extractedOutput =
    !laneResult.stubbed && laneResult.reviewPath && fs.existsSync(laneResult.reviewPath)
      ? fs.readFileSync(laneResult.reviewPath, 'utf8')
      : captured.stdout;

  const execOutcome: LaneExecOutcome = {
    ...(captured.status !== null ? { status: captured.status } : {}),
    ...(captured.errorCode ? { errorCode: captured.errorCode } : {}),
    idleTimedOut: captured.idleTimedOut,
    reviewText: extractedOutput,
  };
  const dispatchStatus = mapLaneOutcomeToDispatchStatus(laneResult, execOutcome);

  const audit = auditWriteRoleRound(guardPrep.guard);
  if (!audit.ok) {
    return {
      dispatchStatus: {
        kind: 'dispatch_failed',
        slug: 'opencode',
        reason: 'unavailable',
        detail: `Write-role guard violation: ${audit.violations.join('; ')}`,
      },
      rawOutput: extractedOutput,
      touchedFiles: audit.touchedFiles,
      guardViolation: audit.violations.join('; '),
    };
  }

  if (!isReadOnly && dispatchStatus.kind === 'dispatch_failed') {
    revertWriteRoleGuard(guardPrep.guard);
    return {
      dispatchStatus,
      rawOutput: extractedOutput,
      touchedFiles: [],
    };
  }

  if (!isReadOnly && opts.role === 'code-fixer') {
    const allowedApiFiles = opts.openFindings
      .filter((f) => f.severity === 'critical' && typeof f.evidenceFile === 'string')
      .map((f) => f.evidenceFile as string);
    const apiAudit = detectPublicApiChanges(opts.repoRoot, guardPrep.guard.gitBefore, audit.touchedFiles, allowedApiFiles);
    if (apiAudit.violated) {
      revertWriteRoleGuard(guardPrep.guard);
      return {
        dispatchStatus: {
          kind: 'dispatch_failed',
          slug: 'opencode',
          reason: 'unavailable',
          detail: `Unrequested public API export change in: ${apiAudit.unauthorizedApiFiles.join(', ')}`,
        },
        rawOutput: extractedOutput,
        touchedFiles: [],
        guardViolation: `Public API modified: ${apiAudit.unauthorizedApiFiles.join(', ')}`,
      };
    }
  }

  return {
    dispatchStatus,
    rawOutput: extractedOutput,
    touchedFiles: audit.touchedFiles,
  };
}

export interface ControllerOptions {
  readonly repoRoot: string;
  readonly phaseDir: string;
  readonly mode: LoopMode;
  readonly autoMode?: boolean;
  readonly asyncSpawn?: AsyncSpawnFn;
  readonly isolationOverride?: () => IsolationResolution;
  readonly hasBinaryOverride?: (name: string) => boolean;
}

export interface ControllerResult {
  readonly ok: boolean;
  readonly state: DispatchLoopState;
  readonly verifySkipped: boolean;
  readonly error?: string;
}

function parseRevisionConflictFromOutput(rawOutput: string): RevisionConflict | null {
  const line = rawOutput
    .replace(/\r\n|\r/g, '\n')
    .split('\n')
    .find((l) => l.includes('REVISION_CONFLICT') && l.includes('required_property:'));
  if (!line) return null;
  const segments = line.split('required_property:');
  const head = segments[0] ?? '';
  const tail = segments[1] ?? '';
  const headerMatch = /REVISION_CONFLICT\s+([^/\s]+)\/([^\s—-]+)/.exec(head);
  if (!headerMatch) return null;
  const parts = tail.split('conflicts with:');
  const requiredProperty = (parts[0] ?? '').trim();
  const restParts = (parts[1] ?? '').split('alternatives:');
  const conflictsWith = (restParts[0] ?? '').trim();
  const alternatives = (restParts[1] ?? '').trim();
  if (!requiredProperty || !conflictsWith) return null;
  return {
    dimension: headerMatch[1].trim(),
    target: headerMatch[2].trim(),
    requiredProperty,
    conflictsWith,
    alternatives,
  };
}

/**
 * Full Phase 3 loop controller orchestrating:
 * audit/restore -> read config -> runVerifyCommands -> load/dedup/verify/track findings ->
 * evaluateRound -> write-role dispatch -> auditWriteRoleRound -> state persistence.
 */
export async function runDispatchLoopController(opts: ControllerOptions): Promise<ControllerResult> {
  const cfg = readDispatchLoopConfig(opts.repoRoot);
  const stateFilePath = path.join(opts.phaseDir, 'DISPATCH-STATE.json');
  const snapshotDir = path.join(opts.repoRoot, '.planning', '.dispatch-snapshots');

  if (cfg.verifyCommands.length === 0 && !cfg.allowEmptyVerify) {
    const initial = createInitialLoopState(opts.mode, {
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

  let state =
    loadDispatchState(stateFilePath) ??
    createInitialLoopState(opts.mode, {
      maxRounds: cfg.maxRounds,
      zeroWarning: cfg.zeroWarning,
      maxTotalRetries: cfg.maxTotalRetries,
      autoMode: opts.autoMode ?? false,
    });

  if (state.state === 'IDLE') {
    state = startLoop(state);
    saveDispatchState(stateFilePath, state);
  }

  const probe = opts.hasBinaryOverride ? { available: true, readOnlyAgentSupported: false } : probeOpenCodeReadOnly();
  let expectedDirtyFiles: string[] = [...(state.expectedDirtyFiles ?? [])];
  let verifySkipped = state.verifySkipped === true;

  while (
    state.state === 'CHECKING' ||
    state.state === 'REVISING' ||
    state.state === 'FAILED'
  ) {
    if (state.state === 'FAILED') {
      if (state.failedStep === 'REVISING' && fs.existsSync(path.join(snapshotDir, 'manifest.json'))) {
        restoreFromSnapshotDir(opts.repoRoot, snapshotDir);
      }
      state = retryFailedStep(state, state.failedStep ?? 'CHECKING');
      saveDispatchState(stateFilePath, state);
      if (state.state === 'ESCALATED') break;
    }

    if (state.state === 'CHECKING') {
      const checkRole: DispatchRole = opts.mode === 'plan-check' ? 'check' : 'code-review';
      const checkOutcome = await executeDispatchRole({
        repoRoot: opts.repoRoot,
        phaseDir: opts.phaseDir,
        stateFilePath,
        role: checkRole,
        config: cfg,
        openFindings: state.activeFindings,
        expectedDirtyFiles,
        readOnlyAgentSupported: probe.readOnlyAgentSupported,
        ...(opts.asyncSpawn ? { asyncSpawn: opts.asyncSpawn } : {}),
        ...(opts.isolationOverride ? { isolationOverride: opts.isolationOverride } : {}),
        ...(opts.hasBinaryOverride ? { hasBinaryOverride: opts.hasBinaryOverride } : {}),
      });

      state = recordCheckOutcome(state, checkOutcome.dispatchStatus);
      saveDispatchState(stateFilePath, state);
      if (state.state === 'FAILED' || state.state === 'ESCALATED') continue;

      const verifyRes = runVerifyCommands(opts.repoRoot, cfg.verifyCommands, {
        timeoutMs: cfg.verifyTimeoutMs,
        allowEmpty: cfg.allowEmptyVerify,
      });
      if (verifyRes.skipped) verifySkipped = true;

      const parsedRaw =
        opts.mode === 'plan-check'
          ? parsePlanIssuesToFindings(checkOutcome.rawOutput)
          : parseCurrentReviewFindings(checkOutcome.rawOutput);

      let combined: NormalizedFinding[] = parsedRaw;
      if (opts.mode === 'code-review') {
        const hist = loadOpenFindingsWithHistory(opts.phaseDir, { includeCurrentReview: false });
        if (hist.ok) {
          combined = deduplicateCrossFormatFindings(parsedRaw, hist.findings);
        }
      }

      const verified = combined.map((f) =>
        verifyFindingEvidence(
          f,
          opts.mode === 'code-review' ? { repoRoot: opts.repoRoot } : { phaseDir: opts.phaseDir },
        ),
      );
      const withVerify = [...verified, ...verifyRes.findings];

      let openConflicts = 0;
      try {
        const reviewsPath = path.join(opts.phaseDir, 'REVIEWS.md');
        if (fs.existsSync(reviewsPath)) {
          openConflicts = countOpenConflictsInSlot(fs.readFileSync(reviewsPath, 'utf8'));
        }
      } catch {
        openConflicts = 0;
      }

      state = {
        ...evaluateRound(state, withVerify, {
          openConflictsInSlot: openConflicts,
          ...(opts.mode === 'code-review' ? { fixerDiffFiles: expectedDirtyFiles } : { planDiffFiles: expectedDirtyFiles }),
        }),
        verifySkipped,
        expectedDirtyFiles,
      };
      saveDispatchState(stateFilePath, state);
      continue;
    }

    if (state.state === 'REVISING') {
      const writeRole: DispatchRole = opts.mode === 'plan-check' ? 'revise' : 'code-fixer';
      const writeOutcome = await executeDispatchRole({
        repoRoot: opts.repoRoot,
        phaseDir: opts.phaseDir,
        stateFilePath,
        role: writeRole,
        config: cfg,
        openFindings: state.activeFindings,
        expectedDirtyFiles,
        ...(opts.asyncSpawn ? { asyncSpawn: opts.asyncSpawn } : {}),
        ...(opts.isolationOverride ? { isolationOverride: opts.isolationOverride } : {}),
        ...(opts.hasBinaryOverride ? { hasBinaryOverride: opts.hasBinaryOverride } : {}),
      });

      if (writeOutcome.guardViolation) {
        state = recordAuditViolation(state, [writeOutcome.guardViolation]);
        saveDispatchState(stateFilePath, state);
        break;
      }

      const conflict = parseRevisionConflictFromOutput(writeOutcome.rawOutput);
      if (conflict) {
        const reviewsPath = path.join(opts.phaseDir, 'REVIEWS.md');
        const existing = fs.existsSync(reviewsPath) ? fs.readFileSync(reviewsPath, 'utf8') : '';
        fs.writeFileSync(reviewsPath, upsertConflictSlot(existing, conflict), 'utf8');
        state = recordRevisionOutcome(state, { kind: 'conflict', conflict });
        saveDispatchState(stateFilePath, state);
        break;
      }

      if (writeOutcome.dispatchStatus.kind === 'dispatch_failed') {
        state = recordRevisionOutcome(state, {
          kind: 'failed',
          status: writeOutcome.dispatchStatus,
        });
      } else {
        expectedDirtyFiles = [...new Set([...expectedDirtyFiles, ...writeOutcome.touchedFiles])];
        state = {
          ...recordRevisionOutcome(state, { kind: 'revised' }),
          expectedDirtyFiles,
        };
      }
      saveDispatchState(stateFilePath, state);
    }
  }

  return {
    ok: state.state === 'CONVERGED' || state.state === 'ESCALATED_PROCEEDED',
    state,
    verifySkipped,
  };
}

export type { RevisionConflict, WriteRoleGuard, LaneRunResult };
