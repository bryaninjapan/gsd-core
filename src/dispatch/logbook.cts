import fs from 'node:fs';
import path from 'node:path';
import type { LoopMode, LoopStateName } from './loop.cjs';
import { splitLines } from '../text-lines.cjs';

export const LOGBOOK_FILENAME = 'DISPATCH-LOGBOOK.jsonl';

export interface LogbookEntry {
  readonly timestamp: string;
  readonly event: 'force_run' | 'round_complete' | 'escalated' | 'converged' | 'failed';
  readonly phase: string;
  readonly mode: LoopMode;
  readonly state?: LoopStateName;
  readonly stateSeq?: number;
  readonly forced?: boolean;
  readonly reason?: string;
}

/**
 * Half-line corruption guard: verify an existing logbook ends with `\n`
 * and its last non-empty line parses as valid JSON before appending.
 */
export function validateLogbookTail(
  logbookPath: string,
): { readonly ok: true; readonly entryCount: number } | { readonly ok: false; readonly error: string } {
  if (!fs.existsSync(logbookPath)) {
    return { ok: true, entryCount: 0 };
  }
  const raw = fs.readFileSync(logbookPath, 'utf8');
  if (raw.length === 0) {
    return { ok: true, entryCount: 0 };
  }
  if (!raw.endsWith('\n')) {
    return {
      ok: false,
      error: `Logbook tail corruption in ${logbookPath}: missing trailing newline (possible torn half-line)`,
    };
  }
  const lines = splitLines(raw).filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { ok: true, entryCount: 0 };
  }
  const lastLine = lines[lines.length - 1];
  try {
    const parsed = JSON.parse(lastLine) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: `Logbook tail corruption in ${logbookPath}: last line is not a JSON object` };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Logbook tail corruption in ${logbookPath}: invalid JSON on last line (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  return { ok: true, entryCount: lines.length };
}

/** Controller-only append to per-phase `DISPATCH-LOGBOOK.jsonl` after tail validation. */
export function appendLogbookEntry(logbookPath: string, entry: LogbookEntry): void {
  const tailCheck = validateLogbookTail(logbookPath);
  if (!tailCheck.ok) {
    throw new Error(tailCheck.error);
  }
  fs.mkdirSync(path.dirname(logbookPath), { recursive: true });
  const line = `${JSON.stringify(entry)}\n`;
  fs.appendFileSync(logbookPath, line, 'utf8');
}

export interface AggregatedForceEntry {
  readonly phaseDir: string;
  readonly logbookPath: string;
  readonly entry: LogbookEntry;
}

/** Aggregate all `--force` audit entries across all phase `DISPATCH-LOGBOOK.jsonl` files. */
export function aggregateForceLogbookEntries(phasesRoot: string): {
  readonly ok: boolean;
  readonly entries: readonly AggregatedForceEntry[];
  readonly errors: readonly string[];
} {
  if (!fs.existsSync(phasesRoot)) {
    return { ok: true, entries: [], errors: [] };
  }
  const entries: AggregatedForceEntry[] = [];
  const errors: string[] = [];
  const dirs = fs.readdirSync(phasesRoot, { withFileTypes: true }).filter((d) => d.isDirectory());

  for (const dir of dirs.sort((a, b) => a.name.localeCompare(b.name))) {
    const lbPath = path.join(phasesRoot, dir.name, LOGBOOK_FILENAME);
    if (!fs.existsSync(lbPath)) continue;
    const tail = validateLogbookTail(lbPath);
    if (!tail.ok) {
      errors.push(tail.error);
      continue;
    }
    const raw = fs.readFileSync(lbPath, 'utf8');
    const lines = splitLines(raw).filter((l) => l.length > 0);
    for (let i = 0; i < lines.length; i += 1) {
      try {
        const parsed = JSON.parse(lines[i]) as LogbookEntry | null;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          errors.push(`Corrupt logbook entry at ${lbPath} line ${i + 1}: expected JSON object`);
          continue;
        }
        if (parsed.forced === true || parsed.event === 'force_run') {
          entries.push({ phaseDir: dir.name, logbookPath: lbPath, entry: parsed });
        }
      } catch (err) {
        errors.push(`${lbPath}:${i + 1}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }
  return { ok: errors.length === 0, entries, errors };
}
