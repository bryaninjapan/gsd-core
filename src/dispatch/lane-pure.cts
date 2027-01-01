import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import configLoader from '../config-loader.cjs';
import { resolveProjectContext } from '../project-context.cjs';
import scanPhasePlans from '../plan-scan.cjs';
import { readOnlyGitEnv } from '../read-only-git-env.cjs';
import type { NormalizedFinding } from './contract.cjs';
import { MAX_DISPATCH_ROUNDS, type RevisionConflict } from './loop.cjs';
import { LOGBOOK_FILENAME } from './logbook.cjs';

export type DispatchRole = 'check' | 'revise' | 'code-review' | 'code-fixer';

export const DEFAULT_IDLE_TIMEOUT_MS = 90_000;
export const DEFAULT_IDLE_POLL_MS = 2_000;
export const DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS = 300_000;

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

export function readNumStrict(
  obj: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max?: number,
): { ok: true; value: number } | { ok: false; error: string } {
  const val = obj[key];
  if (val === undefined) return { ok: true, value: fallback };
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min || (max !== undefined && val > max)) {
    return {
      ok: false,
      error: `Invalid config workflow.dispatch_loop.${key}: expected integer >= ${min}${max !== undefined ? ` and <= ${max}` : ''}`,
    };
  }
  return { ok: true, value: val };
}

export function readBoolStrict(
  obj: Record<string, unknown>,
  key: string,
  fallback: boolean,
): { ok: true; value: boolean } | { ok: false; error: string } {
  const val = obj[key];
  if (val === undefined) return { ok: true, value: fallback };
  if (typeof val !== 'boolean') {
    return { ok: false, error: `Invalid config workflow.dispatch_loop.${key}: expected boolean` };
  }
  return { ok: true, value: val };
}

/** Strict fail-closed config reader for `workflow.dispatch_loop.*`. */
export function strictReadDispatchLoopConfig(
  repoRoot: string,
): { readonly ok: true; readonly config: DispatchLoopRuntimeConfig } | { readonly ok: false; readonly error: string } {
  let raw: Record<string, unknown>;
  try {
    raw = configLoader.loadConfig(resolveProjectContext(repoRoot), { persist: false });
  } catch (err) {
    return {
      ok: false,
      error: `Failed to load config: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const diskConfigPath = path.join(repoRoot, '.planning', 'config.json'); // allow-adhoc-config-merge: inspect raw review.* keys before configLoader strips unknown keys
  if (fs.existsSync(diskConfigPath)) {
    try {
      const rawDiskText = fs.readFileSync(diskConfigPath, 'utf8'); // allow-adhoc-config-merge: inspect raw review.* keys before configLoader strips unknown keys
      const diskRaw = JSON.parse(rawDiskText) as Record<string, unknown>;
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
    } catch {
      /* configLoader already handles JSON parse errors */
    }
  }
  const workflow = (raw.workflow && typeof raw.workflow === 'object' ? raw.workflow : {}) as Record<string, unknown>;
  const dlSource =
    raw.dispatch_loop !== undefined && raw.dispatch_loop !== null
      ? raw.dispatch_loop
      : workflow.dispatch_loop;
  if (dlSource !== undefined && dlSource !== null && (typeof dlSource !== 'object' || Array.isArray(dlSource))) {
    return { ok: false, error: 'Invalid config workflow.dispatch_loop: expected object' };
  }
  const dl = (dlSource && typeof dlSource === 'object' ? dlSource : {}) as Record<string, unknown>;
  for (const key of Object.keys(dl)) {
    if (!ALLOWED_DISPATCH_LOOP_KEYS.has(key)) {
      return { ok: false, error: `Unknown config key workflow.dispatch_loop.${key}` };
    }
  }

  const enabled = readBoolStrict(dl, 'enabled', false);
  if (!enabled.ok) return enabled;
  const zeroWarning = readBoolStrict(dl, 'zero_warning', false);
  if (!zeroWarning.ok) return zeroWarning;
  const allowEmptyVerify = readBoolStrict(dl, 'allow_empty_verify', false);
  if (!allowEmptyVerify.ok) return allowEmptyVerify;
  const maxRounds = readNumStrict(dl, 'max_rounds', 3, 1, MAX_DISPATCH_ROUNDS);
  if (!maxRounds.ok) return maxRounds;
  const maxFixerFiles = readNumStrict(dl, 'max_fixer_files', 5, 1, 100);
  if (!maxFixerFiles.ok) return maxFixerFiles;
  const maxTotalRetries = readNumStrict(dl, 'max_total_retries', 2, 0, 10);
  if (!maxTotalRetries.ok) return maxTotalRetries;
  const verifyTimeoutMs = readNumStrict(dl, 'verify_timeout_ms', 120_000, 100, 600_000);
  if (!verifyTimeoutMs.ok) return verifyTimeoutMs;
  const idleTimeoutMs = readNumStrict(dl, 'idle_timeout_ms', DEFAULT_IDLE_TIMEOUT_MS, 50, 600_000);
  if (!idleTimeoutMs.ok) return idleTimeoutMs;

  if (dl.verify_commands !== undefined && !Array.isArray(dl.verify_commands)) {
    return { ok: false, error: 'Invalid config workflow.dispatch_loop.verify_commands: expected string[]' };
  }
  const rawVerify = Array.isArray(dl.verify_commands) ? dl.verify_commands : [];
  if (!rawVerify.every((c) => typeof c === 'string')) {
    return { ok: false, error: 'Invalid config workflow.dispatch_loop.verify_commands: all entries must be strings' };
  }
  const verifyCommands = rawVerify.map((c) => c.trim()).filter(Boolean);

  const review = (raw.review && typeof raw.review === 'object' ? raw.review : {}) as Record<string, unknown>;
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
  const timeouts = (
    review.timeouts && typeof review.timeouts === 'object' ? review.timeouts : {}
  ) as Record<string, unknown>;
  const models = (review.models && typeof review.models === 'object' ? review.models : {}) as Record<string, unknown>;
  if (
    timeouts.opencode !== undefined &&
    (typeof timeouts.opencode !== 'number' ||
      !Number.isFinite(timeouts.opencode) ||
      timeouts.opencode < 100 ||
      timeouts.opencode > 600_000)
  ) {
    return { ok: false, error: 'Invalid config review.timeouts.opencode: expected number >= 100 and <= 600000' };
  }
  if (
    models.opencode !== undefined &&
    (typeof models.opencode !== 'string' || models.opencode.trim().length === 0)
  ) {
    return { ok: false, error: 'Invalid config review.models.opencode: expected non-empty string' };
  }
  const totalTimeoutMs =
    typeof timeouts.opencode === 'number' ? timeouts.opencode : DEFAULT_OPENCODE_TOTAL_TIMEOUT_MS;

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

export function resolveInstallRoot(repoRoot: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', '..'),
    path.resolve(__dirname, '..', '..', '..'),
    repoRoot,
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'agents', 'gsd-plan-checker.md'))) {
      return c;
    }
  }
  return repoRoot;
}

export function collectPhasePlanFiles(repoRoot: string, phaseDir: string): string[] {
  try {
    return scanPhasePlans(phaseDir).planFiles.map((f: string) =>
      path.relative(repoRoot, path.join(phaseDir, f)).replace(/\\/g, '/'),
    );
  } catch {
    return [];
  }
}

export function collectExtraProtectedPaths(
  repoRoot: string,
  phaseDir: string,
  stateFilePath: string,
  role: DispatchRole,
): string[] {
  const extra: string[] = [];
  const stateRel = path.relative(repoRoot, stateFilePath).replace(/\\/g, '/');
  if (!stateRel.startsWith('..')) extra.push(stateRel);
  const logbookRel = path.relative(repoRoot, path.join(phaseDir, LOGBOOK_FILENAME)).replace(/\\/g, '/');
  if (!logbookRel.startsWith('..')) extra.push(logbookRel);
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

/** Assemble role-specific prompt from installed `agents/gsd-*.md` and `gsd-core/references/revision-loop.md`. */
export function assembleRolePrompt(opts: {
  readonly repoRoot: string;
  readonly phaseDir: string;
  readonly role: DispatchRole;
  readonly zeroWarning: boolean;
  readonly openFindings: readonly NormalizedFinding[];
  readonly allowedPaths?: readonly string[];
  readonly extraInstructions?: string;
}): string {
  const agentFileMap: Record<DispatchRole, string> = {
    check: 'gsd-plan-checker.md',
    revise: 'gsd-planner.md',
    'code-review': 'gsd-code-reviewer.md',
    'code-fixer': 'gsd-code-fixer.md',
  };
  const installRoot = resolveInstallRoot(opts.repoRoot);
  const agentPath = path.join(installRoot, 'agents', agentFileMap[opts.role]);
  const revLoopPath = path.join(installRoot, 'gsd-core', 'references', 'revision-loop.md');
  if (!fs.existsSync(agentPath)) {
    throw new Error(`Missing agent specification at ${agentPath}`);
  }
  if (!fs.existsSync(revLoopPath)) {
    throw new Error(`Missing revision-loop reference at ${revLoopPath}`);
  }
  const agentPrompt = fs.readFileSync(agentPath, 'utf8');
  const revLoopRef = fs.readFileSync(revLoopPath, 'utf8');
  if (agentPrompt.trim().length === 0) {
    throw new Error(`Empty agent specification at ${agentPath}`);
  }
  if (revLoopRef.trim().length === 0) {
    throw new Error(`Empty revision-loop reference at ${revLoopPath}`);
  }

  const findingsBlock = opts.openFindings
    .map((f) => `- [${f.severity}] ${f.id}: ${f.description}${f.evidenceFile ? ` (${f.evidenceFile}:${f.evidenceLine ?? 1})` : ''}`)
    .join('\n');

  let roundFiles: readonly string[] =
    opts.allowedPaths && opts.allowedPaths.length > 0
      ? opts.allowedPaths
      : opts.role === 'check'
        ? collectPhasePlanFiles(opts.repoRoot, opts.phaseDir)
        : [
            ...new Set(
              opts.openFindings
                .map((f) => f.evidenceFile)
                .filter((p): p is string => typeof p === 'string' && p.trim().length > 0),
            ),
          ];
  if (opts.role === 'code-review' && roundFiles.length === 0) {
    try {
      const ls = spawnSync('git', ['ls-files'], {
        cwd: opts.repoRoot,
        env: readOnlyGitEnv(),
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
    } catch {
      /* ignore non-git fallback */
    }
  }

  const outputContract =
    opts.role === 'check'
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

export function extractOpenCodeSessionId(rawStdout: string): string | undefined {
  for (const line of rawStdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(trimmed) as { sessionID?: unknown; session_id?: unknown };
      if (typeof parsed.sessionID === 'string' && parsed.sessionID.trim()) return parsed.sessionID.trim();
      if (typeof parsed.session_id === 'string' && parsed.session_id.trim()) return parsed.session_id.trim();
    } catch {
      /* ignore non-JSON lines */
    }
  }
  return undefined;
}

export function parseRevisionConflictFromOutput(rawOutput: string): RevisionConflict | null {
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

export function parseGitPorcelainZPaths(stdout: string): string[] {
  const out: string[] = [];
  const tokens = stdout.split('\0');
  let skipNext = false;
  for (const entry of tokens) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (!entry || entry.length < 4) continue;
    const code = entry.slice(0, 2);
    out.push(entry.slice(3).replace(/\\/g, '/'));
    if (code[0] === 'R' || code[0] === 'C') skipNext = true;
  }
  return out;
}

export function computeLockStaleMs(
  totalTimeoutMs: number,
  verifyTimeoutMs?: number,
  explicitStaleMs?: number,
): number {
  return (
    explicitStaleMs ??
    Math.max(60_000, totalTimeoutMs * 2, (verifyTimeoutMs ?? 120_000) * 2)
  );
}

export function isLockOwnerActive(
  mtimeMs: number,
  nowMs: number,
  staleMs: number,
  ownerRaw: string,
  isPidAlive: (pid: number) => boolean,
): boolean {
  const ownerPid = Number(ownerRaw.trim().split(':')[0]);
  return nowMs - mtimeMs <= staleMs || isPidAlive(ownerPid);
}

export interface PureIsolationResolution {
  readonly ok: boolean;
  readonly mode: 'none' | 'harness-worktree' | 'orchestrator-worktree' | 'unknown';
  readonly reason?: string;
}

export function parseIsolationQueryStdout(
  stdout: string,
  hasDotGitFile: boolean,
): PureIsolationResolution {
  try {
    const parsed = JSON.parse(stdout.trim()) as { isolation?: string; isWorktree?: boolean };
    const mode = parsed.isolation;
    if (mode === 'none') {
      return { ok: true, mode };
    }
    if (mode === 'harness-worktree' || mode === 'orchestrator-worktree') {
      const isLinkedWorktree = parsed.isWorktree === true || hasDotGitFile;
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
  } catch (err) {
    return {
      ok: false,
      mode: 'unknown',
      reason: `Invalid dispatch-isolation JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export interface ControllerConfigSnapshot {
  readonly verifyCommands: readonly string[];
  readonly allowEmptyVerify: boolean;
  readonly maxFixerFiles: number;
}

export function buildControllerConfigSnapshot(cfg: DispatchLoopRuntimeConfig): ControllerConfigSnapshot {
  return {
    verifyCommands: [...cfg.verifyCommands],
    allowEmptyVerify: cfg.allowEmptyVerify,
    maxFixerFiles: cfg.maxFixerFiles,
  };
}

export function detectControllerConfigMismatch(
  state: {
    readonly mode: string;
    readonly zeroWarning: boolean;
    readonly maxRounds: number;
    readonly maxTotalRetries: number;
    readonly autoMode?: boolean;
    readonly configSnapshot?: ControllerConfigSnapshot;
  },
  expectedMode: string,
  cfg: DispatchLoopRuntimeConfig,
  autoMode: boolean | undefined,
  currentSnap: ControllerConfigSnapshot,
): { readonly mismatch: boolean; readonly reason?: string } {
  const snap = state.configSnapshot;
  const snapMismatch =
    snap !== undefined &&
    (JSON.stringify(snap.verifyCommands) !== JSON.stringify(currentSnap.verifyCommands) ||
      snap.allowEmptyVerify !== currentSnap.allowEmptyVerify ||
      snap.maxFixerFiles !== currentSnap.maxFixerFiles);
  const fieldMismatch =
    state.mode !== expectedMode ||
    state.zeroWarning !== cfg.zeroWarning ||
    state.maxRounds !== cfg.maxRounds ||
    state.maxTotalRetries !== cfg.maxTotalRetries ||
    (autoMode !== undefined && autoMode !== state.autoMode);
  if (!fieldMismatch && !snapMismatch) {
    return { mismatch: false };
  }
  return {
    mismatch: true,
    reason: `Config/mode mismatch with persisted DISPATCH-STATE.json (state=${state.mode}/${state.zeroWarning}/${state.maxRounds}/${state.maxTotalRetries}/${state.autoMode} vs current=${expectedMode}/${cfg.zeroWarning}/${cfg.maxRounds}/${cfg.maxTotalRetries}/${autoMode ?? state.autoMode}${snapMismatch ? '; verify/fixer config mismatch' : ''})`,
  };
}

export function injectOpenCodeArgv(
  argv: readonly string[],
  isReadOnly: boolean,
  readOnlyAgentSupported: boolean,
): readonly string[] {
  if (argv[0] === 'run') {
    const existingFlags = new Set(argv);
    const standaloneFlag = `--${'standalone'}`;
    const autoFlag = `--${'auto'}`;
    const injected: string[] = ['run'];
    if (!existingFlags.has(standaloneFlag)) injected.push(standaloneFlag);
    if (!existingFlags.has(autoFlag)) injected.push(autoFlag);
    if (isReadOnly && readOnlyAgentSupported) injected.push('--agent', 'plan');
    return [...injected, ...argv.slice(1)];
  }
  if (isReadOnly && readOnlyAgentSupported) {
    return ['--agent', 'plan', ...argv];
  }
  return argv;
}


