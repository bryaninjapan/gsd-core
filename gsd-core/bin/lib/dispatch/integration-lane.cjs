"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.INTEGRATION_CHECK_FILENAME = exports.INTEGRATION_CONTRACT_FILENAME = void 0;
exports.extractActiveRequirementIds = extractActiveRequirementIds;
exports.buildIntegrationContract = buildIntegrationContract;
exports.extractFileLineCitations = extractFileLineCitations;
exports.verifyFileLineCitations = verifyFileLineCitations;
exports.runIntegrationCheckLane = runIntegrationCheckLane;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const read_only_git_env_cjs_1 = require("../read-only-git-env.cjs");
const pattern_cjs_1 = require("../pattern.cjs");
const security_cjs_1 = require("../security.cjs");
exports.INTEGRATION_CONTRACT_FILENAME = 'INTEGRATION-CONTRACT.json';
exports.INTEGRATION_CHECK_FILENAME = 'INTEGRATION-CHECK.md';
const BULLET_REQ_RE = /^\s*(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s+)?\*\*([A-Z]{2,12}-\d{2,4})\b/;
const TABLE_REQ_RE = /^\s*\|\s*([A-Z]{2,12}-\d{2,4})\s*\|/;
/**
 * Deterministically extract all non-deferred requirement IDs from `REQUIREMENTS.md`.
 * Stops/skips sections headed by Deferred / Future / Out of Scope / v2.1+.
 */
function extractActiveRequirementIds(requirementsMarkdown) {
    const lines = requirementsMarkdown.split(/\r?\n/);
    const ids = new Set();
    let inDeferredSection = false;
    for (const line of lines) {
        const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
        if (headingMatch) {
            const title = headingMatch[2].toLowerCase();
            inDeferredSection =
                /\bdeferred\b|\bfuture\b|\bout of scope\b|\bv2\.1\b|\bv3\.0\b/.test(title);
            continue;
        }
        if (inDeferredSection)
            continue;
        if (/\(deferred\)|\[deferred\]/i.test(line))
            continue;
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
function buildIntegrationContract(opts) {
    const reqPath = opts.requirementsPath ?? node_path_1.default.join(opts.repoRoot, '.planning', 'REQUIREMENTS.md');
    if (!node_fs_1.default.existsSync(reqPath)) {
        return {
            ok: false,
            missingIds: [],
            reason: `Missing REQUIREMENTS.md at ${reqPath}`,
        };
    }
    const reqMd = node_fs_1.default.readFileSync(reqPath, 'utf8');
    const requiredIds = extractActiveRequirementIds(reqMd);
    if (requiredIds.length === 0) {
        return {
            ok: false,
            missingIds: [],
            reason: `No active requirement IDs found in ${reqPath}`,
        };
    }
    const byId = new Map();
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
    const doc = {
        generatedAt: new Date().toISOString(),
        requirementsPath: node_path_1.default.relative(opts.repoRoot, reqPath).replace(/\\/g, '/'),
        entries: sortedEntries,
    };
    const outPath = opts.contractPath ?? node_path_1.default.join(opts.repoRoot, '.planning', exports.INTEGRATION_CONTRACT_FILENAME);
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(outPath), { recursive: true });
    node_fs_1.default.writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    return { ok: true, contractPath: outPath, document: doc };
}
/**
 * Extract `file:line` citations from integration checker output.
 */
function extractFileLineCitations(text) {
    const citations = [];
    const seen = new Set();
    const re = /(?:^|[\s(`"'\[])([A-Za-z0-9_./-]+\.[A-Za-z0-9]+):(\d+)(?=$|[\s)`"',;:\].-])/gm;
    let match;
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
function buildBasenameIndex(rootResolved) {
    const index = new Map();
    const skipDirs = new Set(['.git', 'node_modules', '.stryker-tmp']);
    const stack = [rootResolved];
    while (stack.length > 0) {
        const dir = stack.pop();
        let entries;
        try {
            entries = node_fs_1.default.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            continue;
        }
        for (const ent of entries) {
            if (ent.isDirectory()) {
                if (!skipDirs.has(ent.name)) {
                    stack.push(node_path_1.default.join(dir, ent.name));
                }
                continue;
            }
            if (!ent.isFile())
                continue;
            const fullPath = node_path_1.default.join(dir, ent.name);
            const list = index.get(ent.name);
            if (list) {
                list.push(fullPath);
            }
            else {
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
function verifyFileLineCitations(repoRoot, citations) {
    const rootResolved = node_path_1.default.resolve(repoRoot);
    const rootReal = node_fs_1.default.realpathSync(rootResolved);
    const verified = [];
    const failures = [];
    let basenameIndex = null;
    for (const c of citations) {
        if (!Number.isInteger(c.line) || c.line < 1) {
            failures.push(`${c.raw}: invalid line number ${c.line}`);
            continue;
        }
        const lexicalCandidate = (0, security_cjs_1.tryWithinRootLexical)(c.filePath, rootResolved);
        if (!lexicalCandidate) {
            failures.push(`${c.raw}: path escapes repoRoot`);
            continue;
        }
        let candidate = lexicalCandidate;
        if (!node_fs_1.default.existsSync(candidate) || !node_fs_1.default.statSync(candidate).isFile()) {
            if (!c.filePath.includes('/')) {
                if (!basenameIndex) {
                    basenameIndex = buildBasenameIndex(rootResolved);
                }
                const matches = basenameIndex.get(c.filePath) ?? [];
                if (matches.length === 1) {
                    candidate = matches[0];
                }
                else if (matches.length > 1) {
                    failures.push(`${c.raw}: ambiguous basename (${matches.length} matches)`);
                    continue;
                }
                else {
                    failures.push(`${c.raw}: file does not exist`);
                    continue;
                }
            }
            else {
                failures.push(`${c.raw}: file does not exist`);
                continue;
            }
        }
        const candidateReal = node_fs_1.default.realpathSync(candidate);
        if (!(0, security_cjs_1.tryWithinRootLexical)(candidateReal, rootReal)) {
            failures.push(`${c.raw}: symlink escapes repoRoot`);
            continue;
        }
        const content = node_fs_1.default.readFileSync(candidateReal, 'utf8');
        const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;
        if (c.line > lineCount) {
            failures.push(`${c.raw}: line ${c.line} exceeds file line count (${lineCount})`);
            continue;
        }
        verified.push(c);
    }
    return { ok: failures.length === 0, verified, failures };
}
function writeIntegrationCheckReport(opts) {
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(opts.outPath), { recursive: true });
    const report = [
        '# Integration Check Report',
        '',
        `- **Verdict**: ${opts.verdict}`,
        `- **Model**: ${opts.model}`,
        `- **Contract**: ${opts.contractRel}`,
        `- **Verified \`file:line\` citations**: ${opts.verifiedCount}`,
        `- **Note**: Existence and line-range verified mechanically; content relevance spot-checked by Muse.`,
        '',
        ...(opts.failures.length > 0
            ? ['## Failures', ...opts.failures.map((f) => `- ${f}`), '']
            : []),
        ...(opts.verdict === 'FAIL' && (opts.stderrTail?.length ?? 0) > 0
            ? ['## Checker Stderr (tail)', '', '```text', opts.stderrTail, '```', '']
            : []),
        '## Checker Output',
        '',
        (opts.stdout ?? '').trim(),
        '',
    ].join('\n');
    node_fs_1.default.writeFileSync(opts.outPath, report, 'utf8');
}
async function runIntegrationCheckLane(opts) {
    const agentPath = opts.agentPromptPath ?? node_path_1.default.join(opts.repoRoot, 'agents', 'gsd-integration-checker.md');
    const contractPath = opts.contractPath ?? node_path_1.default.join(opts.repoRoot, '.planning', exports.INTEGRATION_CONTRACT_FILENAME);
    const outPath = opts.outputPath ?? node_path_1.default.join(opts.repoRoot, '.planning', exports.INTEGRATION_CHECK_FILENAME);
    const contractRel = node_path_1.default.relative(opts.repoRoot, contractPath).replace(/\\/g, '/');
    const failClosedPreSpawn = (reason) => {
        const failures = [reason];
        writeIntegrationCheckReport({
            outPath,
            verdict: 'FAIL',
            model: opts.model,
            contractRel,
            verifiedCount: 0,
            failures,
        });
        return {
            ok: false,
            verdict: 'FAIL',
            outputPath: outPath,
            verifiedCitations: [],
            failures,
        };
    };
    if (!node_fs_1.default.existsSync(agentPath)) {
        return failClosedPreSpawn(`Missing integration checker agent prompt at ${agentPath}`);
    }
    if (!node_fs_1.default.existsSync(contractPath)) {
        return failClosedPreSpawn(`Missing integration contract at ${contractPath}; run buildIntegrationContract first`);
    }
    const agentPrompt = node_fs_1.default.readFileSync(agentPath, 'utf8');
    let contractRaw;
    try {
        contractRaw = node_fs_1.default.readFileSync(contractPath, 'utf8');
    }
    catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return failClosedPreSpawn(`Failed to read integration contract at ${contractPath}: ${detail}`);
    }
    const contractIds = [];
    const seenContractIds = new Set();
    let parsedContract;
    try {
        parsedContract = JSON.parse(contractRaw);
    }
    catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return failClosedPreSpawn(`Malformed integration contract JSON at ${contractPath}: ${detail}`);
    }
    if (!parsedContract || typeof parsedContract !== 'object' || !Array.isArray(parsedContract.entries)) {
        return failClosedPreSpawn(`Invalid integration contract at ${contractPath}: "entries" must be a non-empty array`);
    }
    for (const item of parsedContract.entries) {
        if (!item || typeof item !== 'object') {
            return failClosedPreSpawn(`Invalid integration contract entry at ${contractPath}: entry must be an object`);
        }
        const rec = item;
        const requiredFields = ['id', 'from', 'to', 'contract', 'evidence'];
        for (const field of requiredFields) {
            const val = rec[field];
            if (typeof val !== 'string' || val.trim().length === 0) {
                const label = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '<unknown>';
                return failClosedPreSpawn(`Incomplete integration contract entry "${label}" at ${contractPath}: missing non-empty "${field}"`);
            }
        }
        const id = rec.id.trim();
        if (seenContractIds.has(id)) {
            return failClosedPreSpawn(`Duplicate integration contract entry "${id}" at ${contractPath}`);
        }
        seenContractIds.add(id);
        contractIds.push(id);
    }
    if (contractIds.length === 0) {
        return failClosedPreSpawn(`Empty integration contract at ${contractPath}: no valid entry IDs found`);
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
        env: (0, read_only_git_env_cjs_1.readOnlyGitEnv)(process.env),
        input: prompt,
        totalTimeoutMs: 300_000,
    });
    const stdout = res.stdout ?? '';
    const citations = extractFileLineCitations(stdout);
    const citationCheck = verifyFileLineCitations(opts.repoRoot, citations);
    const hasPass = /(?:^|\n)[ \t]*(?:\*{1,2})?VERDICT:(?:\*{1,2})?[ \t]*(?:\*{1,2})?PASS(?:\*{1,2})?[ \t]*(?:\r?\n|$)|(?:^|\n)[ \t]*##[ \t]*Result[ \t]*\r?\n[ \t]*PASSED\b/i.test(stdout);
    const hasFail = /(?:^|\n)[ \t]*(?:\*{1,2})?VERDICT:(?:\*{1,2})?[ \t]*(?:\*{1,2})?FAIL(?:\*{1,2})?[ \t]*(?:\r?\n|$)|(?:^|\n)[ \t]*##[ \t]*Result[ \t]*\r?\n[ \t]*FAILED\b/i.test(stdout);
    const missingContractIds = contractIds.filter((id) => {
        const idRe = new RegExp(`(?<![A-Za-z0-9_-])${(0, pattern_cjs_1.escapeRegex)(id)}(?![A-Za-z0-9_-])`);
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
    const verdict = failures.length === 0 ? 'PASS' : 'FAIL';
    const stderrTail = (res.stderr ?? '').trim().slice(-2000);
    writeIntegrationCheckReport({
        outPath,
        verdict,
        model: opts.model,
        contractRel,
        verifiedCount: citationCheck.verified.length,
        failures,
        stdout,
        stderrTail,
    });
    return {
        ok: verdict === 'PASS',
        verdict,
        outputPath: outPath,
        verifiedCitations: citationCheck.verified,
        failures,
    };
}
