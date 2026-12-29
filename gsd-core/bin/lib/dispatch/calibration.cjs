"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeSeverity = exports.CALIBRATION_SAMPLES = exports.CALIBRATION_FILENAME = exports.DEFAULT_CALIBRATION_TTL_MS = void 0;
exports.evaluateCalibrationSuite = evaluateCalibrationSuite;
exports.getCalibrationPath = getCalibrationPath;
exports.verifyCalibratedModel = verifyCalibratedModel;
exports.runModelCalibrationHarness = runModelCalibrationHarness;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const contract_cjs_1 = require("./contract.cjs");
Object.defineProperty(exports, "normalizeSeverity", { enumerable: true, get: function () { return contract_cjs_1.normalizeSeverity; } });
exports.DEFAULT_CALIBRATION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (604,800,000 ms)
exports.CALIBRATION_FILENAME = 'DISPATCH-CALIBRATION.json';
/**
 * Fixed 20-sample calibration suite calibrated against baseline `nararouter/gpt-6-luna-free`.
 * Covers CR/BL/WR/IN severities, prefix-vs-severity drift, and PASSED/negation/fenced edge cases.
 */
exports.CALIBRATION_SAMPLES = Object.freeze([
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
function evaluateCalibrationSuite(observations, samples = exports.CALIBRATION_SAMPLES) {
    const obsById = new Map(observations.map((o) => [o.sampleId, o.rawModelOutput]));
    let parseErrors = 0;
    let criticalDeviations = 0;
    let warningDeviations = 0;
    const reasons = [];
    for (const sample of samples) {
        const raw = obsById.get(sample.id);
        if (typeof raw !== 'string') {
            parseErrors += 1;
            reasons.push(`${sample.id}: missing observation`);
            continue;
        }
        const parsed = (0, contract_cjs_1.parseCheckOutput)(sample.mode, raw);
        if (parsed.ok !== sample.expectedParseOk) {
            parseErrors += 1;
            reasons.push(`${sample.id}: parse ok=${parsed.ok} expected=${sample.expectedParseOk}`);
            continue;
        }
        if (!parsed.ok)
            continue;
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
                }
                else {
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
function getCalibrationPath(repoRoot) {
    return node_path_1.default.join(repoRoot, '.planning', exports.CALIBRATION_FILENAME);
}
function verifyCalibratedModel(repoRoot, model, nowMs = Date.now()) {
    if (!model || !model.trim()) {
        return { ok: false, reason: 'Calibration check failed: model is empty (fail-closed)' };
    }
    const calPath = getCalibrationPath(repoRoot);
    if (!node_fs_1.default.existsSync(calPath)) {
        return { ok: false, reason: `Missing calibration record at ${calPath} for model "${model}"` };
    }
    let parsed;
    try {
        parsed = JSON.parse(node_fs_1.default.readFileSync(calPath, 'utf8'));
    }
    catch (err) {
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
async function runModelCalibrationHarness(opts) {
    let observations;
    if (opts.observations) {
        observations = [...opts.observations];
    }
    else if (opts.asyncSpawn) {
        observations = [];
        for (const sample of exports.CALIBRATION_SAMPLES) {
            const prompt = [
                `Calibrate classification for ${sample.mode}.`,
                'Return the exact normalized finding block or pass marker for the input below without extra prose:',
                sample.rawOutput,
            ].join('\n');
            const res = await opts.asyncSpawn('opencode', ['run', '--agent', 'plan', '--model', opts.model], {
                cwd: opts.repoRoot,
                input: prompt,
                totalTimeoutMs: 60_000,
            });
            observations.push({ sampleId: sample.id, rawModelOutput: res.stdout ?? '' });
        }
    }
    else {
        throw new Error('runModelCalibrationHarness requires asyncSpawn (live OpenCode probe) or explicit observations');
    }
    const evalRes = evaluateCalibrationSuite(observations);
    const record = {
        model: opts.model,
        baselineModel: opts.baselineModel ?? 'nararouter/gpt-6-luna-free',
        calibratedAt: new Date().toISOString(),
        ttlMs: opts.ttlMs ?? exports.DEFAULT_CALIBRATION_TTL_MS,
        passed: evalRes.passed,
        totalSamples: evalRes.totalSamples,
        parseErrors: evalRes.parseErrors,
        criticalDeviations: evalRes.criticalDeviations,
        warningDeviations: evalRes.warningDeviations,
        reasons: evalRes.reasons,
    };
    // Persist both passed and failed calibration outcomes for auditability
    const calPath = getCalibrationPath(opts.repoRoot);
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(calPath), { recursive: true });
    node_fs_1.default.writeFileSync(calPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    return { ok: evalRes.passed, record };
}
