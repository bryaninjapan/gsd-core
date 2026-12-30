import fs from 'node:fs';
import path from 'node:path';
import scanPhasePlans from '../plan-scan.cjs';
import type { FixScope, IdSeed, OpenFinding } from '../review-history.cjs';
import {
  checkReviewIds,
  computeIdSeed,
  computeOpenFindings,
} from '../review-history.cjs';
import type { LaneRunResult } from '../review-lane-runner.cjs';
import {
  extractCitations,
  stampUngroundedReview,
} from '../review-lane-runner.cjs';
import { tryWithinRoot, PathAcceptance } from '../security.cjs';
import { escapeRegex } from '../pattern.cjs';

export type CanonicalSeverity = 'critical' | 'warning' | 'info';

export type DispatchFailureReason =
  | 'timeout'
  | 'idle_timeout'
  | 'non_zero_exit'
  | 'empty_output'
  | 'unparseable_output'
  | 'unavailable';

export type DispatchStatus =
  | { readonly kind: 'ok'; readonly slug: string; readonly reviewPath?: string }
  | {
      readonly kind: 'dispatch_failed';
      readonly slug: string;
      readonly reason: DispatchFailureReason;
      readonly detail: string;
      readonly reviewPath?: string;
    };

export interface NormalizedFinding {
  readonly id: string;
  readonly sourceKind: 'plan' | 'code';
  readonly severity: CanonicalSeverity;
  readonly preDowngradeSeverity: CanonicalSeverity;
  readonly downgraded: boolean;
  readonly downgradeReason?: string;
  readonly evidenceStatus?: 'verified' | 'downgraded' | 'unchecked';
  readonly dimension: string;
  readonly title?: string;
  readonly description: string;
  readonly requiredProperty?: string;
  readonly plan?: string;
  readonly task?: string;
  readonly evidenceFile?: string;
  readonly evidenceLine?: number;
  readonly fixHint?: string;
  readonly recurrence: number;
  readonly disposition?: 'open' | 'fixed' | 'skipped' | 'deferred';
  readonly driftDetected: boolean;
  readonly driftFields: readonly string[];
}

export interface SeverityCounts {
  readonly criticalCount: number;
  readonly warningCount: number;
  readonly infoCount: number;
  readonly total: number;
  readonly driftCount: number;
  readonly preDowngrade: {
    readonly criticalCount: number;
    readonly warningCount: number;
    readonly infoCount: number;
    readonly total: number;
  };
}

export interface LaneExecOutcome {
  readonly status?: number | null;
  readonly errorCode?: string;
  readonly emptyOutput?: boolean;
  readonly idleTimedOut?: boolean;
  readonly reviewText?: string;
}

export interface EvidenceVerifyContext {
  readonly repoRoot?: string;
  readonly phaseDir?: string;
  readonly fileExists?: (relPath: string) => boolean;
  readonly readFileBounded?: (relPath: string) => string | null;
}

const DRIFT_FIELD_NAMES = ['finding', 'affected_field', 'suggested_fix'] as const;
const DRIFT_SEVERITIES = new Set(['HIGH', 'MEDIUM', 'LOW']);
const MAX_VERIFY_FILE_BYTES = 1024 * 1024;

function normalizePrefix(prefix: string | undefined): CanonicalSeverity | null {
  if (!prefix) return null;
  const upper = prefix.trim().toUpperCase();
  if (upper === 'CR' || upper === 'BL') return 'critical';
  if (upper === 'WR') return 'warning';
  if (upper === 'IN') return 'info';
  return null;
}

/**
 * Normalize plan-check (`BLOCKER/WARNING/INFO`) and code-review (`critical/warning/info`,
 * prefixes `CR/BL/WR/IN`) severities into the canonical model. Flags drifted terms
 * (`HIGH`, `MEDIUM`, `LOW`) without inventing a parallel tier.
 */
export function normalizeSeverity(
  input: unknown,
  prefix?: string,
): { severity: CanonicalSeverity | null; drifted: boolean; rawTerm: string } {
  const rawTerm = typeof input === 'string' ? input.trim() : '';
  const upper = rawTerm.toUpperCase();
  if (upper === 'BLOCKER' || upper === 'CRITICAL') {
    return { severity: 'critical', drifted: false, rawTerm };
  }
  if (upper === 'WARNING') {
    return { severity: 'warning', drifted: false, rawTerm };
  }
  if (upper === 'INFO') {
    return { severity: 'info', drifted: false, rawTerm };
  }
  if (DRIFT_SEVERITIES.has(upper) || upper.length > 0) {
    return { severity: null, drifted: true, rawTerm };
  }
  const fromPrefix = normalizePrefix(prefix);
  if (fromPrefix !== null) {
    return { severity: fromPrefix, drifted: false, rawTerm };
  }
  return { severity: null, drifted: false, rawTerm };
}

/** Identify drifted schema field names (`finding`, `affected_field`, `suggested_fix`). */
export function detectFindingFieldDrift(rawRecord: Readonly<Record<string, unknown>>): readonly string[] {
  const found: string[] = [];
  for (const key of DRIFT_FIELD_NAMES) {
    if (Object.prototype.hasOwnProperty.call(rawRecord, key)) {
      found.push(key);
    }
  }
  return found;
}

/** Aggregate counts per canonical severity level (post-downgrade, pre-downgrade, and drift). */
export function aggregateSeverityCounts(
  findings: readonly Pick<NormalizedFinding, 'severity' | 'preDowngradeSeverity' | 'driftDetected'>[],
): SeverityCounts {
  let criticalCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  let preCriticalCount = 0;
  let preWarningCount = 0;
  let preInfoCount = 0;
  let driftCount = 0;

  for (const f of findings) {
    if (f.severity === 'critical') criticalCount += 1;
    else if (f.severity === 'warning') warningCount += 1;
    else infoCount += 1;

    const pre = f.preDowngradeSeverity ?? f.severity;
    if (pre === 'critical') preCriticalCount += 1;
    else if (pre === 'warning') preWarningCount += 1;
    else preInfoCount += 1;

    if (f.driftDetected) driftCount += 1;
  }

  return {
    criticalCount,
    warningCount,
    infoCount,
    total: criticalCount + warningCount + infoCount,
    driftCount,
    preDowngrade: {
      criticalCount: preCriticalCount,
      warningCount: preWarningCount,
      infoCount: preInfoCount,
      total: preCriticalCount + preWarningCount + preInfoCount,
    },
  };
}

/** Build conservative alias key for cross-round and cross-format matching. */
export function buildFindingAliasKey(
  finding: Pick<NormalizedFinding, 'sourceKind' | 'evidenceFile' | 'evidenceLine' | 'dimension' | 'plan' | 'requiredProperty'>,
): string | null {
  const dim = finding.dimension.trim().toLowerCase();
  if (!dim) return null;
  if (finding.sourceKind === 'code') {
    const file = finding.evidenceFile?.replace(/\\/g, '/').trim();
    if (!file) return null;
    const lineBucket = typeof finding.evidenceLine === 'number' ? Math.floor(finding.evidenceLine / 15) : 'na';
    return `code:${file}:${lineBucket}:${dim}`;
  }
  const plan = finding.plan?.trim();
  const prop = finding.requiredProperty?.trim().toLowerCase();
  return plan && prop ? `plan:${plan}:${dim}:${prop}` : null;
}

const SEVERITY_RANK: Readonly<Record<CanonicalSeverity, number>> = {
  critical: 3,
  warning: 2,
  info: 1,
};

function mergeFindingMaxSeverity(
  existing: NormalizedFinding,
  incoming: NormalizedFinding,
): NormalizedFinding {
  const maxPre =
    SEVERITY_RANK[incoming.preDowngradeSeverity] > SEVERITY_RANK[existing.preDowngradeSeverity]
      ? incoming.preDowngradeSeverity
      : existing.preDowngradeSeverity;
  const maxSev =
    SEVERITY_RANK[incoming.severity] > SEVERITY_RANK[existing.severity]
      ? incoming.severity
      : existing.severity;
  const mergedDrift = existing.driftDetected || incoming.driftDetected;
  const mergedDriftFields = [...new Set([...existing.driftFields, ...incoming.driftFields])];
  const mergedDowngraded = existing.downgraded || incoming.downgraded;
  const evidenceStatus =
    existing.evidenceStatus && existing.evidenceStatus !== 'verified'
      ? existing.evidenceStatus
      : incoming.evidenceStatus ?? existing.evidenceStatus;
  if (
    maxPre === existing.preDowngradeSeverity &&
    maxSev === existing.severity &&
    mergedDrift === existing.driftDetected &&
    mergedDriftFields.length === existing.driftFields.length &&
    mergedDowngraded === existing.downgraded &&
    evidenceStatus === existing.evidenceStatus
  ) {
    return existing;
  }
  return {
    ...existing,
    severity: maxSev,
    preDowngradeSeverity: maxPre,
    driftDetected: mergedDrift,
    driftFields: mergedDriftFields,
    downgraded: mergedDowngraded,
    ...(evidenceStatus ? { evidenceStatus } : {}),
  };
}

/**
 * Deduplicate raw findings against `review-history.cts` ledger findings.
 * Ledger disposition and status win when both formats represent the same issue,
 * while merging duplicate IDs/aliases with severity-max (`critical > warning > info`).
 */
export function deduplicateCrossFormatFindings(
  rawFindings: readonly NormalizedFinding[],
  ledgerFindings: readonly NormalizedFinding[],
): NormalizedFinding[] {
  const result: NormalizedFinding[] = [];
  const indexById = new Map<string, number>();
  const indexByAlias = new Map<string, number>();
  const pushOrMerge = (f: NormalizedFinding): void => {
    if (f.id && indexById.has(f.id)) {
      const idx = indexById.get(f.id)!;
      result[idx] = mergeFindingMaxSeverity(result[idx], f);
      return;
    }
    const alias = buildFindingAliasKey(f);
    if (alias && indexByAlias.has(alias)) {
      const idx = indexByAlias.get(alias)!;
      result[idx] = mergeFindingMaxSeverity(result[idx], f);
      return;
    }
    const idx = result.length;
    result.push(f);
    if (f.id) indexById.set(f.id, idx);
    if (alias && !indexByAlias.has(alias)) indexByAlias.set(alias, idx);
  };
  for (const f of ledgerFindings) {
    pushOrMerge(f);
  }
  for (const raw of rawFindings) {
    pushOrMerge(raw);
  }
  return result;
}

/**
 * Map `review-lane-runner.cts` `LaneRunResult` into strict `ok` vs `dispatch_failed`.
 * Ensures `ok: true` with `stubbed: true`, timeouts, non-zero exits, or empty outputs
 * are never misclassified as 0-issue passes.
 */
export function mapLaneOutcomeToDispatchStatus(
  result: LaneRunResult,
  execOutcome: LaneExecOutcome = {},
): DispatchStatus {
  if (!result.ok) {
    const reason: DispatchFailureReason =
      execOutcome.idleTimedOut === true
        ? 'idle_timeout'
        : execOutcome.errorCode === 'ETIMEDOUT'
          ? 'timeout'
          : 'unavailable';
    return {
      kind: 'dispatch_failed',
      slug: result.slug,
      reason,
      detail: result.detail ?? result.reason ?? 'lane unavailable',
      ...(result.reviewPath ? { reviewPath: result.reviewPath } : {}),
    };
  }

  if (result.stubbed) {
    const reason: DispatchFailureReason =
      execOutcome.idleTimedOut === true
        ? 'idle_timeout'
        : execOutcome.errorCode === 'ETIMEDOUT'
          ? 'timeout'
          : typeof execOutcome.status === 'number' && execOutcome.status !== 0
            ? 'non_zero_exit'
            : 'empty_output';
    return {
      kind: 'dispatch_failed',
      slug: result.slug,
      reason,
      detail: result.detail ?? `lane produced diagnostic stub (${reason})`,
      ...(result.reviewPath ? { reviewPath: result.reviewPath } : {}),
    };
  }

  if (
    execOutcome.idleTimedOut === true ||
    execOutcome.errorCode === 'ETIMEDOUT' ||
    (typeof execOutcome.status === 'number' && execOutcome.status !== 0)
  ) {
    const reason: DispatchFailureReason =
      execOutcome.idleTimedOut === true
        ? 'idle_timeout'
        : execOutcome.errorCode === 'ETIMEDOUT'
          ? 'timeout'
          : 'non_zero_exit';
    return {
      kind: 'dispatch_failed',
      slug: result.slug,
      reason,
      detail: result.detail ?? `lane execution failed (${reason})`,
      ...(result.reviewPath ? { reviewPath: result.reviewPath } : {}),
    };
  }

  if (
    execOutcome.emptyOutput === true ||
    (typeof execOutcome.reviewText === 'string' && execOutcome.reviewText.trim().length === 0)
  ) {
    return {
      kind: 'dispatch_failed',
      slug: result.slug,
      reason: 'empty_output',
      detail: 'lane returned empty output',
      ...(result.reviewPath ? { reviewPath: result.reviewPath } : {}),
    };
  }

  return {
    kind: 'ok',
    slug: result.slug,
    ...(result.reviewPath ? { reviewPath: result.reviewPath } : {}),
  };
}

const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'missing', 'check']);

function meaningfulTokens(text: string): Set<string> {
  let cleaned = text;
  for (const cite of extractCitations(text)) {
    cleaned = cleaned.split(cite.text).join(' ');
  }
  const words = cleaned.toLowerCase().split(/[^a-z0-9_]+/);
  const out = new Set<string>();
  for (const w of words) {
    if (w.length >= 3 && !STOPWORDS.has(w)) out.add(w);
  }
  return out;
}

function codeAliasCompatible(prev: NormalizedFinding, curr: NormalizedFinding): boolean {
  if (prev.sourceKind !== 'code' || curr.sourceKind !== 'code') return true;
  if (
    typeof prev.evidenceLine === 'number' &&
    typeof curr.evidenceLine === 'number' &&
    Math.abs(prev.evidenceLine - curr.evidenceLine) <= 15
  ) {
    return true;
  }
  const prevTokens = meaningfulTokens(`${prev.title ?? ''} ${prev.description}`);
  const currTokens = meaningfulTokens(`${curr.title ?? ''} ${curr.description}`);
  for (const tok of currTokens) {
    if (prevTokens.has(tok)) return true;
  }
  return false;
}
/**
 * Track per-finding `recurrence` across rounds using exact ID first, then conservative
 * alias key matching (same-file code findings require ±15 lines or overlapping title tokens).
 */
export function trackFindingRecurrence(
  previousFindings: readonly NormalizedFinding[],
  currentFindings: readonly NormalizedFinding[],
): NormalizedFinding[] {
  const prevById = new Map<string, NormalizedFinding>();
  const prevByAlias = new Map<string, NormalizedFinding[]>();
  const consumed = new Set<number>();
  const indexByRef = new Map<NormalizedFinding, number>();

  previousFindings.forEach((f, idx) => {
    indexByRef.set(f, idx);
    if (f.id) prevById.set(f.id, f);
    const alias = buildFindingAliasKey(f);
    if (alias) {
      const list = prevByAlias.get(alias) ?? [];
      list.push(f);
      prevByAlias.set(alias, list);
    }
  });

  return currentFindings.map((curr) => {
    let matched: NormalizedFinding | undefined;
    if (curr.id) {
      const candidate = prevById.get(curr.id);
      if (candidate !== undefined) {
        const idx = indexByRef.get(candidate);
        if (idx !== undefined && !consumed.has(idx)) {
          consumed.add(idx);
          matched = candidate;
        }
      }
    }
    if (matched === undefined) {
      const alias = buildFindingAliasKey(curr);
      if (alias) {
        const candidates = prevByAlias.get(alias) ?? [];
        for (const candidate of candidates) {
          const idx = indexByRef.get(candidate);
          if (idx !== undefined && !consumed.has(idx) && codeAliasCompatible(candidate, curr)) {
            consumed.add(idx);
            matched = candidate;
            break;
          }
        }
      }
    }
    return {
      ...curr,
      recurrence: matched ? matched.recurrence + 1 : 1,
    };
  });
}

function prefixOfFindingId(id: string): string | undefined {
  const dash = id.indexOf('-');
  return dash > 0 ? id.slice(0, dash) : undefined;
}

function openFindingToNormalized(open: OpenFinding): NormalizedFinding {
  const norm = normalizeSeverity(open.severity, prefixOfFindingId(open.id));
  const missingOrDrifted = !norm.severity || norm.drifted;
  const severity: CanonicalSeverity = missingOrDrifted ? 'critical' : norm.severity!;
  const text = open.text ?? open.title ?? '';
  const citations = extractCitations(text);
  const firstCitation = citations[0];
  return {
    id: open.id,
    sourceKind: 'code',
    severity,
    preDowngradeSeverity: severity,
    downgraded: false,
    dimension: 'code-review',
    ...(open.title ? { title: open.title } : {}),
    description: text,
    ...(firstCitation ? { evidenceFile: firstCitation.path, evidenceLine: firstCitation.line } : {}),
    recurrence: 1,
    disposition: 'open',
    driftDetected: missingOrDrifted,
    driftFields: missingOrDrifted ? ['severity'] : [],
  };
}

const CURRENT_HEADING_RE = /^###[ \t]+((?:CR|BL|WR|IN)-\d+)(?:[ \t]*:[ \t]*(.*))?[ \t]*$/;

/** Parse `### CR|BL|WR|IN-NN` findings from the current REVIEW.md text. */
export function parseCurrentReviewFindings(reviewText: string): NormalizedFinding[] {
  const lines = reviewText.replace(/\r\n|\r/g, '\n').split('\n');
  const out: NormalizedFinding[] = [];
  let activeId: string | null = null;
  let activeTitle = '';
  let bodyLines: string[] = [];

  const flush = (): void => {
    if (!activeId) return;
    const prefix = prefixOfFindingId(activeId);
    const body = bodyLines.join('\n').trim();
    const text = body.length > 0 ? body : activeTitle;
    const declaredMatch =
      /(?:^|\s)(?:\[(BLOCKER|CRITICAL|WARNING|INFO|FATAL)\]|(?:\*\*Severity:\*\*|\bseverity\s*:)\s*([A-Za-z]+)\b)/i.exec(
        `${activeTitle}\n${body}`,
      );
    const declaredRaw = (declaredMatch?.[1] ?? declaredMatch?.[2] ?? '').trim();
    const norm = normalizeSeverity(declaredRaw, prefix);
    const prefixMismatchDrift =
      (prefix === 'WR' || prefix === 'IN') &&
      /^(?:BLOCKER|CRITICAL)$/i.test(declaredRaw);
    const severity: CanonicalSeverity = norm.drifted ? 'critical' : (norm.severity ?? 'warning');
    const firstCitation = extractCitations(text)[0];
    out.push({
      id: activeId,
      sourceKind: 'code',
      severity,
      preDowngradeSeverity: severity,
      downgraded: false,
      dimension: 'code-review',
      ...(activeTitle ? { title: activeTitle } : {}),
      description: text,
      ...(firstCitation ? { evidenceFile: firstCitation.path, evidenceLine: firstCitation.line } : {}),
      recurrence: 1,
      disposition: 'open',
      driftDetected: norm.drifted || prefixMismatchDrift,
      driftFields: norm.drifted || prefixMismatchDrift ? ['severity'] : [],
    });
  };

  for (const line of lines) {
    const m = CURRENT_HEADING_RE.exec(line);
    if (m) {
      flush();
      activeId = m[1];
      activeTitle = (m[2] ?? '').trim();
      bodyLines = [];
    } else if (activeId !== null && /^##[ \t]+/.test(line)) {
      flush();
      activeId = null;
      activeTitle = '';
      bodyLines = [];
    } else if (activeId !== null) {
      bodyLines.push(line);
    }
  }
  flush();
  return out;
}

function readCurrentReviewFindingsFromDir(phaseDir: string): NormalizedFinding[] {
  try {
    const entries = fs.readdirSync(phaseDir);
    const reviewFile = entries.find((name) => name.endsWith('-REVIEW.md'));
    if (!reviewFile) return [];
    const content = fs.readFileSync(path.resolve(phaseDir, reviewFile), 'utf8');
    return parseCurrentReviewFindings(content);
  } catch {
    return [];
  }
}

/**
 * Reuse `src/review-history.cts` (`computeOpenFindings`, `computeIdSeed`, `checkReviewIds`)
 * to load carried + current-round open findings, seed/validate IDs, and attach `recurrence`.
 */
export function loadOpenFindingsWithHistory(
  phaseDir: string,
  opts: {
    scope?: FixScope;
    fixReportPath?: string;
    previousFindings?: readonly NormalizedFinding[];
    includeCurrentReview?: boolean;
  } = {},
):
  | {
      readonly ok: true;
      readonly findings: NormalizedFinding[];
      readonly idSeed: IdSeed;
      readonly idCheck: ReturnType<typeof checkReviewIds>;
    }
  | { readonly ok: false; readonly error: string } {
  const openRes = computeOpenFindings(phaseDir, {
    scope: opts.scope ?? 'all',
    ...(opts.fixReportPath ? { fixReportPath: opts.fixReportPath } : {}),
  });
  if (!openRes.ok) return openRes;

  const seedRes = computeIdSeed(phaseDir);
  if ('ok' in seedRes) return seedRes;

  const idCheck = checkReviewIds(phaseDir);
  if (!idCheck.ok) return idCheck;

  const carried = openRes.findings.map(openFindingToNormalized);
  const combined =
    opts.includeCurrentReview === false
      ? carried
      : deduplicateCrossFormatFindings(readCurrentReviewFindingsFromDir(phaseDir), carried);

  const tracked = opts.previousFindings
    ? trackFindingRecurrence(opts.previousFindings, combined)
    : combined;

  return {
    ok: true,
    findings: tracked,
    idSeed: seedRes,
    idCheck,
  };
}

function downgradeOneLevel(severity: CanonicalSeverity): CanonicalSeverity {
  if (severity === 'critical') return 'warning';
  if (severity === 'warning') return 'info';
  return 'info';
}

function countTextLines(content: string): number {
  if (content.length === 0) return 0;
  const normalized = content.replace(/\r\n|\r/g, '\n');
  const lines = normalized.split('\n');
  return normalized.endsWith('\n') ? lines.length - 1 : lines.length;
}

function readRepoFileBounded(relPath: string, ctx: EvidenceVerifyContext): string | null {
  if (ctx.readFileBounded) return ctx.readFileBounded(relPath);
  if (!ctx.repoRoot) return null;
  const safePath = tryWithinRoot(relPath, ctx.repoRoot, PathAcceptance.RelativeOnly);
  if (safePath === null) return null;
  try {
    const stat = fs.statSync(safePath);
    if (!stat.isFile() || stat.size > MAX_VERIFY_FILE_BYTES) return null;
    return fs.readFileSync(safePath, 'utf8');
  } catch {
    return null;
  }
}

function checkRepoFileExists(relPath: string, ctx: EvidenceVerifyContext): boolean {
  if (ctx.fileExists) return ctx.fileExists(relPath);
  if (!ctx.repoRoot) return false;
  const safePath = tryWithinRoot(relPath, ctx.repoRoot, PathAcceptance.RelativeOnly);
  if (safePath === null) return false;
  try {
    return fs.statSync(safePath).isFile();
  } catch {
    return false;
  }
}

function verifyCodeFindingEvidence(
  finding: NormalizedFinding,
  ctx: EvidenceVerifyContext,
): string | null {
  const probeText =
    finding.evidenceFile && typeof finding.evidenceLine === 'number'
      ? `${finding.evidenceFile}:${finding.evidenceLine} ${finding.description}`
      : finding.description;

  const stamped = stampUngroundedReview(probeText);
  const citations = extractCitations(probeText);
  if (stamped !== probeText || citations.length === 0) {
    return 'missing file:line citation';
  }

  if (!ctx.repoRoot && !ctx.fileExists && !ctx.readFileBounded) {
    return null;
  }

  for (const cite of citations) {
    if (!checkRepoFileExists(cite.path, ctx)) {
      return `cited file does not exist: ${cite.path}`;
    }
    const content = readRepoFileBounded(cite.path, ctx);
    if (content !== null) {
      const totalLines = countTextLines(content);
      const maxLine = cite.end ?? cite.line;
      if (cite.line < 1 || maxLine > totalLines) {
        return `cited line out of range: ${cite.text} (file has ${totalLines} lines)`;
      }
    }
  }
  return null;
}

function verifyPlanFindingEvidence(
  finding: NormalizedFinding,
  ctx: EvidenceVerifyContext,
): string | null {
  if (!finding.plan || !finding.requiredProperty || !finding.description.trim()) {
    return 'missing plan, required_property, or description';
  }
  if (!ctx.phaseDir) return null;

  const planFiles = scanPhasePlans(ctx.phaseDir).planFiles;
  const targetPlan = finding.plan;
  const matchingPlanFile = planFiles.find(
    (name: string) => name === `${targetPlan}-PLAN.md` || name === targetPlan,
  );
  if (!matchingPlanFile) {
    return `cited plan does not exist on disk: ${targetPlan}`;
  }

  if (!finding.task) return null;

  try {
    const planPath = path.resolve(ctx.phaseDir, matchingPlanFile);
    const content = fs.readFileSync(planPath, 'utf8');
    const taskBoundaryRe = new RegExp(
      `(?:^|[^A-Za-z0-9_])${escapeRegex(finding.task)}(?![A-Za-z0-9_])`,
    );
    if (!taskBoundaryRe.test(content)) {
      return `cited task not found in ${matchingPlanFile}: ${finding.task}`;
    }
  } catch {
    return `unable to read ${matchingPlanFile}`;
  }
  return null;
}

/**
 * Verify evidence for code or plan findings.
 * Missing/invalid evidence applies a one-level downgrade (`critical -> warning`,
 * `warning -> info`) while preserving `preDowngradeSeverity`.
 */
export function verifyFindingEvidence(
  finding: NormalizedFinding,
  ctx: EvidenceVerifyContext = {},
): NormalizedFinding {
  const hasCodeCtx = Boolean(ctx.repoRoot || ctx.fileExists || ctx.readFileBounded);
  const hasPlanCtx = Boolean(ctx.phaseDir);
  const failureReason =
    finding.sourceKind === 'code'
      ? verifyCodeFindingEvidence(finding, ctx)
      : verifyPlanFindingEvidence(finding, ctx);

  if (failureReason === null) {
    const isChecked = finding.sourceKind === 'code' ? hasCodeCtx : hasPlanCtx;
    if (!isChecked) {
      const uncheckedDowngraded = downgradeOneLevel(finding.preDowngradeSeverity);
      return {
        ...finding,
        severity: uncheckedDowngraded,
        downgraded: uncheckedDowngraded !== finding.preDowngradeSeverity,
        downgradeReason: 'evidence unchecked (no repository/phase verification context)',
        evidenceStatus: 'unchecked',
      };
    }
    return {
      ...finding,
      evidenceStatus: 'verified',
    };
  }

  const downgradedSeverity = downgradeOneLevel(finding.preDowngradeSeverity);
  return {
    ...finding,
    severity: downgradedSeverity,
    downgraded: downgradedSeverity !== finding.preDowngradeSeverity,
    downgradeReason: failureReason,
    evidenceStatus: downgradedSeverity !== finding.preDowngradeSeverity ? 'downgraded' : 'verified',
  };
}

/**
 * Parse `plan-phase` checker `## Issues` YAML/structured markdown blocks into `NormalizedFinding[]`.
 */
export function parsePlanIssuesToFindings(markdownText: string): NormalizedFinding[] {
  const normalized = markdownText.replace(/\r\n|\r/g, '\n');
  const lines = normalized.split('\n');
  const out: NormalizedFinding[] = [];
  let inIssues = false;
  let current: Record<string, string> | null = null;
  let idx = 0;

  const flush = (): void => {
    if (!current) return;
    idx += 1;
    const rawSev = (current.severity ?? current.level ?? '').trim().toUpperCase();
    const missingSeverity = rawSev.length === 0;
    const norm = missingSeverity
      ? { severity: null, drifted: true, reason: 'Missing severity' }
      : normalizeSeverity(rawSev, undefined);
    const prefix = rawSev === 'BLOCKER' ? 'BL' : rawSev === 'INFO' ? 'IN' : rawSev === 'WARNING' ? 'WR' : 'BL';
    const severity: CanonicalSeverity = norm.severity ?? 'critical';
    const id = current.id || `${prefix}-PLAN-${idx}`;
    const rawDesc = current.description || current.issue || current.title || '';
    const missingDesc = !rawDesc.trim();
    const desc = missingDesc ? `Issue entry missing description (${id})` : rawDesc;
    const driftFields: string[] = [];
    if (missingSeverity || norm.drifted) driftFields.push('severity');
    const idPrefix = prefixOfFindingId(id);
    if ((idPrefix === 'WR' || idPrefix === 'IN') && (rawSev === 'BLOCKER' || rawSev === 'CRITICAL')) {
      if (!driftFields.includes('severity')) driftFields.push('severity');
    }
    if (missingDesc) driftFields.push('description');
    const prefixSeverityDrift = driftFields.includes('severity');
    out.push({
      id,
      sourceKind: 'plan',
      severity: missingDesc || missingSeverity || norm.drifted ? 'critical' : severity,
      preDowngradeSeverity: missingDesc || missingSeverity || norm.drifted ? 'critical' : severity,
      downgraded: false,
      dimension: current.dimension || 'plan-check',
      ...(current.plan ? { plan: current.plan } : {}),
      ...(current.task ? { task: current.task } : {}),
      ...(current.required_property ? { requiredProperty: current.required_property } : {}),
      ...(current.title ? { title: current.title } : {}),
      description: desc,
      recurrence: 1,
      disposition: 'open',
      driftDetected: norm.drifted || missingDesc || missingSeverity || prefixSeverityDrift,
      driftFields,
    });
    current = null;
  };

  for (const line of lines) {
    if (/^##[ \t]+Issues\b/i.test(line)) {
      inIssues = true;
      continue;
    }
    if (inIssues && /^##[ \t]+/.test(line)) {
      flush();
      inIssues = false;
      continue;
    }
    if (!inIssues) continue;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('```')) continue;
    if (/^-\s+/.test(trimmed)) {
      const rest = trimmed.replace(/^-\s+/, '');
      const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(rest);
      if (kv) {
        flush();
        current = { [kv[1].toLowerCase()]: kv[2].replace(/^["']|["']$/g, '').trim() };
        continue;
      }
      const bracketed = /^\[(BLOCKER|WARNING|INFO)\]\s*(.*)$/i.exec(rest);
      if (bracketed) {
        flush();
        current = { severity: bracketed[1].toUpperCase(), description: bracketed[2].trim() };
        continue;
      }
    }
    if (current) {
      const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(trimmed);
      if (kv) {
        current[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '').trim();
      }
    }
  }
  flush();
  return out;
}

export type ParseCheckOutputResult =
  | { readonly ok: true; readonly findings: NormalizedFinding[]; readonly explicitPass: boolean }
  | { readonly ok: false; readonly reason: 'unparseable_output'; readonly detail: string };

function stripQuotedAndFencedLines(rawText: string): string {
  const lines = rawText.replace(/\r\n|\r/g, '\n').split('\n');
  const kept: string[] = [];
  let fenceChar: '`' | '~' | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const ch = fenceMatch[1][0] as '`' | '~';
      if (fenceChar === null) {
        fenceChar = ch;
        continue;
      }
      if (fenceChar === ch) {
        fenceChar = null;
        continue;
      }
    }
    if (fenceChar !== null) continue;
    if (/^(?: {4}|\t)/.test(line)) continue;
    if (/^>/.test(trimmed)) continue;
    kept.push(trimmed);
  }
  return kept.join('\n').trim();
}

/**
 * Strict pass-marker check: strips ```/~~~ fences, 4-space/tab indented code blocks, and `>` blockquotes;
 * rejects negated/contradictory prose; requires `## Result` (plan-check) or `## Summary` (code-review)
 * immediately followed by standalone `VERIFICATION PASSED`, `PASSED`, `NO ISSUES`, `NO ISSUES FOUND`,
 * `0 ISSUES` (plus `CLEAN`, `LGTM` for `code-review`), or unquoted/unfenced `status: passed|clean`.
 */
function hasExplicitPassMarker(mode: 'plan-check' | 'code-review', rawText: string): boolean {
  const cleaned = stripQuotedAndFencedLines(rawText);
  if (!cleaned) return false;
  if (
    /\b(?:NOT\s+(?:YET\s+)?PASSED|NOT\s+(?:YET\s+)?CLEAN|NEVER\s+PASSED|FAILED|FAILING|BLOCKERS?\s+REMAIN|ISSUES?\s+REMAIN|STILL\s+BROKEN|BUT\s+NOW|NO\s+LONGER|UNRESOLVED)\b/i.test(
      cleaned,
    ) ||
    /(?:^|\n)\s*(?:CRITICAL|BLOCKER)\s*:/i.test(cleaned) ||
    /(?:PASSED|CLEAN|LGTM)\s*\?/i.test(cleaned)
  ) {
    return false;
  }
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^<!--.*-->$/.test(l));
  if (lines.length === 0) return false;

  const headingPassRe =
    mode === 'plan-check'
      ? /^(?:VERIFICATION PASSED|PASSED|NO ISSUES(?: FOUND)?|0 ISSUES)\.?$/i
      : /^(?:NO ISSUES(?: FOUND)?|0 ISSUES|CLEAN|PASSED|LGTM)\.?$/i;
  const statusMetaRe = /^status:\s*(?:passed|clean)\.?$/i;
  const headingRe = mode === 'plan-check' ? /^##\s*Result\s*$/i : /^##\s*Summary\s*$/i;
  const verdictPassRe = /^(?:\*{1,2})?VERDICT:(?:\*{1,2})?[ \t]*(?:\*{1,2})?PASS(?:\*{1,2})?$/i;
  const verdictFailRe = /^(?:\*{1,2})?VERDICT:(?:\*{1,2})?[ \t]*(?:\*{1,2})?FAIL(?:\*{1,2})?$/i;

  if (lines.some((l) => verdictFailRe.test(l))) {
    return false;
  }

  for (let i = 0; i < lines.length; i += 1) {
    if (verdictPassRe.test(lines[i])) {
      return true;
    }
    if (statusMetaRe.test(lines[i])) {
      const prevQuote = i > 0 && /^["'`]+$/.test(lines[i - 1]);
      const nextQuote = i + 1 < lines.length && /^["'`]+$/.test(lines[i + 1]);
      if (!prevQuote && !nextQuote) {
        return true;
      }
    }
    if (headingRe.test(lines[i]) && i + 1 < lines.length && headingPassRe.test(lines[i + 1])) {
      return true;
    }
  }
  return false;
}

/**
 * Fail-closed parser for `check` / `code-review` outputs:
 * rejects unparseable prose that has neither structured findings nor an explicit PASS/clean marker.
 */
export function parseCheckOutput(
  mode: 'plan-check' | 'code-review',
  rawText: string,
): ParseCheckOutputResult {
  const text = rawText.trim();
  if (!text) {
    return { ok: false, reason: 'unparseable_output', detail: 'Empty check output' };
  }
  if (mode === 'plan-check') {
    const findings = parsePlanIssuesToFindings(text);
    if (findings.length > 0) {
      return { ok: true, findings, explicitPass: false };
    }
    if (hasExplicitPassMarker('plan-check', text)) {
      return { ok: true, findings: [], explicitPass: true };
    }
    return {
      ok: false,
      reason: 'unparseable_output',
      detail: 'Plan check output contained neither ## Issues entries nor an explicit PASS marker',
    };
  }
  const findings = parseCurrentReviewFindings(text);
  if (findings.length > 0) {
    return { ok: true, findings, explicitPass: false };
  }
  if (hasExplicitPassMarker('code-review', text)) {
    return { ok: true, findings: [], explicitPass: true };
  }
  return {
    ok: false,
    reason: 'unparseable_output',
    detail: 'Code review output contained neither ### CR/BL/WR/IN-NN findings nor an explicit clean/pass marker',
  };
}
