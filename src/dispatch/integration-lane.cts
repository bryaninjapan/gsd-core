import fs from 'node:fs';
import path from 'node:path';
import type { AsyncSpawnFn } from './lane.cjs';
import { readOnlyGitEnv } from '../read-only-git-env.cjs';
import { escapeRegex } from '../pattern.cjs';

export const INTEGRATION_CONTRACT_FILENAME = 'INTEGRATION-CONTRACT.json';
export const INTEGRATION_CHECK_FILENAME = 'INTEGRATION-CHECK.md';

export interface IntegrationContractEntry {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly contract: string;
  readonly evidence: string;
}

export interface IntegrationContractDocument {
  readonly generatedAt: string;
  readonly requirementsPath: string;
  readonly entries: readonly IntegrationContractEntry[];
}

export interface FileLineCitation {
  readonly raw: string;
  readonly filePath: string;
  readonly line: number;
}

export interface FileLineVerificationResult {
  readonly ok: boolean;
  readonly verified: readonly FileLineCitation[];
  readonly failures: readonly string[];
}

const BULLET_REQ_RE = /^\s*(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s+)?\*\*([A-Z]{2,12}-\d{2,4})\b/;
const TABLE_REQ_RE = /^\s*\|\s*([A-Z]{2,12}-\d{2,4})\s*\|/;

/**
 * Deterministically extract all non-deferred requirement IDs from `REQUIREMENTS.md`.
 * Stops/skips sections headed by Deferred / Future / Out of Scope / v2.1+.
 */
export function extractActiveRequirementIds(requirementsMarkdown: string): readonly string[] {
  const lines = requirementsMarkdown.split(/\r?\n/);
  const ids = new Set<string>();
  let inDeferredSection = false;

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const title = headingMatch[2].toLowerCase();
      inDeferredSection =
        /\bdeferred\b|\bfuture\b|\bout of scope\b|\bv2\.1\b|\bv3\.0\b/.test(title);
      continue;
    }
    if (inDeferredSection) continue;
    if (/\(deferred\)|\[deferred\]/i.test(line)) continue;

    const bulletMatch = BULLET_REQ_RE.exec(line);
    if (bulletMatch) {
      ids.add(bulletMatch[1]);
      continue;
    }
    const tableMatch = TABLE_REQ_RE.exec(line);
    if (tableMatch) {
      ids.add(tableMatch[1]);
    }
  }

  return [...ids].sort((a, b) => a.localeCompare(b));
}

/**
 * Build `.planning/INTEGRATION-CONTRACT.json` with a strict 1:1 mapping check
 * against all non-deferred requirement IDs in `REQUIREMENTS.md`.
 */
export function buildIntegrationContract(opts: {
  readonly repoRoot: string;
  readonly requirementsPath?: string;
  readonly contractPath?: string;
  readonly entries: readonly IntegrationContractEntry[];
}):
  | { readonly ok: true; readonly contractPath: string; readonly document: IntegrationContractDocument }
  | { readonly ok: false; readonly missingIds: readonly string[]; readonly reason: string } {
  const reqPath = opts.requirementsPath ?? path.join(opts.repoRoot, '.planning', 'REQUIREMENTS.md');
  if (!fs.existsSync(reqPath)) {
    return {
      ok: false,
      missingIds: [],
      reason: `Missing REQUIREMENTS.md at ${reqPath}`,
    };
  }

  const reqMd = fs.readFileSync(reqPath, 'utf8');
  const requiredIds = extractActiveRequirementIds(reqMd);
  if (requiredIds.length === 0) {
    return {
      ok: false,
      missingIds: [],
      reason: `No active requirement IDs found in ${reqPath}`,
    };
  }

  const byId = new Map<string, IntegrationContractEntry>();
  for (const entry of opts.entries) {
    if (!entry.id || !entry.from || !entry.to || !entry.contract || !entry.evidence) {
      return {
        ok: false,
        missingIds: [],
        reason: `Incomplete integration contract entry for "${entry.id || '<unknown>'}"`,
      };
    }
    if (byId.has(entry.id)) {
      return {
        ok: false,
        missingIds: [],
        reason: `Duplicate integration contract entry for "${entry.id}"`,
      };
    }
    byId.set(entry.id, entry);
  }

  const missingIds = requiredIds.filter((id) => !byId.has(id));
  if (missingIds.length > 0) {
    return {
      ok: false,
      missingIds,
      reason: `Unmapped active requirement IDs in integration contract: ${missingIds.join(', ')}`,
    };
  }

  const requiredSet = new Set(requiredIds);
  const extraIds = [...byId.keys()].filter((id) => !requiredSet.has(id));
  if (extraIds.length > 0) {
    return {
      ok: false,
      missingIds: [],
      reason: `Extra unmapped integration contract entry IDs: ${extraIds.join(', ')}`,
    };
  }

  const sortedEntries = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const doc: IntegrationContractDocument = {
    generatedAt: new Date().toISOString(),
    requirementsPath: path.relative(opts.repoRoot, reqPath).replace(/\\/g, '/'),
    entries: sortedEntries,
  };

  const outPath = opts.contractPath ?? path.join(opts.repoRoot, '.planning', INTEGRATION_CONTRACT_FILENAME);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

  return { ok: true, contractPath: outPath, document: doc };
}

/**
 * Extract `file:line` citations from integration checker output.
 */
export function extractFileLineCitations(text: string): readonly FileLineCitation[] {
  const citations: FileLineCitation[] = [];
  const seen = new Set<string>();
  const re = /(?:^|[\s(`"'\[])([A-Za-z0-9_./-]+\.[A-Za-z0-9]+):(\d+)(?=$|[\s)`"',;:\].-])/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const filePath = match[1].replace(/\\/g, '/');
    const line = Number.parseInt(match[2], 10);
    const key = `${filePath}:${line}`;
    if (!seen.has(key)) {
      seen.add(key);
      citations.push({ raw: key, filePath, line });
    }
  }
  return citations;
}

function buildBasenameIndex(rootResolved: string): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const skipDirs = new Set(['.git', 'node_modules', '.stryker-tmp']);
  const stack: string[] = [rootResolved];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (!skipDirs.has(ent.name)) {
          stack.push(path.join(dir, ent.name));
        }
        continue;
      }
      if (!ent.isFile()) continue;
      const fullPath = path.join(dir, ent.name);
      const list = index.get(ent.name);
      if (list) {
        list.push(fullPath);
      } else {
        index.set(ent.name, [fullPath]);
      }
    }
  }
  return index;
}

/**
 * Verify every cited `file:line` exists inside `repoRoot` and `1 <= line <= fileLineCount`.
 * Content relevance is spot-checked by Muse at the completion gate.
 */
export function verifyFileLineCitations(
  repoRoot: string,
  citations: readonly FileLineCitation[],
): FileLineVerificationResult {
  const rootResolved = path.resolve(repoRoot);
  const rootReal = fs.realpathSync(rootResolved);
  const verified: FileLineCitation[] = [];
  const failures: string[] = [];
  let basenameIndex: Map<string, string[]> | null = null;

  for (const c of citations) {
    if (!Number.isInteger(c.line) || c.line < 1) {
      failures.push(`${c.raw}: invalid line number ${c.line}`);
      continue;
    }
    let candidate = path.resolve(rootResolved, c.filePath);
    const rel = path.relative(rootResolved, candidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      failures.push(`${c.raw}: path escapes repoRoot`);
      continue;
    }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      if (!c.filePath.includes('/')) {
        if (!basenameIndex) {
          basenameIndex = buildBasenameIndex(rootResolved);
        }
        const matches = basenameIndex.get(c.filePath) ?? [];
        if (matches.length === 1) {
          candidate = matches[0];
        } else if (matches.length > 1) {
          failures.push(`${c.raw}: ambiguous basename (${matches.length} matches)`);
          continue;
        } else {
          failures.push(`${c.raw}: file does not exist`);
          continue;
        }
      } else {
        failures.push(`${c.raw}: file does not exist`);
        continue;
      }
    }
    const candidateReal = fs.realpathSync(candidate);
    const realRel = path.relative(rootReal, candidateReal);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      failures.push(`${c.raw}: symlink escapes repoRoot`);
      continue;
    }
    const content = fs.readFileSync(candidateReal, 'utf8');
    const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;
    if (c.line > lineCount) {
      failures.push(`${c.raw}: line ${c.line} exceeds file line count (${lineCount})`);
      continue;
    }
    verified.push(c);
  }

  return { ok: failures.length === 0, verified, failures };
}

export async function runIntegrationCheckLane(opts: {
  readonly repoRoot: string;
  readonly model: string;
  readonly asyncSpawn: AsyncSpawnFn;
  readonly agentPromptPath?: string;
  readonly contractPath?: string;
  readonly outputPath?: string;
}): Promise<{
  readonly ok: boolean;
  readonly verdict: 'PASS' | 'FAIL';
  readonly outputPath: string;
  readonly verifiedCitations: readonly FileLineCitation[];
  readonly failures: readonly string[];
}> {
  const agentPath =
    opts.agentPromptPath ?? path.join(opts.repoRoot, 'agents', 'gsd-integration-checker.md');
  if (!fs.existsSync(agentPath)) {
    throw new Error(`Missing integration checker agent prompt at ${agentPath}`);
  }
  const contractPath =
    opts.contractPath ?? path.join(opts.repoRoot, '.planning', INTEGRATION_CONTRACT_FILENAME);
  if (!fs.existsSync(contractPath)) {
    throw new Error(`Missing integration contract at ${contractPath}; run buildIntegrationContract first`);
  }

  const agentPrompt = fs.readFileSync(agentPath, 'utf8');
  const outPath = opts.outputPath ?? path.join(opts.repoRoot, '.planning', INTEGRATION_CHECK_FILENAME);
  let contractRaw: string;
  try {
    contractRaw = fs.readFileSync(contractPath, 'utf8');
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      verdict: 'FAIL',
      outputPath: outPath,
      verifiedCitations: [],
      failures: [`Failed to read integration contract at ${contractPath}: ${detail}`],
    };
  }
  const contractIds: string[] = [];
  let parsedContract: { entries?: unknown };
  try {
    parsedContract = JSON.parse(contractRaw) as { entries?: unknown };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      verdict: 'FAIL',
      outputPath: outPath,
      verifiedCitations: [],
      failures: [`Malformed integration contract JSON at ${contractPath}: ${detail}`],
    };
  }
  if (!parsedContract || typeof parsedContract !== 'object' || !Array.isArray(parsedContract.entries)) {
    return {
      ok: false,
      verdict: 'FAIL',
      outputPath: outPath,
      verifiedCitations: [],
      failures: [`Invalid integration contract at ${contractPath}: "entries" must be a non-empty array`],
    };
  }
  for (const item of parsedContract.entries) {
    if (item && typeof item === 'object' && 'id' in item) {
      const rawId = (item as { id?: unknown }).id;
      if (typeof rawId === 'string' && rawId.trim().length > 0) {
        contractIds.push(rawId.trim());
      }
    }
  }
  if (contractIds.length === 0) {
    return {
      ok: false,
      verdict: 'FAIL',
      outputPath: outPath,
      verifiedCitations: [],
      failures: [`Empty integration contract at ${contractPath}: no valid entry IDs found`],
    };
  }
  const prompt = [
    agentPrompt,
    '',
    '## Integration Contract (`.planning/INTEGRATION-CONTRACT.json`)',
    'Verify EVERY contract entry end-to-end, explicitly mention each contract entry ID, and cite real `file:line` evidence using full repo-relative paths (single-line `path/to/file.ext:123` format, not bare filenames).',
    'Note: `.planning/` is gitignored, so glob/grep tools will skip it; read `.planning/*` files directly by path if needed, and do not mark `.planning/` files as missing based on glob/grep.',
    'End with a bare standalone line `VERDICT: PASS` or `VERDICT: FAIL` (do NOT wrap the verdict line in Markdown bold `**`).',
    '',
    '```json',
    contractRaw,
    '```',
  ].join('\n');

  const res = await opts.asyncSpawn('opencode', ['run', '--agent', 'plan', '--model', opts.model], {
    cwd: opts.repoRoot,
    env: readOnlyGitEnv(process.env),
    input: prompt,
    totalTimeoutMs: 300_000,
  });

  const stdout = res.stdout ?? '';
  const citations = extractFileLineCitations(stdout);
  const citationCheck = verifyFileLineCitations(opts.repoRoot, citations);

  const hasPass =
    /(?:^|\n)[ \t]*(?:\*{1,2})?VERDICT:(?:\*{1,2})?[ \t]*(?:\*{1,2})?PASS(?:\*{1,2})?[ \t]*(?:\r?\n|$)|(?:^|\n)[ \t]*##[ \t]*Result[ \t]*\r?\n[ \t]*PASSED\b/i.test(
      stdout,
    );
  const hasFail =
    /(?:^|\n)[ \t]*(?:\*{1,2})?VERDICT:(?:\*{1,2})?[ \t]*(?:\*{1,2})?FAIL(?:\*{1,2})?[ \t]*(?:\r?\n|$)|(?:^|\n)[ \t]*##[ \t]*Result[ \t]*\r?\n[ \t]*FAILED\b/i.test(
      stdout,
    );

  const missingContractIds = contractIds.filter((id) => {
    const idRe = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(id)}(?![A-Za-z0-9_-])`);
    return !idRe.test(stdout);
  });

  const failures = [...citationCheck.failures];
  if (res.status !== 0) {
    failures.push(`Integration checker exited with code ${String(res.status)}`);
  }
  if (citations.length === 0) {
    failures.push('Integration checker produced zero file:line citations');
  }
  if (missingContractIds.length > 0) {
    failures.push(`Integration checker omitted contract entries: ${missingContractIds.join(', ')}`);
  }
  if (!hasPass || hasFail) {
    failures.push('Integration checker did not produce an explicit VERDICT: PASS without FAIL');
  }

  const verdict: 'PASS' | 'FAIL' = failures.length === 0 ? 'PASS' : 'FAIL';
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const stderrTail = (res.stderr ?? '').trim().slice(-2000);
  const report = [
    '# Integration Check Report',
    '',
    `- **Verdict**: ${verdict}`,
    `- **Model**: ${opts.model}`,
    `- **Contract**: ${path.relative(opts.repoRoot, contractPath).replace(/\\/g, '/')}`,
    `- **Verified \`file:line\` citations**: ${citationCheck.verified.length}`,
    `- **Note**: Existence and line-range verified mechanically; content relevance spot-checked by Muse.`,
    '',
    ...(failures.length > 0
      ? ['## Failures', ...failures.map((f) => `- ${f}`), '']
      : []),
    ...(verdict === 'FAIL' && stderrTail.length > 0
      ? ['## Checker Stderr (tail)', '', '```text', stderrTail, '```', '']
      : []),
    '## Checker Output',
    '',
    stdout.trim(),
    '',
  ].join('\n');

  fs.writeFileSync(outPath, report, 'utf8');

  return {
    ok: verdict === 'PASS',
    verdict,
    outputPath: outPath,
    verifiedCitations: citationCheck.verified,
    failures,
  };
}
