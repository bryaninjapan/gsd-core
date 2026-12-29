"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LOGBOOK_FILENAME = void 0;
exports.validateLogbookTail = validateLogbookTail;
exports.appendLogbookEntry = appendLogbookEntry;
exports.aggregateForceLogbookEntries = aggregateForceLogbookEntries;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const text_lines_cjs_1 = require("../text-lines.cjs");
exports.LOGBOOK_FILENAME = 'DISPATCH-LOGBOOK.jsonl';
/**
 * Half-line corruption guard: verify an existing logbook ends with `\n`
 * and its last non-empty line parses as valid JSON before appending.
 */
function validateLogbookTail(logbookPath) {
    if (!node_fs_1.default.existsSync(logbookPath)) {
        return { ok: true, entryCount: 0 };
    }
    const raw = node_fs_1.default.readFileSync(logbookPath, 'utf8');
    if (raw.length === 0) {
        return { ok: true, entryCount: 0 };
    }
    if (!raw.endsWith('\n')) {
        return {
            ok: false,
            error: `Logbook tail corruption in ${logbookPath}: missing trailing newline (possible torn half-line)`,
        };
    }
    const lines = (0, text_lines_cjs_1.splitLines)(raw).filter((l) => l.length > 0);
    if (lines.length === 0) {
        return { ok: true, entryCount: 0 };
    }
    const lastLine = lines[lines.length - 1];
    try {
        const parsed = JSON.parse(lastLine);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ok: false, error: `Logbook tail corruption in ${logbookPath}: last line is not a JSON object` };
        }
    }
    catch (err) {
        return {
            ok: false,
            error: `Logbook tail corruption in ${logbookPath}: invalid JSON on last line (${err instanceof Error ? err.message : String(err)})`,
        };
    }
    return { ok: true, entryCount: lines.length };
}
/** Controller-only append to per-phase `DISPATCH-LOGBOOK.jsonl` after tail validation. */
function appendLogbookEntry(logbookPath, entry) {
    const tailCheck = validateLogbookTail(logbookPath);
    if (!tailCheck.ok) {
        throw new Error(tailCheck.error);
    }
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(logbookPath), { recursive: true });
    const line = `${JSON.stringify(entry)}\n`;
    node_fs_1.default.appendFileSync(logbookPath, line, 'utf8');
}
/** Aggregate all `--force` audit entries across all phase `DISPATCH-LOGBOOK.jsonl` files. */
function aggregateForceLogbookEntries(phasesRoot) {
    if (!node_fs_1.default.existsSync(phasesRoot)) {
        return { ok: true, entries: [], errors: [] };
    }
    const entries = [];
    const errors = [];
    const dirs = node_fs_1.default.readdirSync(phasesRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const dir of dirs.sort((a, b) => a.name.localeCompare(b.name))) {
        const lbPath = node_path_1.default.join(phasesRoot, dir.name, exports.LOGBOOK_FILENAME);
        if (!node_fs_1.default.existsSync(lbPath))
            continue;
        const tail = validateLogbookTail(lbPath);
        if (!tail.ok) {
            errors.push(tail.error);
            continue;
        }
        const raw = node_fs_1.default.readFileSync(lbPath, 'utf8');
        const lines = (0, text_lines_cjs_1.splitLines)(raw).filter((l) => l.length > 0);
        for (let i = 0; i < lines.length; i += 1) {
            try {
                const parsed = JSON.parse(lines[i]);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    errors.push(`Corrupt logbook entry at ${lbPath} line ${i + 1}: expected JSON object`);
                    continue;
                }
                if (parsed.forced === true || parsed.event === 'force_run') {
                    entries.push({ phaseDir: dir.name, logbookPath: lbPath, entry: parsed });
                }
            }
            catch (err) {
                errors.push(`${lbPath}:${i + 1}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
            }
        }
    }
    return { ok: errors.length === 0, entries, errors };
}
