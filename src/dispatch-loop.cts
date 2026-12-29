import fs from 'node:fs';
import path from 'node:path';
import type { DispatchStatus, NormalizedFinding } from './dispatch-contract.cjs';
import {
  aggregateSeverityCounts,
  buildFindingAliasKey,
  deduplicateCrossFormatFindings,
  trackFindingRecurrence,
} from './dispatch-contract.cjs';
import { retryRenameSync } from './shell-command-projection.cjs';

export type LoopStateName =
  | 'IDLE'
  | 'CHECKING'
  | 'EVALUATING'
  | 'REVISING'
  | 'CONFLICT'
  | 'CONVERGED'
  | 'ESCALATED'
  | 'ESCALATED_PROCEEDED'
  | 'FAILED';

export type LoopMode = 'plan-check' | 'code-review';

export interface RevisionConflict {
  readonly dimension: string;
  readonly target: string;
  readonly requiredProperty: string;
  readonly conflictsWith: string;
  readonly alternatives: string;
}

export interface ArbitrationEntry {
  readonly timestamp: string;
  readonly action: 'proceed' | 'adjust' | 'resolve_conflict' | 'escalate';
  readonly reason: string;
  readonly resolution?: string;
}

export interface DispatchLoopConfig {
  readonly maxRounds: number;
  readonly zeroWarning: boolean;
  readonly maxTotalRetries: number;
  readonly autoMode: boolean;
}

export interface DispatchLoopState {
  readonly version: 1;
  readonly mode: LoopMode;
  readonly state: LoopStateName;
  readonly iteration: number;
  readonly maxRounds: number;
  readonly zeroWarning: boolean;
  readonly prevIssueCount: number | null;
  readonly retryCount: number;
  readonly maxTotalRetries: number;
  readonly autoMode: boolean;
  readonly conflictCount: number;
  readonly previousConflictProperty: string | null;
  readonly pendingConflict: RevisionConflict | null;
  readonly openFindingIds: readonly string[];
  readonly round1Findings: readonly NormalizedFinding[];
  readonly activeFindings: readonly NormalizedFinding[];
  readonly recurrenceMap: Readonly<Record<string, number>>;
  readonly backlogFindings: readonly NormalizedFinding[];
  readonly arbitrationHistory: readonly ArbitrationEntry[];
  readonly escalationReason: string | null;
  readonly failureReason: string | null;
  readonly failedStep: 'CHECKING' | 'REVISING' | null;
  readonly verifySkipped?: boolean;
  readonly verify_skipped?: boolean;
  readonly expectedDirtyFiles?: readonly string[];
  readonly roundBaselineDirtyFiles?: readonly string[];
  readonly verifyDirtyFiles?: readonly string[];
  readonly forcedRuns?: readonly {
    readonly timestamp: string;
    readonly mode: LoopMode;
    readonly reason: string;
  }[];
  readonly opencodeSessions?: readonly {
    readonly round: number;
    readonly role: string;
    readonly sessionId: string;
    readonly timestamp: string;
  }[];
  readonly configSnapshot?: {
    readonly verifyCommands: readonly string[];
    readonly allowEmptyVerify: boolean;
    readonly maxFixerFiles: number;
  };
  readonly stateSeq?: number;
}

export const MAX_DISPATCH_ROUNDS = 10;

export interface ClosedScopeFilterResult {
  readonly inScope: NormalizedFinding[];
  readonly backlog: NormalizedFinding[];
}

export interface ClosedScopeContext {
  readonly mode: LoopMode;
  readonly iteration: number;
  readonly round1Findings: readonly NormalizedFinding[];
  readonly fixerDiffFiles?: readonly string[];
  readonly planDiffFiles?: readonly string[];
}

const DEFAULT_CONFIG: DispatchLoopConfig = {
  maxRounds: 3,
  zeroWarning: false,
  maxTotalRetries: 2,
  autoMode: false,
};

const CONFLICT_SLOT_BEGIN = '<!-- gsd:plan-revision-conflicts:begin -->';
const CONFLICT_SLOT_END = '<!-- gsd:plan-revision-conflicts:end -->';

export function createInitialLoopState(
  mode: LoopMode,
  config: Partial<DispatchLoopConfig> = {},
): DispatchLoopState {
  return {
    version: 1,
    mode,
    state: 'IDLE',
    iteration: 0,
    maxRounds: config.maxRounds ?? DEFAULT_CONFIG.maxRounds,
    zeroWarning: config.zeroWarning ?? DEFAULT_CONFIG.zeroWarning,
    prevIssueCount: null,
    retryCount: 0,
    maxTotalRetries: config.maxTotalRetries ?? DEFAULT_CONFIG.maxTotalRetries,
    autoMode: config.autoMode ?? DEFAULT_CONFIG.autoMode,
    conflictCount: 0,
    previousConflictProperty: null,
    pendingConflict: null,
    openFindingIds: [],
    round1Findings: [],
    activeFindings: [],
    recurrenceMap: {},
    backlogFindings: [],
    arbitrationHistory: [],
    escalationReason: null,
    failureReason: null,
    failedStep: null,
  };
}

const VALID_LOOP_STATES = new Set<LoopStateName>([
  'IDLE',
  'CHECKING',
  'EVALUATING',
  'REVISING',
  'CONFLICT',
  'CONVERGED',
  'ESCALATED',
  'ESCALATED_PROCEEDED',
  'FAILED',
]);

function isFindingShape(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const f = v as Record<string, unknown>;
  const validSev = (s: unknown): boolean => s === 'critical' || s === 'warning' || s === 'info';
  return (
    typeof f.id === 'string' &&
    f.id.trim().length > 0 &&
    typeof f.dimension === 'string' &&
    f.dimension.trim().length > 0 &&
    typeof f.description === 'string' &&
    f.description.trim().length > 0 &&
    (f.sourceKind === 'plan' || f.sourceKind === 'code') &&
    validSev(f.severity) &&
    validSev(f.preDowngradeSeverity) &&
    typeof f.recurrence === 'number' &&
    Number.isInteger(f.recurrence) &&
    f.recurrence >= 1 &&
    typeof f.driftDetected === 'boolean'
  );
}

const VALID_ARBITRATION_ACTIONS = new Set(['proceed', 'adjust', 'resolve_conflict', 'escalate']);

function isArbitrationEntryShape(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.timestamp === 'string' &&
    e.timestamp.trim().length > 0 &&
    typeof e.action === 'string' &&
    VALID_ARBITRATION_ACTIONS.has(e.action) &&
    typeof e.reason === 'string' &&
    (e.resolution === undefined || typeof e.resolution === 'string')
  );
}

function isOpenCodeSessionShape(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.round === 'number' &&
    Number.isInteger(s.round) &&
    s.round >= 0 &&
    typeof s.role === 'string' &&
    s.role.trim().length > 0 &&
    typeof s.sessionId === 'string' &&
    s.sessionId.trim().length > 0 &&
    typeof s.timestamp === 'string' &&
    s.timestamp.trim().length > 0
  );
}

function isForcedRunShape(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.timestamp === 'string' &&
    r.timestamp.trim().length > 0 &&
    (r.mode === 'plan-check' || r.mode === 'code-review') &&
    typeof r.reason === 'string' &&
    r.reason.trim().length > 0
  );
}

export type LoadDispatchStateResult =
  | { readonly status: 'missing' }
  | { readonly status: 'corrupt'; readonly error: string }
  | { readonly status: 'ok'; readonly state: DispatchLoopState };

export function loadDispatchStateStrict(stateFilePath: string): LoadDispatchStateResult {
  if (!fs.existsSync(stateFilePath)) {
    return { status: 'missing' };
  }
  let parsed: DispatchLoopState;
  try {
    const raw = fs.readFileSync(stateFilePath, 'utf8');
    parsed = JSON.parse(raw) as DispatchLoopState;
  } catch (err) {
    return {
      status: 'corrupt',
      error: `Corrupt DISPATCH-STATE.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (
    !parsed ||
    parsed.version !== 1 ||
    (parsed.mode !== 'plan-check' && parsed.mode !== 'code-review') ||
    !VALID_LOOP_STATES.has(parsed.state) ||
    typeof parsed.zeroWarning !== 'boolean' ||
    typeof parsed.autoMode !== 'boolean' ||
    !Number.isInteger(parsed.iteration) ||
    parsed.iteration < 0 ||
    !Number.isInteger(parsed.maxRounds) ||
    parsed.maxRounds < 1 ||
    parsed.maxRounds > MAX_DISPATCH_ROUNDS ||
    !Number.isInteger(parsed.retryCount) ||
    parsed.retryCount < 0 ||
    !Number.isInteger(parsed.maxTotalRetries) ||
    parsed.maxTotalRetries < 0 ||
    !Number.isInteger(parsed.conflictCount) ||
    parsed.conflictCount < 0 ||
    (parsed.failedStep !== null && parsed.failedStep !== 'CHECKING' && parsed.failedStep !== 'REVISING') ||
    typeof parsed.recurrenceMap !== 'object' ||
    parsed.recurrenceMap === null ||
    Array.isArray(parsed.recurrenceMap) ||
    !Array.isArray(parsed.openFindingIds) ||
    !parsed.openFindingIds.every((id) => typeof id === 'string') ||
    (parsed.prevIssueCount !== null && (!Number.isInteger(parsed.prevIssueCount) || parsed.prevIssueCount < 0)) ||
    !Object.values(parsed.recurrenceMap).every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1) ||
    (parsed.pendingConflict !== null &&
      (typeof parsed.pendingConflict !== 'object' ||
        typeof parsed.pendingConflict.dimension !== 'string' ||
        typeof parsed.pendingConflict.target !== 'string' ||
        typeof parsed.pendingConflict.requiredProperty !== 'string' ||
        typeof parsed.pendingConflict.conflictsWith !== 'string' ||
        typeof parsed.pendingConflict.alternatives !== 'string')) ||
    (parsed.escalationReason !== null && typeof parsed.escalationReason !== 'string') ||
    (parsed.failureReason !== null && typeof parsed.failureReason !== 'string') ||
    (parsed.stateSeq !== undefined && (!Number.isInteger(parsed.stateSeq) || parsed.stateSeq < 1)) ||
    !Array.isArray(parsed.round1Findings) ||
    !parsed.round1Findings.every(isFindingShape) ||
    !Array.isArray(parsed.activeFindings) ||
    !parsed.activeFindings.every(isFindingShape) ||
    !Array.isArray(parsed.backlogFindings) ||
    !parsed.backlogFindings.every(isFindingShape) ||
    !Array.isArray(parsed.arbitrationHistory) ||
    !parsed.arbitrationHistory.every(isArbitrationEntryShape) ||
    (parsed.verifySkipped !== undefined && typeof parsed.verifySkipped !== 'boolean') ||
    (parsed.verify_skipped !== undefined && typeof parsed.verify_skipped !== 'boolean') ||
    (parsed.verifySkipped !== undefined &&
      parsed.verify_skipped !== undefined &&
      parsed.verifySkipped !== parsed.verify_skipped) ||
    (parsed.expectedDirtyFiles !== undefined &&
      (!Array.isArray(parsed.expectedDirtyFiles) ||
        !parsed.expectedDirtyFiles.every((p) => typeof p === 'string'))) ||
    (parsed.roundBaselineDirtyFiles !== undefined &&
      (!Array.isArray(parsed.roundBaselineDirtyFiles) ||
        !parsed.roundBaselineDirtyFiles.every((p) => typeof p === 'string'))) ||
    (parsed.verifyDirtyFiles !== undefined &&
      (!Array.isArray(parsed.verifyDirtyFiles) ||
        !parsed.verifyDirtyFiles.every((p) => typeof p === 'string'))) ||
    (parsed.forcedRuns !== undefined &&
      (!Array.isArray(parsed.forcedRuns) || !parsed.forcedRuns.every(isForcedRunShape))) ||
    (parsed.opencodeSessions !== undefined &&
      (!Array.isArray(parsed.opencodeSessions) || !parsed.opencodeSessions.every(isOpenCodeSessionShape))) ||
    (parsed.configSnapshot !== undefined &&
      (!parsed.configSnapshot ||
        typeof parsed.configSnapshot !== 'object' ||
        !Array.isArray(parsed.configSnapshot.verifyCommands) ||
        !parsed.configSnapshot.verifyCommands.every((c) => typeof c === 'string') ||
        typeof parsed.configSnapshot.allowEmptyVerify !== 'boolean' ||
        !Number.isInteger(parsed.configSnapshot.maxFixerFiles) ||
        parsed.configSnapshot.maxFixerFiles < 1))
  ) {
    return { status: 'corrupt', error: 'DISPATCH-STATE.json failed schema validation' };
  }
  return { status: 'ok', state: parsed };
}

const LOCK_STALE_MS = 30_000;

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function saveDispatchState(stateFilePath: string, state: DispatchLoopState): DispatchLoopState {
  const dir = path.dirname(stateFilePath);
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = `${stateFilePath}.lock`;
  const lockToken = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  let lockFd: number | null = null;
  const deadline = Date.now() + 2000;
  while (lockFd === null) {
    try {
      lockFd = fs.openSync(lockPath, 'wx');
      fs.writeSync(lockFd, `${lockToken}\n`);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') {
        try {
          const st = fs.statSync(lockPath);
          const ownerRaw = fs.readFileSync(lockPath, 'utf8').trim();
          const ownerPid = Number(ownerRaw.split(':')[0]);
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS && !isPidAlive(ownerPid)) {
            if (fs.readFileSync(lockPath, 'utf8').trim() === ownerRaw) {
              fs.unlinkSync(lockPath);
              continue;
            }
          }
        } catch {
          /* lock removed concurrently */
        }
        if (Date.now() < deadline) {
          const until = Date.now() + 10;
          while (Date.now() < until) {
            /* bounded spin wait */
          }
          continue;
        }
      }
      throw err;
    }
  }
  const releaseLock = (): void => {
    try {
      if (lockFd !== null) fs.closeSync(lockFd);
    } catch {
      /* ignore */
    }
    try {
      if (fs.existsSync(lockPath) && fs.readFileSync(lockPath, 'utf8').trim() === lockToken) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      /* ignore */
    }
  };

  // Fail closed on corrupt existing state and enforce monotonic CAS unconditionally.
  const existing = loadDispatchStateStrict(stateFilePath);
  if (existing.status === 'corrupt') {
    releaseLock();
    throw new Error(`Refusing to overwrite corrupt state: ${existing.error}`);
  }
  if (existing.status === 'ok') {
    const diskSeq = existing.state.stateSeq ?? 0;
    const callerSeq = state.stateSeq ?? 0;
    if (callerSeq !== diskSeq) {
      releaseLock();
      throw new Error(
        `Concurrent state modification detected (expected stateSeq === ${diskSeq}, got ${callerSeq})`,
      );
    }
  }
  const nextState: DispatchLoopState = {
    ...state,
    stateSeq: (existing.status === 'ok' ? (existing.state.stateSeq ?? 0) : (state.stateSeq ?? 0)) + 1,
  };
  const tmpPath = `${stateFilePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
    retryRenameSync(tmpPath, stateFilePath);
    return nextState;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      /* ignore cleanup error */
    }
    throw err;
  } finally {
    releaseLock();
  }
}

/**
 * Sanitize agent-authored conflict text into a single-line safe string:
 * collapse whitespace/newlines/tabs and strip leading `#`, `-`, `|`, or backtick fences.
 */
export function sanitizeConflictField(value: string): string {
  const collapsed = value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return collapsed.replace(/^[#\-|`]+/, '').trim();
}

function formatConflictLine(conflict: RevisionConflict): string {
  const dim = sanitizeConflictField(conflict.dimension);
  const tgt = sanitizeConflictField(conflict.target);
  const prop = sanitizeConflictField(conflict.requiredProperty);
  const withRule = sanitizeConflictField(conflict.conflictsWith);
  const alts = sanitizeConflictField(conflict.alternatives);
  return `- [ ] REVISION_CONFLICT ${dim}/${tgt} — required_property: ${prop} | conflicts with: ${withRule} | alternatives: ${alts}`;
}

export function countOpenConflictsInSlot(markdown: string): number {
  const beginIdx = markdown.indexOf(CONFLICT_SLOT_BEGIN);
  const endIdx = markdown.indexOf(CONFLICT_SLOT_END);
  if (beginIdx === -1 || endIdx === -1 || endIdx <= beginIdx) return 0;
  const slotBody = markdown.slice(beginIdx + CONFLICT_SLOT_BEGIN.length, endIdx);
  const lines = slotBody.replace(/\r\n|\r/g, '\n').split('\n');
  let count = 0;
  for (const line of lines) {
    if (line.trimStart().startsWith('- [ ] REVISION_CONFLICT')) count += 1;
  }
  return count;
}

/**
 * Idempotently append a sanitized conflict checkbox line inside the writer-owned slot.
 */
export function upsertConflictSlot(markdown: string, conflict: RevisionConflict): string {
  const line = formatConflictLine(conflict);
  const beginIdx = markdown.indexOf(CONFLICT_SLOT_BEGIN);
  const endIdx = markdown.indexOf(CONFLICT_SLOT_END);
  if (beginIdx === -1 || endIdx === -1 || endIdx <= beginIdx) {
    const sep = markdown.endsWith('\n') || markdown.length === 0 ? '' : '\n';
    return `${markdown}${sep}\n${CONFLICT_SLOT_BEGIN}\n## Plan-Revision Conflicts\n\n${line}\n${CONFLICT_SLOT_END}\n`;
  }
  const before = markdown.slice(0, beginIdx + CONFLICT_SLOT_BEGIN.length);
  const middle = markdown.slice(beginIdx + CONFLICT_SLOT_BEGIN.length, endIdx);
  const after = markdown.slice(endIdx);
  if (middle.includes(line)) {
    return markdown;
  }
  const normalizedMid = middle.replace(/\r\n|\r/g, '\n').trimEnd();
  const header = normalizedMid.includes('## Plan-Revision Conflicts')
    ? normalizedMid
    : `${normalizedMid}\n## Plan-Revision Conflicts\n`;
  return `${before}${header}\n${line}\n${after}`;
}

function matchesRound1Target(finding: NormalizedFinding, round1: readonly NormalizedFinding[]): boolean {
  const alias = buildFindingAliasKey(finding);
  for (const r1 of round1) {
    if (finding.id && r1.id && finding.id === r1.id) return true;
    const r1Alias = buildFindingAliasKey(r1);
    if (alias && r1Alias && alias === r1Alias) return true;
    if (
      finding.sourceKind === 'plan' &&
      finding.requiredProperty &&
      r1.requiredProperty &&
      finding.requiredProperty.trim().toLowerCase() === r1.requiredProperty.trim().toLowerCase()
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Round 1 keeps all findings in-scope.
 * Round 2+ enforces closed-scope verification:
 * - Plan-check: keeps Round 1 items and new `critical` (BLOCKER) regressions touching changed plans or Round 1 invariants; routes new warnings/info to backlog.
 * - Code-review: keeps Round 1 items and regressions whose `evidenceFile` is in `fixerDiffFiles` or shares a Round 1 target/invariant; routes out-of-scope items to backlog.
 */
export function filterClosedScopeFindings(
  findings: readonly NormalizedFinding[],
  ctx: ClosedScopeContext,
): ClosedScopeFilterResult {
  if (ctx.iteration <= 1) {
    return { inScope: [...findings], backlog: [] };
  }

  const diffSet = new Set(
    (ctx.mode === 'code-review' ? ctx.fixerDiffFiles ?? [] : ctx.planDiffFiles ?? []).map((p) =>
      p.replace(/\\/g, '/'),
    ),
  );

  const inScope: NormalizedFinding[] = [];
  const backlog: NormalizedFinding[] = [];

  for (const f of findings) {
    if (f.dimension === 'verify-runner') {
      inScope.push(f);
      continue;
    }
    if (matchesRound1Target(f, ctx.round1Findings)) {
      inScope.push(f);
      continue;
    }
    const effectiveSeverity = f.preDowngradeSeverity ?? f.severity;
    if (ctx.mode === 'code-review') {
      const file = f.evidenceFile?.replace(/\\/g, '/');
      const isRegression = file !== undefined && diffSet.has(file);
      if (isRegression && (effectiveSeverity === 'critical' || effectiveSeverity === 'warning')) {
        inScope.push(f);
      } else {
        backlog.push(f);
      }
    } else {
      const planFile = f.plan;
      const inChangedPlan =
        planFile !== undefined &&
        [...diffSet].some((d) => {
          const base = path.posix.basename(d);
          return base === `${planFile}-PLAN.md` || base === planFile;
        });
      if (effectiveSeverity === 'critical' && (inChangedPlan || diffSet.size === 0)) {
        inScope.push(f);
      } else {
        backlog.push(f);
      }
    }
  }

  return { inScope, backlog };
}

export function startLoop(state: DispatchLoopState): DispatchLoopState {
  if (state.state !== 'IDLE') {
    throw new Error(`Cannot startLoop from state ${state.state}`);
  }
  return {
    ...state,
    state: 'CHECKING',
    iteration: 1,
    escalationReason: null,
    failureReason: null,
    failedStep: null,
  };
}

export function recordCheckOutcome(
  state: DispatchLoopState,
  status: DispatchStatus,
): DispatchLoopState {
  if (state.state !== 'CHECKING') {
    throw new Error(`Cannot recordCheckOutcome from state ${state.state}`);
  }
  if (status.kind === 'dispatch_failed') {
    return {
      ...state,
      state: 'FAILED',
      failedStep: 'CHECKING',
      failureReason: `${status.reason}: ${status.detail}`,
    };
  }
  return {
    ...state,
    state: 'EVALUATING',
    failedStep: null,
    failureReason: null,
  };
}

export function retryFailedStep(
  state: DispatchLoopState,
  targetStep?: 'CHECKING' | 'REVISING',
): DispatchLoopState {
  if (state.state !== 'FAILED') {
    throw new Error(`Cannot retryFailedStep from state ${state.state}`);
  }
  const resumeStep = state.failedStep ?? targetStep;
  if (!resumeStep) {
    throw new Error('Cannot retryFailedStep: failedStep is unknown');
  }
  if (targetStep && state.failedStep && targetStep !== state.failedStep) {
    throw new Error(`Cannot retryFailedStep into ${targetStep}; failed step was ${state.failedStep}`);
  }
  if (state.retryCount >= state.maxTotalRetries) {
    return {
      ...state,
      state: 'ESCALATED',
      escalationReason: `Retry budget exhausted (${state.retryCount}/${state.maxTotalRetries}): ${state.failureReason ?? 'unknown failure'}`,
    };
  }
  return {
    ...state,
    state: resumeStep,
    retryCount: state.retryCount + 1,
    failedStep: null,
    failureReason: null,
  };
}

/**
 * Evaluate a completed check round against closed-scope convergence & stall rules.
 *
 * Explicit Arbitration Policy (`LOOP-03` item 3 / `ARBITRATION-phase3-decided.md`):
 * Even when `zeroWarning: true`, Round 2+ out-of-scope findings (including `critical`
 * and `warning`) are routed to `backlogFindings` for post-loop tracking and do NOT
 * block `CONVERGED` (gate & stall evaluate `inScope` findings only).
 * Exception: when `driftCount > 0` (`driftDetected: true` on parsed/in-scope findings),
 * the round escalates fail-closed to `ESCALATED` rather than converging.
 */
export function evaluateRound(
  state: DispatchLoopState,
  rawFindings: readonly NormalizedFinding[],
  opts: {
    fixerDiffFiles?: readonly string[];
    planDiffFiles?: readonly string[];
    openConflictsInSlot?: number;
  } = {},
): DispatchLoopState {
  if (state.state !== 'EVALUATING') {
    throw new Error(`Cannot evaluateRound from state ${state.state}`);
  }

  const dedupedRaw = deduplicateCrossFormatFindings(rawFindings, []);
  const tracked =
    state.iteration <= 1
      ? dedupedRaw.map((f) => ({ ...f, recurrence: f.recurrence || 1 }))
      : trackFindingRecurrence(state.activeFindings, dedupedRaw);

  const recurrenceMap: Record<string, number> = { ...state.recurrenceMap };
  for (const f of tracked) {
    recurrenceMap[f.id] = f.recurrence;
  }

  const allCounts = aggregateSeverityCounts(tracked);
  const { inScope, backlog } = filterClosedScopeFindings(tracked, {
    mode: state.mode,
    iteration: state.iteration,
    round1Findings: state.iteration <= 1 ? tracked : state.round1Findings,
    fixerDiffFiles: opts.fixerDiffFiles,
    planDiffFiles: opts.planDiffFiles,
  });

  const counts = aggregateSeverityCounts(inScope);
  const openIds = inScope.map((f) => f.id);
  const nextRound1 = state.iteration <= 1 ? tracked : state.round1Findings;
  const allBacklog = deduplicateCrossFormatFindings([...state.backlogFindings, ...backlog], []);

  if (allCounts.driftCount > 0) {
    return {
      ...state,
      state: 'ESCALATED',
      round1Findings: nextRound1,
      activeFindings: inScope,
      openFindingIds: openIds,
      recurrenceMap,
      backlogFindings: allBacklog,
      escalationReason: `Schema drift detected (${allCounts.driftCount} drifted finding(s))`,
    };
  }

  if ((opts.openConflictsInSlot ?? 0) > 0) {
    return {
      ...state,
      state: 'ESCALATED',
      round1Findings: nextRound1,
      activeFindings: inScope,
      openFindingIds: openIds,
      recurrenceMap,
      backlogFindings: allBacklog,
      escalationReason: 'Open REVISION_CONFLICT entries remain unresolved in conflict slot',
    };
  }

  const effective = state.zeroWarning ? counts.preDowngrade : counts;
  const isConverged = state.zeroWarning
    ? effective.criticalCount === 0 && effective.warningCount === 0
    : effective.criticalCount === 0;

  if (isConverged) {
    return {
      ...state,
      state: 'CONVERGED',
      round1Findings: nextRound1,
      activeFindings: inScope,
      openFindingIds: openIds,
      recurrenceMap,
      backlogFindings: allBacklog,
      escalationReason: null,
    };
  }

  const gateIssueCount = effective.criticalCount + effective.warningCount;
  if (state.prevIssueCount !== null && gateIssueCount >= state.prevIssueCount) {
    return {
      ...state,
      state: 'ESCALATED',
      round1Findings: nextRound1,
      activeFindings: inScope,
      openFindingIds: openIds,
      recurrenceMap,
      backlogFindings: allBacklog,
      escalationReason: `Revision loop stalled (in-scope count ${gateIssueCount} >= previous ${state.prevIssueCount})`,
    };
  }

  if (state.iteration >= state.maxRounds) {
    return {
      ...state,
      state: 'ESCALATED',
      round1Findings: nextRound1,
      activeFindings: inScope,
      openFindingIds: openIds,
      recurrenceMap,
      backlogFindings: allBacklog,
      escalationReason: `Iteration cap reached (${state.iteration}/${state.maxRounds}) with ${gateIssueCount} open in-scope issue(s)`,
    };
  }

  return {
    ...state,
    state: 'REVISING',
    prevIssueCount: gateIssueCount,
    round1Findings: nextRound1,
    activeFindings: inScope,
    openFindingIds: openIds,
    recurrenceMap,
    backlogFindings: allBacklog,
  };
}

export function recordRevisionOutcome(
  state: DispatchLoopState,
  outcome:
    | { readonly kind: 'revised' }
    | { readonly kind: 'conflict'; readonly conflict: RevisionConflict }
    | { readonly kind: 'failed'; readonly status: DispatchStatus },
): DispatchLoopState {
  if (state.state !== 'REVISING') {
    throw new Error(`Cannot recordRevisionOutcome from state ${state.state}`);
  }
  if (outcome.kind === 'failed') {
    const detail = outcome.status.kind === 'dispatch_failed' ? `${outcome.status.reason}: ${outcome.status.detail}` : 'revision failed';
    return {
      ...state,
      state: 'FAILED',
      failedStep: 'REVISING',
      failureReason: detail,
    };
  }
  if (outcome.kind === 'conflict') {
    const nextConflictCount = state.conflictCount + 1;
    const isRepeat = state.previousConflictProperty === outcome.conflict.requiredProperty;
    if (state.autoMode) {
      return {
        ...state,
        state: 'ESCALATED',
        conflictCount: nextConflictCount,
        previousConflictProperty: outcome.conflict.requiredProperty,
        pendingConflict: outcome.conflict,
        escalationReason: 'PLANNING STOPPED: REVISION_CONFLICT in unattended (--auto) mode',
      };
    }
    if (nextConflictCount >= 3 || isRepeat) {
      return {
        ...state,
        state: 'ESCALATED',
        conflictCount: nextConflictCount,
        previousConflictProperty: outcome.conflict.requiredProperty,
        pendingConflict: outcome.conflict,
        escalationReason: isRepeat
          ? `Conflict stalled on repeated required_property: ${outcome.conflict.requiredProperty}`
          : `Conflict cap reached (${nextConflictCount}/3)`,
      };
    }
    return {
      ...state,
      state: 'CONFLICT',
      conflictCount: nextConflictCount,
      previousConflictProperty: outcome.conflict.requiredProperty,
      pendingConflict: outcome.conflict,
    };
  }

  return {
    ...state,
    state: 'CHECKING',
    iteration: state.iteration + 1,
    retryCount: 0,
    previousConflictProperty: null,
    pendingConflict: null,
  };
}

export function resolveConflict(
  state: DispatchLoopState,
  resolution: string,
  timestamp = new Date().toISOString(),
): DispatchLoopState {
  if (state.state !== 'CONFLICT') {
    throw new Error(`Cannot resolveConflict from state ${state.state}`);
  }
  return {
    ...state,
    state: 'REVISING',
    pendingConflict: null,
    arbitrationHistory: [
      ...state.arbitrationHistory,
      {
        timestamp,
        action: 'resolve_conflict',
        reason: state.pendingConflict?.requiredProperty ?? 'conflict',
        resolution,
      },
    ],
  };
}

export function resolveEscalation(
  state: DispatchLoopState,
  decision: 'proceed' | 'adjust',
  reason: string,
  timestamp = new Date().toISOString(),
): DispatchLoopState {
  if (state.state !== 'ESCALATED') {
    throw new Error(`Cannot resolveEscalation from state ${state.state}`);
  }
  if (decision === 'proceed') {
    return {
      ...state,
      state: 'ESCALATED_PROCEEDED',
      arbitrationHistory: [
        ...state.arbitrationHistory,
        { timestamp, action: 'proceed', reason },
      ],
    };
  }
  return {
    ...state,
    state: 'IDLE',
    iteration: 0,
    prevIssueCount: null,
    retryCount: 0,
    conflictCount: 0,
    previousConflictProperty: null,
    pendingConflict: null,
    openFindingIds: [],
    round1Findings: [],
    activeFindings: [],
    recurrenceMap: {},
    backlogFindings: [],
    escalationReason: null,
    failureReason: null,
    failedStep: null,
    arbitrationHistory: [
      ...state.arbitrationHistory,
      { timestamp, action: 'adjust', reason },
    ],
  };
}

export function recordAuditViolation(
  state: DispatchLoopState,
  violations: readonly string[],
): DispatchLoopState {
  if (state.state === 'CONVERGED' || state.state === 'ESCALATED_PROCEEDED') {
    throw new Error(`Cannot recordAuditViolation from terminal state ${state.state}`);
  }
  return {
    ...state,
    state: 'ESCALATED',
    escalationReason: `Write-role audit violation: ${violations.join('; ')}`,
  };
}
