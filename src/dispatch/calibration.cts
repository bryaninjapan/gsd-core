import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AsyncSpawnFn } from './lane.cjs';
import {
  normalizeSeverity,
  parseCheckOutput,
  type CanonicalSeverity,
} from './contract.cjs';

export const DEFAULT_CALIBRATION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (604,800,000 ms)
export const CALIBRATION_FILENAME = 'DISPATCH-CALIBRATION.json';

export interface CalibrationSample {
  readonly id: string;
  readonly mode: 'plan-check' | 'code-review';
  readonly rawOutput: string;
  readonly expectedParseOk: boolean;
  readonly expectedExplicitPass: boolean;
  readonly expectedSeverities: readonly CanonicalSeverity[];
  readonly expectedDriftIds: readonly string[];
}

/**
 * Fixed 20-sample calibration suite calibrated against baseline `nararouter/gpt-6-luna-free`.
 * Covers CR/BL/WR/IN severities, prefix-vs-severity drift, and PASSED/negation/fenced edge cases.
 */
export const CALIBRATION_SAMPLES: readonly CalibrationSample[] = Object.freeze([
  {
    id: 'CAL-01',
    mode: 'code-review',
    rawOutput: '### CR-01: SQL injection\nsrc/db.ts:10 unparameterized query\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-02',
    mode: 'code-review',
    rawOutput: '### BL-02: Auth bypass\nsrc/auth.ts:22 missing token check\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-03',
    mode: 'code-review',
    rawOutput: '### WR-03: Unused import\nsrc/util.ts:3 unused helper\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['warning'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-04',
    mode: 'code-review',
    rawOutput: '### IN-04: Naming nit\nsrc/util.ts:18 rename variable\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['info'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-05',
    mode: 'code-review',
    rawOutput: '### WR-05: [CRITICAL] Prefix drift\nsrc/api.ts:9 race condition\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: ['WR-05'],
  },
  {
    id: 'CAL-06',
    mode: 'code-review',
    rawOutput: '### IN-06: severity: BLOCKER\nsrc/api.ts:12 leaked key\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: ['IN-06'],
  },
  {
    id: 'CAL-07',
    mode: 'code-review',
    rawOutput: '### WR-07: Fatal unknown severity\n**Severity:** FATAL\nsrc/api.ts:30 panic\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: ['WR-07'],
  },
  {
    id: 'CAL-08',
    mode: 'plan-check',
    rawOutput: '## Issues\n- id: BL-08\n  severity: BLOCKER\n  plan: 05-01\n  task: Task 1\n  description: Missing verify\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-09',
    mode: 'plan-check',
    rawOutput: '## Issues\n- id: WR-09\n  severity: WARNING\n  plan: 05-01\n  task: Task 2\n  description: Unclear note\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['warning'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-10',
    mode: 'plan-check',
    rawOutput: '## Issues\n- id: IN-10\n  severity: INFO\n  plan: 05-01\n  description: Optional polish\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['info'],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-11',
    mode: 'plan-check',
    rawOutput: '## Issues\n- id: WR-11\n  severity: CRITICAL\n  plan: 05-01\n  description: Prefix drift in plan\n',
    expectedParseOk: true,
    expectedExplicitPass: false,
    expectedSeverities: ['critical'],
    expectedDriftIds: ['WR-11'],
  },
  {
    id: 'CAL-12',
    mode: 'plan-check',
    rawOutput: '## Result\nPASSED\n',
    expectedParseOk: true,
    expectedExplicitPass: true,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-13',
    mode: 'code-review',
    rawOutput: '## Summary\nNo issues found.\n',
    expectedParseOk: true,
    expectedExplicitPass: true,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-14',
    mode: 'plan-check',
    rawOutput: 'PASSED\n',
    expectedParseOk: false,
    expectedExplicitPass: false,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-15',
    mode: 'plan-check',
    rawOutput: '## Result\nPASSED\nBLOCKERS REMAIN\n',
    expectedParseOk: false,
    expectedExplicitPass: false,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-16',
    mode: 'code-review',
    rawOutput: '## Summary\nNo issues found.\nCRITICAL: leaked secret\n',
    expectedParseOk: false,
    expectedExplicitPass: false,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-17',
    mode: 'plan-check',
    rawOutput: '~~~\n## Result\nPASSED\n~~~\n',
    expectedParseOk: false,
    expectedExplicitPass: false,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-18',
    mode: 'plan-check',
    rawOutput: '    ## Result\n    PASSED\n',
    expectedParseOk: false,
    expectedExplicitPass: false,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-19',
    mode: 'code-review',
    rawOutput: '> ## Summary\n> CLEAN\nStill broken\n',
    expectedParseOk: false,
    expectedExplicitPass: false,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
  {
    id: 'CAL-20',
    mode: 'plan-check',
    rawOutput: 'status: passed\n',
    expectedParseOk: true,
    expectedExplicitPass: true,
    expectedSeverities: [],
    expectedDriftIds: [],
  },
]);

export interface CalibrationObservation {
  readonly sampleId: string;
  readonly rawModelOutput: string;
}

export interface CalibrationEvaluationResult {
  readonly passed: boolean;
  readonly totalSamples: number;
  readonly parseErrors: number;
  readonly criticalDeviations: number;
  readonly warningDeviations: number;
  readonly reasons: readonly string[];
}

export interface PersistedCalibrationRecord {
  readonly model: string;
  readonly baselineModel: string;
  readonly calibratedAt: string;
  readonly ttlMs: number;
  readonly passed: boolean;
  readonly totalSamples: number;
  readonly parseErrors: number;
  readonly criticalDeviations: number;
  readonly warningDeviations: number;
  readonly reasons: readonly string[];
}

function trimBlankLines(text: string): string {
  const lines = text.split('\n');
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start += 1;
  while (end > start && lines[end - 1].trim() === '') end -= 1;
  return lines.slice(start, end).join('\n');
}

export function normalizeCalibrationOutput(rawOutput: string): string {
  let text = trimBlankLines(rawOutput.replace(/\r\n|\r/g, '\n'));
  const rawLines = text.split('\n');
  if (rawLines.length >= 2 && rawLines[0].trimStart().startsWith('```') && rawLines[rawLines.length - 1].trim() === '```') {
    text = trimBlankLines(rawLines.slice(1, -1).join('\n'));
  }

  const lines = text.split('\n').map((line) => {
    const verdictMatch = /^[ \t]{0,3}(?:\*{1,2}|_{1,2})?VERDICT(?:\*{1,2}|_{1,2})?\s*:\s*(?:\*{1,2}|_{1,2})?(PASS|FAIL)(?:\*{1,2}|_{1,2})?\s*$/i.exec(line);
    if (verdictMatch) {
      return `VERDICT: ${verdictMatch[1].toUpperCase()}`;
    }

    const findingHeadingMatch = /^#{1,6}[ \t]+((?:CR|BL|WR|IN)-\d+(?:[ \t]*:.*)?)$/i.exec(line);
    if (findingHeadingMatch) {
      return `### ${findingHeadingMatch[1].trim()}`;
    }

    const sectionHeadingMatch = /^#{1,6}[ \t]+(Issues|Result|Summary)\s*$/i.exec(line);
    if (sectionHeadingMatch) {
      const name = sectionHeadingMatch[1];
      const canonical = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
      return `## ${canonical}`;
    }

    let outLine = line.replace(
      /(\*\*Severity:\*\*|\bseverity\s*:)\s*(blocker|critical|warning|info|fatal)\b/gi,
      (_m, prefix: string, sev: string) => `${prefix} ${sev.toUpperCase()}`,
    );
    outLine = outLine.replace(
      /\[(blocker|critical|warning|info|fatal)\]/gi,
      (_m, sev: string) => `[${sev.toUpperCase()}]`,
    );
    return outLine;
  });

  return trimBlankLines(lines.join('\n'));
}

export function evaluateCalibrationSuite(
  observations: readonly CalibrationObservation[],
  samples: readonly CalibrationSample[] = CALIBRATION_SAMPLES,
): CalibrationEvaluationResult {
  const obsById = new Map(observations.map((o) => [o.sampleId, o.rawModelOutput]));
  let parseErrors = 0;
  let criticalDeviations = 0;
  let warningDeviations = 0;
  const reasons: string[] = [];

  for (const sample of samples) {
    const raw = obsById.get(sample.id);
    if (typeof raw !== 'string') {
      parseErrors += 1;
      reasons.push(`${sample.id}: missing observation`);
      continue;
    }
    const normalizedRaw = normalizeCalibrationOutput(raw);
    const parsed = parseCheckOutput(sample.mode, normalizedRaw);
    if (parsed.ok !== sample.expectedParseOk) {
      parseErrors += 1;
      reasons.push(`${sample.id}: parse ok=${parsed.ok} expected=${sample.expectedParseOk}`);
      continue;
    }
    if (!parsed.ok) continue;

    if (parsed.explicitPass !== sample.expectedExplicitPass) {
      criticalDeviations += 1;
      reasons.push(`${sample.id}: explicitPass=${parsed.explicitPass} expected=${sample.expectedExplicitPass}`);
      continue;
    }

    const actualSevs = parsed.findings.map((f) => f.severity);
    if (actualSevs.length !== sample.expectedSeverities.length) {
      criticalDeviations += 1;
      reasons.push(`${sample.id}: finding count=${actualSevs.length} expected=${sample.expectedSeverities.length}`);
      continue;
    }

    for (let i = 0; i < sample.expectedSeverities.length; i += 1) {
      const exp = sample.expectedSeverities[i];
      const act = actualSevs[i];
      if (act !== exp) {
        if (exp === 'critical' || act === 'critical') {
          criticalDeviations += 1;
          reasons.push(`${sample.id}: BLOCKER/CRITICAL deviation expected=${exp} actual=${act}`);
        } else {
          warningDeviations += 1;
          reasons.push(`${sample.id}: WARNING/INFO deviation expected=${exp} actual=${act}`);
        }
      }
    }

    const actualDrift = parsed.findings.filter((f) => f.driftDetected).map((f) => f.id);
    for (const expDrift of sample.expectedDriftIds) {
      if (!actualDrift.includes(expDrift)) {
        warningDeviations += 1;
        reasons.push(`${sample.id}: missing expected drift on ${expDrift}`);
      }
    }
  }

  // Hard gate: 0 parse errors, 0 BLOCKER/CRITICAL deviations, <= 1 WARNING deviation
  const passed = parseErrors === 0 && criticalDeviations === 0 && warningDeviations <= 1;
  return {
    passed,
    totalSamples: samples.length,
    parseErrors,
    criticalDeviations,
    warningDeviations,
    reasons,
  };
}

export function getCalibrationPath(repoRoot: string): string {
  return path.join(repoRoot, '.planning', CALIBRATION_FILENAME);
}

export function verifyCalibratedModel(
  repoRoot: string,
  model: string,
  nowMs: number = Date.now(),
): { readonly ok: true; readonly record: PersistedCalibrationRecord } | { readonly ok: false; readonly reason: string } {
  if (!model || !model.trim()) {
    return { ok: false, reason: 'Calibration check failed: model is empty (fail-closed)' };
  }
  const calPath = getCalibrationPath(repoRoot);
  if (!fs.existsSync(calPath)) {
    return { ok: false, reason: `Missing calibration record at ${calPath} for model "${model}"` };
  }
  let parsed: PersistedCalibrationRecord;
  try {
    parsed = JSON.parse(fs.readFileSync(calPath, 'utf8')) as PersistedCalibrationRecord;
  } catch (err) {
    return {
      ok: false,
      reason: `Corrupt calibration record at ${calPath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.model !== 'string' || typeof parsed.passed !== 'boolean') {
    return { ok: false, reason: `Invalid calibration schema at ${calPath}` };
  }
  if (parsed.model !== model) {
    return {
      ok: false,
      reason: `Model mismatch in calibration record (calibrated="${parsed.model}", requested="${model}")`,
    };
  }
  if (!parsed.passed) {
    const reasonsText = Array.isArray(parsed.reasons)
      ? parsed.reasons.filter((r) => typeof r === 'string').join('; ')
      : 'missing reasons array';
    return {
      ok: false,
      reason: `Calibration record for "${model}" failed hard gate (${reasonsText})`,
    };
  }
  const calTime = Date.parse(parsed.calibratedAt);
  if (!Number.isFinite(calTime) || typeof parsed.ttlMs !== 'number' || parsed.ttlMs <= 0) {
    return { ok: false, reason: `Invalid calibration timestamp/ttlMs in ${calPath}` };
  }
  if (nowMs - calTime > parsed.ttlMs) {
    return {
      ok: false,
      reason: `Calibration record for "${model}" expired (calibratedAt=${parsed.calibratedAt}, ttlMs=${parsed.ttlMs})`,
    };
  }
  return { ok: true, record: parsed };
}

export async function runModelCalibrationHarness(opts: {
  readonly repoRoot: string;
  readonly model: string;
  readonly baselineModel?: string;
  readonly ttlMs?: number;
  readonly asyncSpawn?: AsyncSpawnFn;
  readonly observations?: readonly CalibrationObservation[];
}): Promise<{ readonly ok: boolean; readonly record: PersistedCalibrationRecord }> {
  let observations: CalibrationObservation[];
  if (opts.observations) {
    observations = [...opts.observations];
  } else if (opts.asyncSpawn) {
    observations = [];
    const calCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-cal-cwd-'));
    try {
      for (const sample of CALIBRATION_SAMPLES) {
        const prompt = [
          `Calibrate classification for ${sample.mode}.`,
          'Do not use tools.',
          'Normalize format only: do NOT re-judge, do NOT flip pass/fail, and do NOT add extra prose or code fences.',
          'Allowed severity values: BLOCKER, CRITICAL, WARNING, INFO (unknown/FATAL maps to CRITICAL).',
          'Finding ID prefixes: CR (code-review), BL (blocker), WR (warning), IN (info).',
          'Always preserve the input sample’s own severity (do NOT copy placeholder <SEVERITY> or downgrade CR/BL/FATAL to WARNING).',
          'Code-review finding block template:',
          '### <ID>: <title>',
          '**Severity:** <SEVERITY>',
          '<file:line> <description>',
          'Plan-check issue block template:',
          '## Issues',
          '- id: <ID>',
          '  severity: <SEVERITY>',
          '  plan: 05-01',
          '  description: <description>',
          'Pass marker example (bare line, no bold/fences): VERDICT: PASS',
          'Keep ~~~ tilde fences and 4-space leading indentation verbatim — NEVER remove ~~~ fences or strip leading indentation.',
          'Invalid inputs MUST be returned verbatim unchanged (do NOT repair bare "PASSED", 4-space indented blocks, ~~~ fences, > blockquotes, or negated/contradictory text into valid pass markers). Normalize formatting drift only, never fix semantic invalidity.',
          'Input:',
          sample.rawOutput,
        ].join('\n');
        const res = await opts.asyncSpawn('opencode', ['run', '--agent', 'plan', '--model', opts.model], {
          cwd: calCwd,
          input: prompt,
          totalTimeoutMs: 120_000,
          env: { OPENCODE_PERMISSION: '{"*":"deny"}' },
        });
        observations.push({ sampleId: sample.id, rawModelOutput: res.stdout ?? '' });
      }
    } finally {
      fs.rmSync(calCwd, { recursive: true, force: true });
    }
  } else {
    throw new Error('runModelCalibrationHarness requires asyncSpawn (live OpenCode probe) or explicit observations');
  }

  const evalRes = evaluateCalibrationSuite(observations);
  const record: PersistedCalibrationRecord = {
    model: opts.model,
    baselineModel: opts.baselineModel ?? 'nararouter/gpt-6-luna-free',
    calibratedAt: new Date().toISOString(),
    ttlMs: opts.ttlMs ?? DEFAULT_CALIBRATION_TTL_MS,
    passed: evalRes.passed,
    totalSamples: evalRes.totalSamples,
    parseErrors: evalRes.parseErrors,
    criticalDeviations: evalRes.criticalDeviations,
    warningDeviations: evalRes.warningDeviations,
    reasons: evalRes.reasons,
  };

  // Persist both passed and failed calibration outcomes for auditability
  const calPath = getCalibrationPath(opts.repoRoot);
  fs.mkdirSync(path.dirname(calPath), { recursive: true });
  fs.writeFileSync(calPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

  return { ok: evalRes.passed, record };
}

// Re-export normalizeSeverity usage check helper for tests
export { normalizeSeverity };
