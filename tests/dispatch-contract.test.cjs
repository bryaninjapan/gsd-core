'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTempProject, cleanup } = require('./helpers.cjs');

const {
  normalizeSeverity,
  detectFindingFieldDrift,
  aggregateSeverityCounts,
  buildFindingAliasKey,
  deduplicateCrossFormatFindings,
  mapLaneOutcomeToDispatchStatus,
  trackFindingRecurrence,
  loadOpenFindingsWithHistory,
  verifyFindingEvidence,
  parseCurrentReviewFindings,
  parsePlanIssuesToFindings,
  parseCheckOutput,
} = require('../gsd-core/bin/lib/dispatch/contract.cjs');

function makeFinding(overrides = {}) {
  return {
    id: 'CR-01',
    sourceKind: 'code',
    severity: 'critical',
    preDowngradeSeverity: 'critical',
    downgraded: false,
    dimension: 'security',
    description: 'src/auth.ts:12 missing token validation',
    evidenceFile: 'src/auth.ts',
    evidenceLine: 12,
    recurrence: 1,
    driftDetected: false,
    driftFields: [],
    ...overrides,
  };
}

describe('dispatch-contract (CONT-01, CONT-02, CONT-03)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('CONT-01: normalizes plan-check and code-review severities and flags drift', () => {
    assert.deepEqual(normalizeSeverity('BLOCKER'), { severity: 'critical', drifted: false, rawTerm: 'BLOCKER' });
    assert.deepEqual(normalizeSeverity('WARNING'), { severity: 'warning', drifted: false, rawTerm: 'WARNING' });
    assert.deepEqual(normalizeSeverity('INFO'), { severity: 'info', drifted: false, rawTerm: 'INFO' });
    assert.deepEqual(normalizeSeverity('', 'CR'), { severity: 'critical', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', 'BL'), { severity: 'critical', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', 'WR'), { severity: 'warning', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', 'IN'), { severity: 'info', drifted: false, rawTerm: '' });

    const drifted = normalizeSeverity('HIGH');
    assert.equal(drifted.severity, null);
    assert.equal(drifted.drifted, true);

    assert.deepEqual(
      detectFindingFieldDrift({ finding: 'x', affected_field: 'y', suggested_fix: 'z', description: 'ok' }),
      ['finding', 'affected_field', 'suggested_fix'],
    );

    const counts = aggregateSeverityCounts([
      makeFinding({ severity: 'critical', preDowngradeSeverity: 'critical' }),
      makeFinding({ id: 'WR-01', severity: 'warning', preDowngradeSeverity: 'critical', downgraded: true }),
      makeFinding({ id: 'WR-02', severity: 'warning', preDowngradeSeverity: 'warning', driftDetected: true }),
      makeFinding({ id: 'IN-01', severity: 'info', preDowngradeSeverity: 'warning', downgraded: true }),
    ]);
    assert.deepEqual(counts, {
      criticalCount: 1,
      warningCount: 2,
      infoCount: 1,
      total: 4,
      driftCount: 1,
      preDowngrade: {
        criticalCount: 2,
        warningCount: 2,
        infoCount: 0,
        total: 4,
      },
    });
  });

  test('CONT-01: deduplicates cross-format findings preferring ledger authority', () => {
    const ledger = [
      makeFinding({ id: 'CR-01', severity: 'critical', disposition: 'open' }),
      makeFinding({ id: 'WR-01', severity: 'warning', evidenceFile: 'src/db.ts', dimension: 'correctness', disposition: 'open' }),
    ];
    const raw = [
      makeFinding({ id: 'CR-01', severity: 'warning' }),
      makeFinding({ id: 'RAW-99', severity: 'warning', evidenceFile: 'src/db.ts', dimension: 'correctness' }),
      makeFinding({ id: 'RAW-100', severity: 'info', evidenceFile: 'src/ui.ts', dimension: 'quality' }),
    ];

    const merged = deduplicateCrossFormatFindings(raw, ledger);
    assert.equal(merged.length, 3);
    assert.equal(merged[0].severity, 'critical');
    assert.equal(merged[2].id, 'RAW-100');
  });

  test('CONT-02: maps ok:true+stubbed, timeout, idle, non-zero exit, and empty output to dispatch_failed', () => {
    const baseModel = { source: 'pinned', name: 'deepseek' };

    const stubTimeout = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: true, model: baseModel, reviewPath: '/tmp/r.md' },
      { errorCode: 'ETIMEDOUT' },
    );
    assert.equal(stubTimeout.kind, 'dispatch_failed');
    assert.equal(stubTimeout.reason, 'timeout');

    const stubIdle = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: true, model: baseModel },
      { idleTimedOut: true },
    );
    assert.equal(stubIdle.kind, 'dispatch_failed');
    assert.equal(stubIdle.reason, 'idle_timeout');

    const stubExit = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: true, model: baseModel },
      { status: 2 },
    );
    assert.equal(stubExit.kind, 'dispatch_failed');
    assert.equal(stubExit.reason, 'non_zero_exit');

    const stubEmpty = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: true, model: baseModel },
      {},
    );
    assert.equal(stubEmpty.kind, 'dispatch_failed');
    assert.equal(stubEmpty.reason, 'empty_output');

    const unavail = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: false, stubbed: false, reason: 'binary_missing', model: baseModel },
    );
    assert.equal(unavail.kind, 'dispatch_failed');
    assert.equal(unavail.reason, 'unavailable');

    const clean = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: false, model: baseModel, reviewPath: '/tmp/r.md' },
      { reviewText: '## Review\nClean.' },
    );
    assert.equal(clean.kind, 'ok');

    const partialTimeout = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: false, model: baseModel, reviewPath: '/tmp/r.md' },
      { errorCode: 'ETIMEDOUT', reviewText: 'partial output before kill' },
    );
    assert.equal(partialTimeout.kind, 'dispatch_failed');
    assert.equal(partialTimeout.reason, 'timeout');

    const partialNonZero = mapLaneOutcomeToDispatchStatus(
      { slug: 'opencode', ok: true, stubbed: false, model: baseModel, reviewPath: '/tmp/r.md' },
      { status: 1, reviewText: 'partial output before error' },
    );
    assert.equal(partialNonZero.kind, 'dispatch_failed');
    assert.equal(partialNonZero.reason, 'non_zero_exit');
  });

  test('CONT-03: tracks recurrence across rounds via exact ID and conservative alias keys', () => {
    const round1 = [
      makeFinding({ id: 'CR-01', title: 'Missing auth check', description: 'src/auth.ts:10 missing auth check', evidenceFile: 'src/auth.ts', evidenceLine: 10, dimension: 'security' }),
      makeFinding({ id: 'CR-02', title: 'Hardcoded secret leak', description: 'src/auth.ts:200 hardcoded api key', evidenceFile: 'src/auth.ts', evidenceLine: 200, dimension: 'security' }),
      makeFinding({
        id: 'P-01',
        sourceKind: 'plan',
        plan: '01-01',
        dimension: 'coverage',
        requiredProperty: 'CONT-01 covered by Task 1',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
    ];
    const round2 = [
      makeFinding({ id: 'CR-99', title: 'Unverified session token', description: 'src/auth.ts:14 unverified session', evidenceFile: 'src/auth.ts', evidenceLine: 14, dimension: 'security' }),
      makeFinding({ id: 'CR-100', title: 'SQL injection vulnerability', description: 'src/auth.ts:240 unparameterized sql query', evidenceFile: 'src/auth.ts', evidenceLine: 240, dimension: 'security' }),
      makeFinding({
        id: 'P-99',
        sourceKind: 'plan',
        plan: '01-01',
        dimension: 'coverage',
        requiredProperty: 'CONT-01 covered by Task 1',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      makeFinding({ id: 'WR-05', severity: 'warning', evidenceFile: 'src/other.ts', dimension: 'quality' }),
    ];

    const tracked = trackFindingRecurrence(round1, round2);
    assert.equal(tracked[0].recurrence, 2);
    assert.equal(tracked[1].recurrence, 1);
    assert.equal(tracked[2].recurrence, 2);
    assert.equal(tracked[3].recurrence, 1);
    assert.equal(buildFindingAliasKey(round1[0]), 'code:src/auth.ts:0:security');
  });

  test('CONT-03: loads open findings via review-history.cts (computeOpenFindings, computeIdSeed, checkReviewIds)', () => {
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '01-test');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(
      path.join(phaseDir, '01-REVIEW.pass-1.md'),
      [
        '---',
        'status: issues_found',
        '---',
        '### CR-01: Token bug',
        'src/auth.ts:10 missing check',
        '',
        '### WR-01: Edge case',
        'src/auth.ts:25 unchecked null',
        '',
      ].join('\n'),
    );
    const currentReview = [
      '---',
      'status: issues_found',
      '---',
      '### WR-01: Edge case',
      'src/auth.ts:25 unchecked null',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(phaseDir, '01-REVIEW.md'), currentReview);

    const loaded = loadOpenFindingsWithHistory(phaseDir);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.idSeed.CR, 1);
    assert.equal(loaded.idSeed.WR, 1);
    assert.equal(loaded.idCheck.ok, true);
    assert.equal(loaded.findings.length, 2);
    assert.deepEqual(loaded.findings.map((f) => f.id).sort(), ['CR-01', 'WR-01']);
    assert.equal(loaded.findings.find((f) => f.id === 'CR-01').severity, 'critical');
    assert.equal(loaded.findings.find((f) => f.id === 'WR-01').severity, 'warning');
  });

  test('CONT-03: verifies code citations and PLAN.md tasks with one-level downgrade preserving preDowngradeSeverity', () => {
    const srcDir = path.join(tmpDir, 'src');
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '01-test');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), 'line1\nline2\nline3\n');
    fs.writeFileSync(path.join(phaseDir, '01-01-PLAN.md'), '<task><name>Task 1: Build contract</name></task>\n');

    const validCode = verifyFindingEvidence(
      makeFinding({ description: 'src/auth.ts:2 missing check', evidenceFile: 'src/auth.ts', evidenceLine: 2 }),
      { repoRoot: tmpDir },
    );
    assert.equal(validCode.downgraded, false);
    assert.equal(validCode.severity, 'critical');
    assert.equal(validCode.evidenceStatus, 'verified');

    const uncheckedCode = verifyFindingEvidence(
      makeFinding({ description: 'src/auth.ts:2 missing check', evidenceFile: 'src/auth.ts', evidenceLine: 2 }),
    );
    assert.equal(uncheckedCode.downgraded, true);
    assert.equal(uncheckedCode.severity, 'warning');
    assert.equal(uncheckedCode.preDowngradeSeverity, 'critical');
    assert.equal(uncheckedCode.evidenceStatus, 'unchecked');

    const outOfRangeCode = verifyFindingEvidence(
      makeFinding({ description: 'src/auth.ts:99 missing check', evidenceFile: 'src/auth.ts', evidenceLine: 99 }),
      { repoRoot: tmpDir },
    );
    assert.equal(outOfRangeCode.downgraded, true);
    assert.equal(outOfRangeCode.severity, 'warning');
    assert.equal(outOfRangeCode.preDowngradeSeverity, 'critical');

    const ungroundedWarn = verifyFindingEvidence(
      makeFinding({
        id: 'WR-02',
        severity: 'warning',
        preDowngradeSeverity: 'warning',
        description: 'Consider naming this cleaner',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { repoRoot: tmpDir },
    );
    assert.equal(ungroundedWarn.downgraded, true);
    assert.equal(ungroundedWarn.severity, 'info');
    assert.equal(ungroundedWarn.preDowngradeSeverity, 'warning');

    const validPlan = verifyFindingEvidence(
      makeFinding({
        id: 'P-01',
        sourceKind: 'plan',
        plan: '01-01',
        task: 'Task 1',
        dimension: 'coverage',
        requiredProperty: 'Task 1 exists',
        description: 'Verified on disk',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(validPlan.downgraded, false);

    fs.writeFileSync(path.join(phaseDir, '01-10-PLAN.md'), '<task><name>Task 10: Other</name></task>\n');

    const prefixCollisionPlan = verifyFindingEvidence(
      makeFinding({
        id: 'P-03',
        sourceKind: 'plan',
        plan: '01-1',
        task: 'Task 1',
        dimension: 'coverage',
        requiredProperty: 'Task 1 exists',
        description: 'Should not match 01-10-PLAN.md or Task 10',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(prefixCollisionPlan.downgraded, true);
    assert.equal(prefixCollisionPlan.severity, 'warning');

    const taskBoundaryCollision = verifyFindingEvidence(
      makeFinding({
        id: 'P-04',
        sourceKind: 'plan',
        plan: '01-10',
        task: 'Task 1',
        dimension: 'coverage',
        requiredProperty: 'Task 1 exists',
        description: 'Should not match Task 10 in 01-10-PLAN.md',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(taskBoundaryCollision.downgraded, true);
    assert.equal(taskBoundaryCollision.severity, 'warning');

    const fabricatedPlan = verifyFindingEvidence(
      makeFinding({
        id: 'P-02',
        sourceKind: 'plan',
        plan: '01-01',
        task: 'Task 99',
        dimension: 'coverage',
        requiredProperty: 'Task 99 exists',
        description: 'Fabricated task reference',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(fabricatedPlan.downgraded, true);
    assert.equal(fabricatedPlan.severity, 'warning');
    assert.equal(fabricatedPlan.preDowngradeSeverity, 'critical');
  });

  test('Phase 3 residual: severity-max dedup, unchecked downgrade, and ## Issues YAML parsing', () => {
    const {
      deduplicateCrossFormatFindings,
      verifyFindingEvidence,
      parsePlanIssuesToFindings,
    } = require('../gsd-core/bin/lib/dispatch/contract.cjs');

    const ledgerWarn = makeFinding({ id: 'CR-50', severity: 'warning', preDowngradeSeverity: 'warning' });
    const rawCrit = makeFinding({ id: 'CR-50', severity: 'critical', preDowngradeSeverity: 'critical' });
    const merged = deduplicateCrossFormatFindings([rawCrit], [ledgerWarn]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].severity, 'critical');
    assert.equal(merged[0].preDowngradeSeverity, 'critical');

    const unchecked = verifyFindingEvidence(
      makeFinding({ id: 'CR-51', severity: 'critical', preDowngradeSeverity: 'critical', description: 'src/a.ts:1 bug' }),
      {},
    );
    assert.equal(unchecked.evidenceStatus, 'unchecked');
    assert.equal(unchecked.downgraded, true);
    assert.equal(unchecked.severity, 'warning');
    assert.equal(unchecked.preDowngradeSeverity, 'critical');

    const parsedPlan = parsePlanIssuesToFindings([
      '## Issues',
      '- severity: BLOCKER',
      '  plan: 03-01',
      '  task: Task 1',
      '  required_property: Read-only spike',
      '  description: Missing probe',
    ].join('\n'));
    assert.equal(parsedPlan.length, 1);
    assert.equal(parsedPlan[0].severity, 'critical');
    assert.equal(parsedPlan[0].plan, '03-01');
  });

  test('Phase 3 B3/W7: unparseable check output fails closed, missing description becomes drift, alias merges severity-max', () => {
    const {
      parseCheckOutput,
      parsePlanIssuesToFindings,
      parseCurrentReviewFindings,
      deduplicateCrossFormatFindings,
    } = require('../gsd-core/bin/lib/dispatch/contract.cjs');

    const badPlan = parseCheckOutput('plan-check', 'Looks mostly okay to me.');
    assert.equal(badPlan.ok, false);
    assert.equal(badPlan.reason, 'unparseable_output');

    const badCode = parseCheckOutput('code-review', 'Here are some thoughts.');
    assert.equal(badCode.ok, false);
    assert.equal(badCode.reason, 'unparseable_output');

    const missingDesc = parsePlanIssuesToFindings('## Issues\n- severity: BLOCKER\n  plan: 03-01\n');
    assert.equal(missingDesc.length, 1);
    assert.equal(missingDesc[0].severity, 'critical');
    assert.equal(missingDesc[0].driftDetected, true);

    const ledgerInfo = makeFinding({ id: 'IN-10', severity: 'info', preDowngradeSeverity: 'info', evidenceFile: 'src/x.ts', dimension: 'sec' });
    const rawCrit = makeFinding({ id: 'RAW-999', severity: 'critical', preDowngradeSeverity: 'critical', evidenceFile: 'src/x.ts', dimension: 'sec' });
    const aliasMerged = deduplicateCrossFormatFindings([rawCrit], [ledgerInfo]);
    assert.equal(aliasMerged.length, 1);
    assert.equal(aliasMerged[0].severity, 'critical');
    assert.equal(aliasMerged[0].preDowngradeSeverity, 'critical');

    // B5: Negated pass prose must NOT trigger explicitPass, and unknown severity FATAL must drift
    const negatedPlan = parseCheckOutput('plan-check', 'NOT PASSED, 3 blockers remain.');
    assert.equal(negatedPlan.ok, false);
    assert.equal(negatedPlan.reason, 'unparseable_output');

    const negatedCode = parseCheckOutput('code-review', 'Previous run PASSED but now broken.');
    assert.equal(negatedCode.ok, false);
    assert.equal(negatedCode.reason, 'unparseable_output');

    const fatalPlan = parsePlanIssuesToFindings('## Issues\n- severity: FATAL\n  plan: 03-01\n  description: Bad\n');
    assert.equal(fatalPlan.length, 1);
    assert.equal(fatalPlan[0].severity, 'critical');
    assert.equal(fatalPlan[0].driftDetected, true);

    // W6: Canonical IDs also deduplicate by alias and preserve driftDetected on merge
    const can1 = makeFinding({ id: 'WR-01', severity: 'warning', preDowngradeSeverity: 'warning', evidenceFile: 'src/y.ts', evidenceLine: 5, dimension: 'sec', driftDetected: false });
    const can2 = makeFinding({ id: 'CR-02', severity: 'critical', preDowngradeSeverity: 'critical', evidenceFile: 'src/y.ts', evidenceLine: 5, dimension: 'sec', driftDetected: true, driftFields: ['severity'] });
    const canMerged = deduplicateCrossFormatFindings([can2], [can1]);
    assert.equal(canMerged.length, 1);
    assert.equal(canMerged[0].driftDetected, true);

    // Arbitration B5: trailing text, quoted blockquotes, fenced examples, and conditional negations must NOT pass
    assert.equal(parseCheckOutput('plan-check', '## Result\nPASSED but 3 blockers').ok, false);
    assert.equal(parseCheckOutput('code-review', '## Summary\nCLEAN except auth race').ok, false);
    assert.equal(parseCheckOutput('plan-check', '> status: passed\nStill reviewing').ok, false);
    assert.equal(parseCheckOutput('code-review', '```\nstatus: passed\n```\nPending check').ok, false);
    assert.equal(parseCheckOutput('plan-check', 'not yet passed\nPASSED? No').ok, false);
    assert.equal(parseCheckOutput('plan-check', '## Result\nPASSED\n').explicitPass, true);
    assert.equal(parseCheckOutput('code-review', '## Summary\nNo issues found.\n').explicitPass, true);

    // Round 4 B5-2: Unknown severity like FATAL with WR/IN prefix must NOT be masked by prefix fallback
    const wrFatal = normalizeSeverity('FATAL', 'WR');
    assert.equal(wrFatal.severity, null);
    assert.equal(wrFatal.drifted, true);
    const inFatal = normalizeSeverity('FATAL', 'IN');
    assert.equal(inFatal.severity, null);
    assert.equal(inFatal.drifted, true);

    const wrPlanFatal = parsePlanIssuesToFindings('## Issues\n- id: WR-01\n  severity: FATAL\n  plan: 03-01\n  description: Critical failure\n');
    assert.equal(wrPlanFatal.length, 1);
    assert.equal(wrPlanFatal[0].severity, 'critical');
    assert.equal(wrPlanFatal[0].driftDetected, true);
    const inPlanFatal = parsePlanIssuesToFindings('## Issues\n- id: IN-01\n  severity: FATAL\n  plan: 03-01\n  description: Critical failure\n');
    assert.equal(inPlanFatal.length, 1);
    assert.equal(inPlanFatal[0].severity, 'critical');
    assert.equal(inPlanFatal[0].driftDetected, true);

    // DEBT-04: Strict PASSED header-adjacent contract, ~~~ / 4-space code blocks, multi-line contradictions, prefix-mismatch drift
    assert.equal(parseCheckOutput('plan-check', 'PASSED').ok, false);
    assert.equal(parseCheckOutput('code-review', 'PASSED').ok, false);
    assert.equal(parseCheckOutput('code-review', '## Result\nPASSED\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '~~~\n## Result\nPASSED\n~~~\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '    ## Result\n    PASSED\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '"\nstatus: passed\n"').ok, false);
    assert.equal(parseCheckOutput('plan-check', '## Result\nPASSED\nBLOCKERS REMAIN').ok, false);
    assert.equal(parseCheckOutput('code-review', '## Summary\nNo issues found.\nCRITICAL: leaked secret').ok, false);
    assert.equal(parseCheckOutput('plan-check', '## Result\n\nPASSED\n').explicitPass, true);
    assert.equal(parseCheckOutput('code-review', '## Summary\n\nNo issues found.\n').explicitPass, true);
    assert.equal(parseCheckOutput('plan-check', 'status: passed\n').explicitPass, true);

    // Prefix-vs-severity mismatch (WR-* / IN-* declared CRITICAL/BLOCKER) flagged as drift
    const wrCritPlan = parsePlanIssuesToFindings('## Issues\n- id: WR-01\n  severity: CRITICAL\n  plan: 04-01\n  description: Drift\n');
    assert.equal(wrCritPlan[0].driftDetected, true);
    assert.ok(wrCritPlan[0].driftFields.includes('severity'));

    const wrCritCode = parseCurrentReviewFindings('### WR-02: [BLOCKER] Mismatched prefix\nsrc/x.ts:1 problem\n');
    assert.equal(wrCritCode[0].driftDetected, true);
    assert.ok(wrCritCode[0].driftFields.includes('severity'));

    // loadOpenFindingsWithHistory ledger regression for WR-01/IN-01 + FATAL
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { loadOpenFindingsWithHistory } = require('../gsd-core/bin/lib/dispatch/contract.cjs');
    const histPhaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-hist-'));
    try {
      fs.writeFileSync(
        path.join(histPhaseDir, '04-REVIEW.md'),
        [
          '---',
          'status: issues_found',
          '---',
          '### WR-01: Warning item',
          '**Severity:** warning',
          'src/w.ts:1 minor',
          '',
          '### IN-01: Info item',
          '**Severity:** info',
          'src/i.ts:2 note',
          '',
          '### WR-02: Fatal drift item',
          '**Severity:** FATAL',
          'src/f.ts:3 crash',
          '',
        ].join('\n'),
      );
      const loadedHist = loadOpenFindingsWithHistory(histPhaseDir);
      assert.equal(loadedHist.ok, true);
      assert.ok(loadedHist.findings.some((f) => f.id === 'WR-01' && f.severity === 'warning'));
      assert.ok(loadedHist.findings.some((f) => f.id === 'IN-01' && f.severity === 'info'));
      const wr02 = loadedHist.findings.find((f) => f.id === 'WR-02');
      assert.ok(wr02 && wr02.severity === 'critical' && wr02.driftDetected === true);
    } finally {
      cleanup(histPhaseDir);
    }
  });

  test('GATE-01 mutation hardening: contract severity, counts, evidence hooks, and parser boundaries', () => {
    const {
      normalizeSeverity,
      aggregateSeverityCounts,
      mapLaneOutcomeToDispatchStatus,
      parseCheckOutput,
      parsePlanIssuesToFindings,
      parseCurrentReviewFindings,
      deduplicateCrossFormatFindings,
      verifyFindingEvidence,
    } = require('../gsd-core/bin/lib/dispatch/contract.cjs');

    // Every normalizeSeverity branch
    for (const term of ['CRITICAL', 'BLOCKER']) {
      const r = normalizeSeverity(term);
      assert.equal(r.severity, 'critical');
      assert.equal(r.drifted, false);
    }
    assert.equal(normalizeSeverity('HIGH').drifted, true);
    assert.equal(normalizeSeverity('WARNING').severity, 'warning');
    assert.equal(normalizeSeverity('INFO').severity, 'info');
    assert.deepEqual(normalizeSeverity('', 'CR'), { severity: 'critical', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', 'BL'), { severity: 'critical', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', 'WR'), { severity: 'warning', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', 'IN'), { severity: 'info', drifted: false, rawTerm: '' });
    assert.deepEqual(normalizeSeverity('', undefined), { severity: null, drifted: false, rawTerm: '' });

    // aggregateSeverityCounts exact totals
    const counts = aggregateSeverityCounts([
      makeFinding({ id: 'C1', severity: 'critical', preDowngradeSeverity: 'critical', driftDetected: true }),
      makeFinding({ id: 'W1', severity: 'warning', preDowngradeSeverity: 'critical', driftDetected: false }),
      makeFinding({ id: 'I1', severity: 'info', preDowngradeSeverity: 'warning', driftDetected: true }),
    ]);
    assert.equal(counts.criticalCount, 1);
    assert.equal(counts.warningCount, 1);
    assert.equal(counts.infoCount, 1);
    assert.equal(counts.preDowngrade.criticalCount, 2);
    assert.equal(counts.preDowngrade.warningCount, 1);
    assert.equal(counts.driftCount, 2);

    // mapLaneOutcomeToDispatchStatus exact errorCode/status/reason/detail
    const stTimeout = mapLaneOutcomeToDispatchStatus(
      { stubbed: true, reason: 'runner_failed', reviewPath: '/tmp/r.md' },
      { status: null, errorCode: 'ETIMEDOUT', idleTimedOut: false, reviewText: '' },
    );
    assert.equal(stTimeout.kind, 'dispatch_failed');
    assert.equal(stTimeout.reason, 'timeout');
    assert.ok(stTimeout.detail.length > 0);
    assert.equal(stTimeout.reviewPath, '/tmp/r.md');

    const stIdle = mapLaneOutcomeToDispatchStatus(
      { stubbed: true, reason: 'idle' },
      { status: 1, idleTimedOut: true, reviewText: '' },
    );
    assert.equal(stIdle.kind, 'dispatch_failed');
    assert.equal(stIdle.reason, 'idle_timeout');

    const stExit = mapLaneOutcomeToDispatchStatus(
      { ok: true, stubbed: true },
      { status: 2, idleTimedOut: false, reviewText: 'err' },
    );
    assert.equal(stExit.kind, 'dispatch_failed');
    assert.equal(stExit.reason, 'non_zero_exit');

    const stMissingReview = mapLaneOutcomeToDispatchStatus(
      { ok: false, stubbed: false, reviewPath: '/tmp/nonexistent-review-xyz.md' },
      { status: 0, idleTimedOut: false, reviewText: 'err' },
    );
    assert.equal(stMissingReview.kind, 'dispatch_failed');
    assert.equal(stMissingReview.reason, 'unavailable');

    // parseCheckOutput full shape assertions (kills ok:false & findings:['Stryker'] mutants)
    for (const [mode, txt] of [
      ['plan-check', '## Result\nVERIFICATION PASSED\n'],
      ['plan-check', '## Result\nNO ISSUES FOUND.\n'],
      ['plan-check', '## Result\n0 ISSUES\n'],
      ['plan-check', '<!-- note -->\nstatus: clean\n'],
      ['code-review', '## Summary\nCLEAN\n'],
      ['code-review', '## Summary\nLGTM\n'],
      ['code-review', 'status: passed\n'],
    ]) {
      const res = parseCheckOutput(mode, txt);
      assert.equal(res.ok, true, `expected ok for ${mode}: ${txt}`);
      assert.equal(res.explicitPass, true);
      assert.deepEqual(res.findings, []);
    }

    for (const [mode, txt] of [
      ['plan-check', '   '],
      ['plan-check', '## Result\nNOT YET PASSED\n'],
      ['plan-check', '## Result\nNEVER PASSED\n'],
      ['plan-check', '## Result\nPASSED\nSTILL BROKEN\n'],
      ['plan-check', '## Result\nPASSED\nNO LONGER works\n'],
      ['plan-check', '## Result\nPASSED\nUNRESOLVED\n'],
      ['plan-check', '\t## Result\n\tPASSED\n'],
      ['code-review', '## Summary\nCLEAN\nFAILED check\n'],
      ['code-review', '## Summary\nPASSED? No\n'],
    ]) {
      const res = parseCheckOutput(mode, txt);
      assert.equal(res.ok, false, `expected fail for ${mode}: ${txt}`);
      assert.equal(res.reason, 'unparseable_output');
      assert.ok(typeof res.detail === 'string' && res.detail.length > 0);
    }

    // parsePlanIssuesToFindings multiple items, bracketed & alias keys, ## Other termination
    const multiPlan = parsePlanIssuesToFindings([
      '## Issues',
      '- [WARNING] Missing check detail',
      '  plan: "05-01"',
      '  task: Task 1',
      '  required_property: Prop 1',
      '- id: BL-99',
      '  level: BLOCKER',
      '  issue: Broken link',
      '## Notes',
      '- [BLOCKER] Should not parse outside ## Issues',
    ].join('\n'));
    assert.equal(multiPlan.length, 2);
    assert.equal(multiPlan[0].severity, 'warning');
    assert.equal(multiPlan[0].plan, '05-01');
    assert.equal(multiPlan[0].task, 'Task 1');
    assert.equal(multiPlan[0].requiredProperty, 'Prop 1');
    assert.equal(multiPlan[1].id, 'BL-99');
    assert.equal(multiPlan[1].severity, 'critical');
    assert.equal(multiPlan[1].description, 'Broken link');

    // parseCurrentReviewFindings title-only & section boundary
    const revParsed = parseCurrentReviewFindings([
      '### CR-11: Title only critical',
      '## Summary',
      'Ignored body after section change',
      '### WR-12: Body warning',
      'src/a.ts:4 fix null',
    ].join('\n'));
    assert.equal(revParsed.length, 2);
    assert.equal(revParsed[0].id, 'CR-11');
    assert.equal(revParsed[0].description, 'Title only critical');
    assert.equal(revParsed[1].id, 'WR-12');

    // verifyFindingEvidence custom hooks + line 0 + traversal rejection
    const hookVerified = verifyFindingEvidence(
      makeFinding({ id: 'CR-20', description: 'src/ok.ts:2 bad', evidenceFile: 'src/ok.ts', evidenceLine: 2 }),
      {
        fileExists: (p) => p === 'src/ok.ts',
        readFileBounded: () => 'line1\nline2\nline3\n',
      },
    );
    assert.equal(hookVerified.downgraded, false);
    assert.equal(hookVerified.evidenceStatus, 'verified');

    const hookOutOfRange = verifyFindingEvidence(
      makeFinding({ id: 'CR-21', description: 'src/ok.ts:99 bad', evidenceFile: 'src/ok.ts', evidenceLine: 99 }),
      {
        fileExists: (p) => p === 'src/ok.ts',
        readFileBounded: () => 'line1\nline2\n',
      },
    );
    assert.equal(hookOutOfRange.downgraded, true);
    assert.equal(hookOutOfRange.severity, 'warning');
    assert.equal(hookOutOfRange.evidenceStatus, 'downgraded');

    // deduplicateCrossFormatFindings same-ID merge
    const d1 = makeFinding({ id: 'CR-50', severity: 'warning', preDowngradeSeverity: 'warning', evidenceFile: 'src/z.ts', dimension: 'sec' });
    const d2 = makeFinding({ id: 'CR-50', severity: 'critical', preDowngradeSeverity: 'critical', evidenceFile: 'src/z.ts', dimension: 'sec', driftDetected: true });
    const dMerged = deduplicateCrossFormatFindings([d1], [d2]);
    assert.equal(dMerged.length, 1);
    assert.equal(dMerged[0].severity, 'critical');
    assert.equal(dMerged[0].driftDetected, true);
  });
});

describe('dispatch-contract mutation hardening (table-driven)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('normalizeSeverity & detectFindingFieldDrift & aggregateSeverityCounts cover all branches', () => {
    const cases = [
      [' blocker ', undefined, { severity: 'critical', drifted: false, rawTerm: 'blocker' }],
      ['CRITICAL', undefined, { severity: 'critical', drifted: false, rawTerm: 'CRITICAL' }],
      [' warning ', undefined, { severity: 'warning', drifted: false, rawTerm: 'warning' }],
      ['info', undefined, { severity: 'info', drifted: false, rawTerm: 'info' }],
      ['HIGH', undefined, { severity: null, drifted: true, rawTerm: 'HIGH' }],
      ['medium', undefined, { severity: null, drifted: true, rawTerm: 'medium' }],
      ['LOW', undefined, { severity: null, drifted: true, rawTerm: 'LOW' }],
      ['URGENT', undefined, { severity: null, drifted: true, rawTerm: 'URGENT' }],
      [null, ' cr ', { severity: 'critical', drifted: false, rawTerm: '' }],
      [123, ' bl ', { severity: 'critical', drifted: false, rawTerm: '' }],
      ['', ' wr ', { severity: 'warning', drifted: false, rawTerm: '' }],
      ['', ' in ', { severity: 'info', drifted: false, rawTerm: '' }],
      ['', 'XX', { severity: null, drifted: false, rawTerm: '' }],
      [undefined, '', { severity: null, drifted: false, rawTerm: '' }],
    ];
    for (const [input, prefix, expected] of cases) {
      assert.deepEqual(normalizeSeverity(input, prefix), expected);
    }

    assert.deepEqual(detectFindingFieldDrift({}), []);
    assert.deepEqual(detectFindingFieldDrift({ affected_field: 1 }), ['affected_field']);

    const counts = aggregateSeverityCounts([
      makeFinding({ severity: 'info', preDowngradeSeverity: undefined, driftDetected: false }),
      makeFinding({ severity: 'warning', preDowngradeSeverity: 'info', driftDetected: false }),
    ]);
    assert.deepEqual(counts, {
      criticalCount: 0,
      warningCount: 1,
      infoCount: 1,
      total: 2,
      driftCount: 0,
      preDowngrade: { criticalCount: 0, warningCount: 0, infoCount: 2, total: 2 },
    });
  });

  test('buildFindingAliasKey & deduplicateCrossFormatFindings cover exact merge and no-op reuse', () => {
    assert.equal(buildFindingAliasKey(makeFinding({ dimension: '   ' })), null);
    assert.equal(buildFindingAliasKey(makeFinding({ sourceKind: 'code', evidenceFile: '  ' })), null);
    assert.equal(
      buildFindingAliasKey(makeFinding({ sourceKind: 'code', evidenceFile: 'src\\a.ts', evidenceLine: undefined, dimension: 'Sec ' })),
      'code:src/a.ts:na:sec',
    );
    assert.equal(
      buildFindingAliasKey(makeFinding({ sourceKind: 'plan', plan: undefined, requiredProperty: 'prop', dimension: 'dim' })),
      null,
    );
    assert.equal(
      buildFindingAliasKey(makeFinding({ sourceKind: 'plan', plan: '05-01', requiredProperty: undefined, dimension: 'dim' })),
      null,
    );
    assert.equal(
      buildFindingAliasKey(makeFinding({ sourceKind: 'plan', plan: ' 05-01 ', requiredProperty: ' Prop ', dimension: ' Dim ' })),
      'plan:05-01:dim:prop',
    );

    // Identical finding returns exact same reference (no-op merge)
    const base = makeFinding({ id: 'CR-10', evidenceStatus: 'verified', driftFields: ['a'] });
    const dup = makeFinding({ id: 'CR-10', evidenceStatus: 'verified', driftFields: ['a'] });
    const sameRes = deduplicateCrossFormatFindings([dup], [base]);
    assert.equal(sameRes.length, 1);
    assert.equal(sameRes[0], base);

    // Empty ID deduplicates by alias; non-verified evidenceStatus wins over verified
    const l1 = makeFinding({
      id: '',
      severity: 'info',
      preDowngradeSeverity: 'info',
      evidenceFile: 'src/x.ts',
      evidenceLine: 5,
      dimension: 'sec',
      evidenceStatus: 'verified',
      driftFields: ['a'],
    });
    const r1 = makeFinding({
      id: '',
      severity: 'critical',
      preDowngradeSeverity: 'critical',
      evidenceFile: 'src/x.ts',
      evidenceLine: 7,
      dimension: 'sec',
      evidenceStatus: 'downgraded',
      downgraded: true,
      driftDetected: true,
      driftFields: ['b'],
    });
    const merged = deduplicateCrossFormatFindings([r1], [l1]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].severity, 'critical');
    assert.equal(merged[0].preDowngradeSeverity, 'critical');
    assert.equal(merged[0].downgraded, true);
    assert.equal(merged[0].driftDetected, true);
    assert.deepEqual(merged[0].driftFields, ['a', 'b']);
    assert.equal(merged[0].evidenceStatus, 'downgraded');

    // Existing non-verified evidenceStatus is preserved over incoming verified
    const l2 = makeFinding({ id: 'WR-10', severity: 'warning', preDowngradeSeverity: 'warning', evidenceStatus: 'unchecked' });
    const r2 = makeFinding({ id: 'WR-10', severity: 'warning', preDowngradeSeverity: 'warning', evidenceStatus: 'verified' });
    const merged2 = deduplicateCrossFormatFindings([r2], [l2]);
    assert.equal(merged2[0].evidenceStatus, 'unchecked');
  });

  test('mapLaneOutcomeToDispatchStatus covers all failure reasons, details, and reviewPath', () => {
    const cases = [
      [
        { ok: false, slug: 'c1', reason: 'r1' },
        { idleTimedOut: true },
        { kind: 'dispatch_failed', slug: 'c1', reason: 'idle_timeout', detail: 'r1' },
      ],
      [
        { ok: false, slug: 'c2', detail: 'd2', reviewPath: 'R.md' },
        { errorCode: 'ETIMEDOUT' },
        { kind: 'dispatch_failed', slug: 'c2', reason: 'timeout', detail: 'd2', reviewPath: 'R.md' },
      ],
      [
        { ok: false, slug: 'c3' },
        {},
        { kind: 'dispatch_failed', slug: 'c3', reason: 'unavailable', detail: 'lane unavailable' },
      ],
      [
        { ok: true, stubbed: true, slug: 's1' },
        { idleTimedOut: true },
        { kind: 'dispatch_failed', slug: 's1', reason: 'idle_timeout', detail: 'lane produced diagnostic stub (idle_timeout)' },
      ],
      [
        { ok: true, stubbed: true, slug: 's2' },
        { errorCode: 'ETIMEDOUT' },
        { kind: 'dispatch_failed', slug: 's2', reason: 'timeout', detail: 'lane produced diagnostic stub (timeout)' },
      ],
      [
        { ok: true, stubbed: true, slug: 's3', reviewPath: 'S.md' },
        { status: 2 },
        { kind: 'dispatch_failed', slug: 's3', reason: 'non_zero_exit', detail: 'lane produced diagnostic stub (non_zero_exit)', reviewPath: 'S.md' },
      ],
      [
        { ok: true, stubbed: true, slug: 's4', detail: 'custom stub' },
        { status: 0 },
        { kind: 'dispatch_failed', slug: 's4', reason: 'empty_output', detail: 'custom stub' },
      ],
      [
        { ok: true, stubbed: false, slug: 'e1' },
        { idleTimedOut: true },
        { kind: 'dispatch_failed', slug: 'e1', reason: 'idle_timeout', detail: 'lane execution failed (idle_timeout)' },
      ],
      [
        { ok: true, stubbed: false, slug: 'e2' },
        { errorCode: 'ETIMEDOUT' },
        { kind: 'dispatch_failed', slug: 'e2', reason: 'timeout', detail: 'lane execution failed (timeout)' },
      ],
      [
        { ok: true, stubbed: false, slug: 'e3', detail: 'exit 3', reviewPath: 'E.md' },
        { status: 3 },
        { kind: 'dispatch_failed', slug: 'e3', reason: 'non_zero_exit', detail: 'exit 3', reviewPath: 'E.md' },
      ],
      [
        { ok: true, stubbed: false, slug: 'e4', reviewPath: 'E4.md' },
        { emptyOutput: true },
        { kind: 'dispatch_failed', slug: 'e4', reason: 'empty_output', detail: 'lane returned empty output', reviewPath: 'E4.md' },
      ],
      [
        { ok: true, stubbed: false, slug: 'e5' },
        { reviewText: '   \n\t  ' },
        { kind: 'dispatch_failed', slug: 'e5', reason: 'empty_output', detail: 'lane returned empty output' },
      ],
      [
        { ok: true, stubbed: false, slug: 'ok1', reviewPath: 'OK.md' },
        { status: 0, reviewText: 'PASSED' },
        { kind: 'ok', slug: 'ok1', reviewPath: 'OK.md' },
      ],
      [
        { ok: true, stubbed: false, slug: 'ok2' },
        {},
        { kind: 'ok', slug: 'ok2' },
      ],
    ];
    for (const [res, outcome, expected] of cases) {
      assert.deepEqual(mapLaneOutcomeToDispatchStatus(res, outcome), expected);
    }
  });

  test('trackFindingRecurrence handles line bounds, token overlap, stopwords, plan aliases, and consumed guard', () => {
    const prev = [
      makeFinding({
        id: 'A1',
        evidenceFile: 'src/a.ts',
        evidenceLine: 10,
        dimension: 'sec',
        title: 'Token leak',
        description: 'src/a.ts:10 missing check for the token',
        recurrence: 2,
      }),
      makeFinding({
        id: 'P1',
        sourceKind: 'plan',
        plan: '05-01',
        requiredProperty: 'prop',
        dimension: 'plan-check',
        recurrence: 1,
      }),
    ];

    // 1) Exact line distance 15 -> compatible without token overlap; consumed once
    const curr1 = makeFinding({
      id: '',
      evidenceFile: 'src/a.ts',
      evidenceLine: 14,
      dimension: 'sec',
      description: 'src/a.ts:14 totally different',
    });
    const curr1Dup = makeFinding({
      id: '',
      evidenceFile: 'src/a.ts',
      evidenceLine: 14,
      dimension: 'sec',
      description: 'src/a.ts:14 second copy',
    });
    const r1 = trackFindingRecurrence(prev, [curr1, curr1Dup]);
    assert.equal(r1[0].recurrence, 3);
    assert.equal(r1[1].recurrence, 1);

    // 2) Stopwords-only overlap with missing line -> NOT compatible; meaningful token 'leak' -> compatible
    const prevNoLine = [
      makeFinding({
        id: 'B1',
        evidenceFile: 'src/b.ts',
        evidenceLine: 1,
        dimension: 'sec',
        title: 'the and for missing check',
        description: 'src/b.ts:1 ab',
        recurrence: 1,
      }),
    ];
    const currStopwordOnly = makeFinding({
      id: '',
      evidenceFile: 'src/b.ts',
      evidenceLine: undefined,
      dimension: 'sec',
      title: 'missing check with that',
      description: 'src/b.ts:10',
    });
    assert.equal(trackFindingRecurrence(prevNoLine, [currStopwordOnly])[0].recurrence, 1);

    // 3) Plan alias always compatible
    const currPlan = makeFinding({
      id: '',
      sourceKind: 'plan',
      plan: '05-01',
      requiredProperty: 'prop',
      dimension: 'plan-check',
    });
    assert.equal(trackFindingRecurrence(prev, [currPlan])[0].recurrence, 2);
  });

  test('parseCurrentReviewFindings & loadOpenFindingsWithHistory cover CRLF, sections, drift, and error paths', () => {
    const md = [
      '### CR-01\r',
      'src/app.ts:10 body without title\r',
      '### WR-02: [CRITICAL] Prefix drift in title\r',
      '## Summary\r',
      '### IN-03: Ignored after h2\r',
      '### IN-04: severity: BLOCKER\r',
      'src/app.ts:12 leaked key\r',
      '### WR-05: **Severity:** FATAL\r',
      'src/app.ts:15 crash\r',
    ].join('\n');

    const parsed = parseCurrentReviewFindings(md);
    assert.equal(parsed.length, 5);
    assert.equal(parsed[0].id, 'CR-01');
    assert.equal(parsed[0].title, undefined);
    assert.equal(parsed[0].description, 'src/app.ts:10 body without title');
    assert.equal(parsed[1].id, 'WR-02');
    assert.equal(parsed[1].severity, 'critical');
    assert.equal(parsed[1].driftDetected, true);
    assert.deepEqual(parsed[1].driftFields, ['severity']);
    assert.equal(parsed[1].description, '[CRITICAL] Prefix drift in title');
    assert.equal(parsed[2].id, 'IN-03');
    assert.equal(parsed[2].severity, 'info');
    assert.equal(parsed[3].id, 'IN-04');
    assert.equal(parsed[3].severity, 'critical');
    assert.equal(parsed[3].driftDetected, true);
    assert.equal(parsed[4].id, 'WR-05');
    assert.equal(parsed[4].severity, 'critical');
    assert.equal(parsed[4].driftDetected, true);

    // Missing phaseDir or includeCurrentReview: false
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-test');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(phaseDir, '05-REVIEW.md'), '### WR-01: Test\nsrc/a.ts:1 x\n', 'utf8');
    const noCurr = loadOpenFindingsWithHistory(phaseDir, { includeCurrentReview: false });
    assert.equal(noCurr.ok, true);
    assert.equal(noCurr.findings.length, 0);
  });

  test('verifyFindingEvidence covers empty file, traversal, unchecked ctx, info floor, and plan task boundaries', () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src', 'empty.ts'), '', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'src', 'two.ts'), 'line1\nline2', 'utf8');

    // Empty file -> 0 lines -> line 1 out of range
    const emptyRes = verifyFindingEvidence(
      makeFinding({ id: 'CR-30', description: 'src/empty.ts:1 bad', evidenceFile: 'src/empty.ts', evidenceLine: 1 }),
      { repoRoot: tmpDir },
    );
    assert.equal(emptyRes.downgraded, true);
    assert.equal(emptyRes.severity, 'warning');
    assert.match(emptyRes.downgradeReason, /cited line out of range.*0 lines/);

    // File without trailing newline has 2 lines -> line 2 verified, line 3 out of range
    const twoOk = verifyFindingEvidence(
      makeFinding({ id: 'CR-31', description: 'src/two.ts:2 ok', evidenceFile: 'src/two.ts', evidenceLine: 2 }),
      { repoRoot: tmpDir },
    );
    assert.equal(twoOk.downgraded, false);
    assert.equal(twoOk.evidenceStatus, 'verified');

    // Path traversal -> rejected
    const travRes = verifyFindingEvidence(
      makeFinding({ id: 'CR-32', description: '../outside.ts:1 bad', evidenceFile: '../outside.ts', evidenceLine: 1 }),
      { repoRoot: tmpDir },
    );
    assert.equal(travRes.downgraded, true);
    assert.match(travRes.downgradeReason, /does not exist/);

    // Unchecked context -> downgraded with unchecked status
    const unchecked = verifyFindingEvidence(
      makeFinding({ id: 'CR-33', description: 'src/two.ts:1 ok', evidenceFile: 'src/two.ts', evidenceLine: 1 }),
      {},
    );
    assert.equal(unchecked.downgraded, true);
    assert.equal(unchecked.evidenceStatus, 'unchecked');
    assert.equal(unchecked.downgradeReason, 'evidence unchecked (no repository/phase verification context)');

    // Info floor stays info (not downgraded)
    const infoMissing = verifyFindingEvidence(
      makeFinding({ id: 'IN-34', severity: 'info', preDowngradeSeverity: 'info', description: 'no cite', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(infoMissing.severity, 'info');
    assert.equal(infoMissing.downgraded, false);
    assert.equal(infoMissing.evidenceStatus, 'verified');

    // Plan finding: missing fields, missing plan, task boundary ('Task 1' must not match 'Task 10')
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-test');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Plan\nTask 10: something\n', 'utf8');

    const planMissingProps = verifyFindingEvidence(
      makeFinding({
        id: 'BL-P1',
        sourceKind: 'plan',
        plan: '05-01',
        requiredProperty: undefined,
        description: '  ',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(planMissingProps.downgraded, true);
    assert.equal(planMissingProps.downgradeReason, 'missing plan, required_property, or description');

    const planTaskBoundary = verifyFindingEvidence(
      makeFinding({
        id: 'BL-P2',
        sourceKind: 'plan',
        plan: '05-01',
        task: 'Task 1',
        requiredProperty: 'verify',
        description: 'Missing verify',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(planTaskBoundary.downgraded, true);
    assert.match(planTaskBoundary.downgradeReason, /cited task not found in 05-01-PLAN\.md: Task 1/);

    const planValidNoTask = verifyFindingEvidence(
      makeFinding({
        id: 'BL-P3',
        sourceKind: 'plan',
        plan: '05-01-PLAN.md',
        requiredProperty: 'verify',
        description: 'Valid plan ref',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(planValidNoTask.downgraded, false);
    assert.equal(planValidNoTask.evidenceStatus, 'verified');
  });

  test('parsePlanIssuesToFindings & parseCheckOutput cover all pass markers, negations, fences, and errors', () => {
    const planMd = [
      '## Intro',
      '- severity: WARNING',
      '## Issues',
      '```yaml',
      '- severity: INFO',
      '```',
      '- [WARNING] "Bracketed warning"',
      '- id: WR-99',
      '  severity: BLOCKER',
      '  plan: 05-01',
      '  task: Task 1',
      '  required_property: verify',
      '  title: Drift title',
      '  issue: Missing verify block',
      '- level: INFO',
      '  title: Info title',
      '- severity: ""',
      '  description: ""',
      '## Result',
      'PASSED',
    ].join('\n');

    const issues = parsePlanIssuesToFindings(planMd);
    assert.equal(issues.length, 5);
    assert.equal(issues[0].severity, 'critical');
    assert.deepEqual(issues[0].driftFields, ['description']);
    assert.equal(issues[1].severity, 'warning');
    assert.equal(issues[1].description, '"Bracketed warning"');
    assert.equal(issues[2].id, 'WR-99');
    assert.equal(issues[2].severity, 'critical');
    assert.equal(issues[2].driftDetected, true);
    assert.deepEqual(issues[2].driftFields, ['severity']);
    assert.equal(issues[3].id, 'IN-PLAN-4');
    assert.equal(issues[3].severity, 'info');
    assert.equal(issues[3].description, 'Info title');
    assert.equal(issues[4].id, 'BL-PLAN-5');
    assert.equal(issues[4].driftDetected, true);
    assert.deepEqual(issues[4].driftFields, ['severity', 'description']);
    assert.equal(issues[4].description, 'Issue entry missing description (BL-PLAN-5)');

    // parseCheckOutput table-driven cases
    const passCases = [
      ['plan-check', '## Result\nVERIFICATION PASSED', true],
      ['plan-check', '## Result\n<!-- ok -->\nPASSED.', true],
      ['plan-check', '## Result\nNO ISSUES', true],
      ['plan-check', '## Result\nNO ISSUES FOUND', true],
      ['plan-check', '## Result\n0 ISSUES', true],
      ['plan-check', 'status: passed.', true],
      ['code-review', '## Summary\nCLEAN', true],
      ['code-review', '## Summary\nLGTM.', true],
      ['code-review', '## Summary\nPASSED', true],
      ['code-review', '## Summary\n0 ISSUES.', true],
      ['code-review', 'status: clean', true],
    ];
    for (const [mode, text, expPass] of passCases) {
      const res = parseCheckOutput(mode, text);
      assert.equal(res.ok, true, `Expected ok for ${mode}: ${text}`);
      assert.equal(res.explicitPass, expPass);
      assert.deepEqual(res.findings, []);
    }

    const failCases = [
      ['plan-check', '   \n', 'Empty check output'],
      ['plan-check', 'Just prose', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['code-review', 'Just prose', 'Code review output contained neither ### CR/BL/WR/IN-NN findings nor an explicit clean/pass marker'],
      ['plan-check', '```\n## Result\nPASSED\n```', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['plan-check', '~~~\n## Result\nPASSED\n~~~', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['plan-check', '\t## Result\n\tPASSED', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['plan-check', '> ## Result\n> PASSED', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['plan-check', '"\nstatus: passed\n"', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['plan-check', '## Result\nNOT YET PASSED', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['code-review', '## Summary\nNOT CLEAN', 'Code review output contained neither ### CR/BL/WR/IN-NN findings nor an explicit clean/pass marker'],
      ['plan-check', '## Result\nPASSED\nUNRESOLVED items', 'Plan check output contained neither ## Issues entries nor an explicit PASS marker'],
      ['code-review', '## Summary\nCLEAN?', 'Code review output contained neither ### CR/BL/WR/IN-NN findings nor an explicit clean/pass marker'],
      ['code-review', '## Summary\nCLEAN\nBLOCKER: bug', 'Code review output contained neither ### CR/BL/WR/IN-NN findings nor an explicit clean/pass marker'],
    ];
    for (const [mode, text, expDetail] of failCases) {
      const res = parseCheckOutput(mode, text);
      assert.equal(res.ok, false, `Expected unparseable for ${mode}: ${text}`);
      assert.equal(res.reason, 'unparseable_output');
      assert.equal(res.detail, expDetail);
    }
  });
});

describe('dispatch-contract mutation hardening round 2', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('whitespace normalizeSeverity, 15-line alias buckets, and mergeFindingMaxSeverity no-downgrade/max-rank', () => {
    assert.deepEqual(normalizeSeverity('   ', 'CR'), { severity: 'critical', drifted: false, rawTerm: '' });
    assert.equal(buildFindingAliasKey(makeFinding({ sourceKind: 'plan', plan: '  ', requiredProperty: 'p', dimension: 'd' })), null);
    assert.equal(buildFindingAliasKey(makeFinding({ sourceKind: 'plan', plan: '05-01', requiredProperty: '  ', dimension: 'd' })), null);

    // Line 14 -> bucket 0, line 15 -> bucket 1 -> must NOT deduplicate together
    const f14 = makeFinding({ id: '', evidenceFile: 'src/m.ts', evidenceLine: 14, dimension: 'sec', severity: 'warning', preDowngradeSeverity: 'warning' });
    const f15 = makeFinding({ id: '', evidenceFile: 'src/m.ts', evidenceLine: 15, dimension: 'sec', severity: 'critical', preDowngradeSeverity: 'critical' });
    assert.equal(deduplicateCrossFormatFindings([f15], [f14]).length, 2);

    // Existing critical > incoming warning keeps critical; existing downgraded/drift stays true
    const high = makeFinding({
      id: 'CR-90',
      severity: 'critical',
      preDowngradeSeverity: 'critical',
      downgraded: true,
      driftDetected: true,
      driftFields: ['a'],
      evidenceStatus: 'downgraded',
    });
    const low = makeFinding({
      id: 'CR-90',
      severity: 'info',
      preDowngradeSeverity: 'info',
      downgraded: false,
      driftDetected: false,
      driftFields: ['a'],
      evidenceStatus: 'verified',
    });
    const kept = deduplicateCrossFormatFindings([low], [high]);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].severity, 'critical');
    assert.equal(kept[0].preDowngradeSeverity, 'critical');
    assert.equal(kept[0].downgraded, true);
    assert.equal(kept[0].driftDetected, true);
    assert.equal(kept[0].evidenceStatus, 'downgraded');
    assert.equal(kept[0], high);
  });

  test('meaningfulTokens strips citations, enforces >=3 chars and all stopwords, and checks 0..14 line diff', () => {
    // Citation src/tok.ts:12 must not count as token 'tok' or 'src'; 2-char 'xy' must not match; stopwords must not match
    const prev = [
      makeFinding({
        id: 'T-1',
        evidenceFile: 'src/tok.ts',
        evidenceLine: 1,
        dimension: 'sec',
        title: 'xy the and for with that this from into missing check',
        description: 'src/tok.ts:12 xy',
        recurrence: 1,
      }),
    ];
    const currNoMatch = makeFinding({
      id: '',
      evidenceFile: 'src/tok.ts',
      evidenceLine: undefined,
      dimension: 'sec',
      title: 'xy this from into tok src',
      description: 'src/tok.ts:12 xy',
    });
    assert.equal(trackFindingRecurrence(prev, [currNoMatch])[0].recurrence, 1);

    // 3-char meaningful token 'abc' matches when both are in 'na' bucket (no line number)
    const prev3 = [
      makeFinding({
        id: 'T-2',
        evidenceFile: 'src/tok.ts',
        evidenceLine: undefined,
        dimension: 'sec',
        title: 'abc',
        description: 'src/tok.ts',
        recurrence: 1,
      }),
    ];
    const curr3 = makeFinding({
      id: '',
      evidenceFile: 'src/tok.ts',
      evidenceLine: undefined,
      dimension: 'sec',
      title: 'abc',
      description: 'src/tok.ts',
    });
    assert.equal(trackFindingRecurrence(prev3, [curr3])[0].recurrence, 2);

    // Same bucket line diff 14 (0 vs 14) matches without token overlap
    const curr14 = makeFinding({
      id: '',
      evidenceFile: 'src/tok.ts',
      evidenceLine: 14,
      dimension: 'sec',
      title: 'unrelated',
      description: 'src/tok.ts:14 unrelated',
    });
    assert.equal(trackFindingRecurrence(prev, [curr14])[0].recurrence, 2);
  });

  test('parseCurrentReviewFindings & loadOpenFindingsWithHistory cover prefix/severity matrix and error paths', () => {
    const md = [
      '### BL-01   ',
      'src/a.ts:1 body only',
      '### IN-02: Minor nit',
      '### WR-03: [WARNING] Explicit warning',
      'src/a.ts:2 warn',
      '### CR-04: [BLOCKER] Explicit blocker',
      'src/a.ts:3 crit',
      '### IN-05: [INFO] Explicit info',
      'src/a.ts:4 info',
      '### BL-06: **Severity:** CRITICAL',
      'src/a.ts:5 crit2',
      '### IN-07: severity: BLOCKER',
      'src/a.ts:6 drifted',
    ].join('\n');

    const res = parseCurrentReviewFindings(md);
    assert.equal(res.length, 7);
    assert.equal(res[0].severity, 'critical');
    assert.equal(res[0].driftDetected, false);
    assert.equal(res[1].severity, 'info');
    assert.equal(res[1].description, 'Minor nit');
    assert.equal(res[2].severity, 'warning');
    assert.equal(res[2].driftDetected, false);
    assert.equal(res[3].severity, 'critical');
    assert.equal(res[3].driftDetected, false);
    assert.equal(res[4].severity, 'info');
    assert.equal(res[4].driftDetected, false);
    assert.equal(res[5].severity, 'critical');
    assert.equal(res[5].driftDetected, false);
    assert.equal(res[6].severity, 'critical');
    assert.equal(res[6].driftDetected, true);

    // loadOpenFindingsWithHistory: missing REVIEW.md, carried open findings, previousFindings recurrence, duplicate ID failure
    const emptyPhase = path.join(tmpDir, '.planning', 'phases', '05-empty');
    fs.mkdirSync(emptyPhase, { recursive: true });
    const emptyHist = loadOpenFindingsWithHistory(emptyPhase);
    assert.equal(emptyHist.ok, true);
    assert.deepEqual(emptyHist.findings, []);

    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-hist');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(
      path.join(phaseDir, '05-REVIEW.md'),
      [
        '### CR-01: Carried bug',
        'src/x.ts:10 broken',
        '### WR-02: Carried warn',
        'src/x.ts:20 warn',
      ].join('\n'),
      'utf8',
    );
    const prev = [makeFinding({ id: 'CR-01', recurrence: 2 })];
    const loaded = loadOpenFindingsWithHistory(phaseDir, { previousFindings: prev, scope: 'all' });
    assert.equal(loaded.ok, true);
    assert.equal(loaded.findings.length, 2);
    assert.equal(loaded.findings.find((f) => f.id === 'CR-01').recurrence, 3);
    assert.equal(loaded.findings.find((f) => f.id === 'WR-02').recurrence, 1);
  });

  test('verifyFindingEvidence covers MAX_VERIFY_FILE_BYTES, line ranges, line 0, and plan file/task boundaries', () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src', 'range.ts'), 'l1\nl2\nl3\n', 'utf8');
    // > 1 MiB file: exists on disk, readRepoFileBounded returns null -> verified without line check
    fs.writeFileSync(path.join(tmpDir, 'src', 'huge.ts'), 'x'.repeat(1024 * 1024 + 5), 'utf8');

    const hugeOk = verifyFindingEvidence(
      makeFinding({ id: 'CR-H1', description: 'src/huge.ts:99999 huge', evidenceFile: 'src/huge.ts', evidenceLine: 99999 }),
      { repoRoot: tmpDir },
    );
    assert.equal(hugeOk.downgraded, false);
    assert.equal(hugeOk.evidenceStatus, 'verified');

    const rangeBad = verifyFindingEvidence(
      makeFinding({ id: 'CR-R1', description: 'src/range.ts:1-4 bad end', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(rangeBad.downgraded, true);
    assert.match(rangeBad.downgradeReason, /cited line out of range: src\/range\.ts:1-4 \(file has 3 lines\)/);

    const rangeOk = verifyFindingEvidence(
      makeFinding({ id: 'CR-R2', description: 'src/range.ts:1-3 ok end', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(rangeOk.downgraded, false);
    assert.equal(rangeOk.evidenceStatus, 'verified');

    const lineZero = verifyFindingEvidence(
      makeFinding({ id: 'CR-Z1', description: 'src/range.ts:0 zero', evidenceFile: 'src/range.ts', evidenceLine: 0 }),
      { repoRoot: tmpDir },
    );
    assert.equal(lineZero.downgraded, true);
    assert.match(lineZero.downgradeReason, /cited line out of range/);

    // Hook fileExists false vs true+null readFileBounded
    const hookMissing = verifyFindingEvidence(
      makeFinding({ id: 'CR-M1', description: 'src/nope.ts:1 missing', evidenceFile: 'src/nope.ts', evidenceLine: 1 }),
      { fileExists: () => false },
    );
    assert.equal(hookMissing.downgraded, true);
    assert.equal(hookMissing.downgradeReason, 'cited file does not exist: src/nope.ts');

    const hookNullRead = verifyFindingEvidence(
      makeFinding({ id: 'CR-M2', description: 'src/ok.ts:1 ok', evidenceFile: 'src/ok.ts', evidenceLine: 1 }),
      { fileExists: () => true, readFileBounded: () => null },
    );
    assert.equal(hookNullRead.downgraded, false);
    assert.equal(hookNullRead.evidenceStatus, 'verified');

    // Plan missing on disk + task found at exact boundary
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-plan');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(phaseDir, '05-02-PLAN.md'), 'Task 1', 'utf8');

    const missingPlan = verifyFindingEvidence(
      makeFinding({
        id: 'BL-MP',
        sourceKind: 'plan',
        plan: '05-99',
        requiredProperty: 'verify',
        description: 'Missing plan',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(missingPlan.downgraded, true);
    assert.equal(missingPlan.downgradeReason, 'cited plan does not exist on disk: 05-99');

    const foundTask = verifyFindingEvidence(
      makeFinding({
        id: 'BL-FT',
        sourceKind: 'plan',
        plan: '05-02',
        task: 'Task 1',
        requiredProperty: 'verify',
        description: 'Valid task',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir },
    );
    assert.equal(foundTask.downgraded, false);
    assert.equal(foundTask.evidenceStatus, 'verified');
  });

  test('parsePlanIssuesToFindings & parseCheckOutput cover all negation alternatives, mismatched fences, and prefix rules', () => {
    const planMd = [
      '## issues   ',
      '- [BLOCKER] Bracketed blocker',
      '- [INFO] Bracketed info',
      '- id: IN-10',
      '  severity: CRITICAL',
      '  dimension: custom-dim',
      "  description: 'Single quoted'",
      '- id: WR-11',
      '  severity: WARNING',
      '  description: Clean warning',
      '- severity: BLOCKER',
      '  description: Auto BL id',
      '- severity: WARNING',
      '  description: Auto WR id',
      '- severity: UNKNOWN',
      '  description: Auto unknown id',
      '## Results',
      '- severity: BLOCKER',
      '  description: Ignored after Results',
    ].join('\n');

    const parsed = parsePlanIssuesToFindings(planMd);
    assert.equal(parsed.length, 7);
    assert.equal(parsed[0].severity, 'critical');
    assert.equal(parsed[1].severity, 'info');
    assert.equal(parsed[2].id, 'IN-10');
    assert.equal(parsed[2].dimension, 'custom-dim');
    assert.equal(parsed[2].description, 'Single quoted');
    assert.equal(parsed[2].driftDetected, true);
    assert.deepEqual(parsed[2].driftFields, ['severity']);
    assert.equal(parsed[3].id, 'WR-11');
    assert.equal(parsed[3].driftDetected, false);
    assert.equal(parsed[4].id, 'BL-PLAN-5');
    assert.equal(parsed[5].id, 'WR-PLAN-6');
    assert.equal(parsed[6].id, 'BL-PLAN-7');
    assert.equal(parsed[6].driftDetected, true);

    // Mismatched fence ~~~ inside ``` does NOT close ```, then ``` closes it, and ## Result\nPASSED after it passes
    const fencedThenPass = [
      '```md',
      '~~~',
      '## Result',
      'FAILED',
      '```',
      '    indented ignored',
      '> quoted ignored',
      '## Result',
      'PASSED',
    ].join('\n');
    const fencedRes = parseCheckOutput('plan-check', fencedThenPass);
    assert.equal(fencedRes.ok, true);
    assert.equal(fencedRes.explicitPass, true);

    // All negation / mode-mismatch / edge rejections
    const negations = [
      ['plan-check', '## Result\nNOT PASSED'],
      ['code-review', '## Summary\nNOT YET CLEAN'],
      ['plan-check', '## Result\nNEVER PASSED'],
      ['plan-check', '## Result\nPASSED\nFAILED'],
      ['plan-check', '## Result\nPASSED\nFAILING'],
      ['plan-check', '## Result\nPASSED\nBLOCKERS REMAIN'],
      ['plan-check', '## Result\nPASSED\nISSUES REMAIN'],
      ['plan-check', '## Result\nPASSED\nSTILL BROKEN'],
      ['plan-check', '## Result\nPASSED\nBUT NOW broken'],
      ['plan-check', '## Result\nPASSED\nNO LONGER valid'],
      ['code-review', '## Summary\nCLEAN\nCRITICAL: leak'],
      ['code-review', '## Summary\nPASSED?'],
      ['code-review', '## Summary\nLGTM?'],
      ['plan-check', '`\nstatus: passed\n`'],
      ['plan-check', '## Result'],
      ['code-review', '## Summary\nVERIFICATION PASSED'],
      ['plan-check', '## Result\nLGTM'],
      ['plan-check', '## Result\nCLEAN'],
    ];
    for (const [mode, text] of negations) {
      const r = parseCheckOutput(mode, text);
      assert.equal(r.ok, false, `Expected failure for ${mode}: ${text}`);
      assert.equal(r.reason, 'unparseable_output');
    }
  });
});

describe('dispatch-contract mutation hardening round 3', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('aggregateSeverityCounts empty, mergeFindingMaxSeverity single-field isolation, and reviewPath absence', () => {
    assert.deepEqual(aggregateSeverityCounts([]), {
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      total: 0,
      driftCount: 0,
      preDowngrade: { criticalCount: 0, warningCount: 0, infoCount: 0, total: 0 },
    });

    // Single-field isolation for each of the 6 equality checks in mergeFindingMaxSeverity
    const base = makeFinding({
      id: 'ISO-1',
      severity: 'info',
      preDowngradeSeverity: 'info',
      driftDetected: false,
      driftFields: ['a'],
      downgraded: false,
      evidenceStatus: 'verified',
    });

    // 1) Only preDowngradeSeverity increases
    const mPre = deduplicateCrossFormatFindings(
      [makeFinding({ ...base, preDowngradeSeverity: 'warning' })],
      [base],
    );
    assert.notEqual(mPre[0], base);
    assert.equal(mPre[0].preDowngradeSeverity, 'warning');
    assert.equal(mPre[0].severity, 'info');

    // 2) Only severity increases (info -> warning)
    const mSev = deduplicateCrossFormatFindings(
      [makeFinding({ ...base, severity: 'warning' })],
      [base],
    );
    assert.notEqual(mSev[0], base);
    assert.equal(mSev[0].severity, 'warning');

    // 3) Only driftDetected flips false -> true
    const mDrift = deduplicateCrossFormatFindings(
      [makeFinding({ ...base, driftDetected: true })],
      [base],
    );
    assert.notEqual(mDrift[0], base);
    assert.equal(mDrift[0].driftDetected, true);

    // 4) Only driftFields grows
    const mFields = deduplicateCrossFormatFindings(
      [makeFinding({ ...base, driftFields: ['b'] })],
      [base],
    );
    assert.notEqual(mFields[0], base);
    assert.deepEqual(mFields[0].driftFields, ['a', 'b']);

    // 5) Only downgraded flips false -> true
    const mDown = deduplicateCrossFormatFindings(
      [makeFinding({ ...base, downgraded: true })],
      [base],
    );
    assert.notEqual(mDown[0], base);
    assert.equal(mDown[0].downgraded, true);

    // 6) Only evidenceStatus changes verified -> unchecked
    const mStat = deduplicateCrossFormatFindings(
      [makeFinding({ ...base, evidenceStatus: 'unchecked' })],
      [base],
    );
    assert.notEqual(mStat[0], base);
    assert.equal(mStat[0].evidenceStatus, 'unchecked');

    // mapLaneOutcomeToDispatchStatus: reviewPath key omitted when undefined, detail beats reason, status null ok
    const noRp = mapLaneOutcomeToDispatchStatus({ ok: false, slug: 's', detail: 'det', reason: 'rsn' }, {});
    assert.equal('reviewPath' in noRp, false);
    assert.equal(noRp.detail, 'det');

    const nullStatusOk = mapLaneOutcomeToDispatchStatus({ ok: true, stubbed: false, slug: 's' }, { status: null, reviewText: 'ok' });
    assert.equal(nullStatusOk.kind, 'ok');
    assert.equal('reviewPath' in nullStatusOk, false);
  });

  test('trackFindingRecurrence non-empty id alias fallback and multi-candidate alias loop', () => {
    const prev = [
      makeFinding({ id: 'OLD-1', evidenceFile: 'src/l.ts', evidenceLine: 1, dimension: 'sec', title: 'alpha', description: 'src/l.ts:1 alpha', recurrence: 1 }),
      makeFinding({ id: 'OLD-2', evidenceFile: 'src/l.ts', evidenceLine: 100, dimension: 'sec', title: 'beta', description: 'src/l.ts:100 beta', recurrence: 4 }),
    ];
    // Both bucket 0 and bucket 6; test two findings in SAME bucket where first is consumed and second matches
    const prevSameBucket = [
      makeFinding({ id: 'P-1', evidenceFile: 'src/l.ts', evidenceLine: 1, dimension: 'sec', title: 'first', description: 'src/l.ts:1', recurrence: 1 }),
      makeFinding({ id: 'P-2', evidenceFile: 'src/l.ts', evidenceLine: 2, dimension: 'sec', title: 'second', description: 'src/l.ts:2', recurrence: 5 }),
    ];
    const curr = [
      makeFinding({ id: 'P-1', evidenceFile: 'src/l.ts', evidenceLine: 1, dimension: 'sec', description: 'src/l.ts:1' }),
      makeFinding({ id: 'NEW-ID', evidenceFile: 'src/l.ts', evidenceLine: 3, dimension: 'sec', description: 'src/l.ts:3' }),
    ];
    const out = trackFindingRecurrence(prevSameBucket, curr);
    assert.equal(out[0].recurrence, 2);
    assert.equal(out[1].recurrence, 6);
    assert.equal(prev.length, 2);
  });

  test('parseCurrentReviewFindings, readCurrentReviewFindingsFromDir, and verifyFindingEvidence edge cases', () => {
    const md = [
      '### CR-01:   ',
      'src/a.ts:1 body',
      '### CR-02',
      '### WR-03: severity: HIGH',
      'src/a.ts:2 high',
      '### IN-04: [FATAL]',
      'src/a.ts:3 fatal',
      '### CR-05: [BLOCKER]',
      'src/a.ts:4 blocker',
      '### BL-06: **Severity:** CRITICAL',
      'src/a.ts:5 crit',
    ].join('\n');
    const parsed = parseCurrentReviewFindings(md);
    assert.equal(parsed.length, 6);
    assert.equal(parsed[0].title, undefined);
    assert.equal(parsed[0].description, 'src/a.ts:1 body');
    assert.equal(parsed[1].description, '');
    assert.equal(parsed[2].driftDetected, true);
    assert.equal(parsed[2].severity, 'critical');
    assert.equal(parsed[3].driftDetected, true);
    assert.equal(parsed[3].severity, 'critical');
    assert.equal(parsed[4].driftDetected, false);
    assert.equal(parsed[5].driftDetected, false);

    // Phase dir with non-review file only -> []
    const nonRevPhase = path.join(tmpDir, '.planning', 'phases', '05-nonrev');
    fs.mkdirSync(nonRevPhase, { recursive: true });
    fs.writeFileSync(path.join(nonRevPhase, '05-01-PLAN.md'), '# Plan\n', 'utf8');
    const nonRevRes = loadOpenFindingsWithHistory(nonRevPhase);
    assert.equal(nonRevRes.ok, true);
    assert.deepEqual(nonRevRes.findings, []);

    // verifyFindingEvidence: directory instead of file, multi-citation second fails, evidenceFile without evidenceLine, unreadable plan
    fs.mkdirSync(path.join(tmpDir, 'src', 'adir'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src', 'good.ts'), 'a\nb\n', 'utf8');

    const dirCite = verifyFindingEvidence(
      makeFinding({ id: 'CR-D1', description: 'src/adir:1 dir', evidenceFile: 'src/adir', evidenceLine: 1 }),
      { repoRoot: tmpDir },
    );
    assert.equal(dirCite.downgraded, true);
    assert.equal(dirCite.downgradeReason, 'cited file does not exist: src/adir');

    const multiCite = verifyFindingEvidence(
      makeFinding({ id: 'CR-M9', description: 'src/good.ts:1 ok and src/missing.ts:1 bad', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(multiCite.downgraded, true);
    assert.equal(multiCite.downgradeReason, 'cited file does not exist: src/missing.ts');

    const fileOnlyNoLine = verifyFindingEvidence(
      makeFinding({ id: 'CR-F1', description: 'src/good.ts:1 in desc', evidenceFile: 'src/good.ts', evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(fileOnlyNoLine.downgraded, false);

    // Task with regex metacharacters + unreadable plan directory
    const pDir = path.join(tmpDir, '.planning', 'phases', '05-p');
    fs.mkdirSync(pDir, { recursive: true });
    fs.writeFileSync(path.join(pDir, '05-01-PLAN.md'), 'Run Task 1.2 (a) now\n', 'utf8');
    const regexTask = verifyFindingEvidence(
      makeFinding({
        id: 'BL-RT',
        sourceKind: 'plan',
        plan: '05-01',
        task: 'Task 1.2 (a)',
        requiredProperty: 'p',
        description: 'd',
        evidenceFile: undefined,
        evidenceLine: undefined,
      }),
      { phaseDir: pDir },
    );
    assert.equal(regexTask.downgraded, false);
  });

  test('parsePlanIssuesToFindings bullet/kv edge cases and stripQuotedAndFencedLines 4-space/unclosed/case-insensitive', () => {
    const planMd = [
      '## Issues',
      'orphan_kv: ignored',
      '- plain bullet without kv or bracket',
      '- id: CR-01',
      '  severity: INFO',
      '  issue: Issue fallback',
      '- id: IN-02',
      '  severity: BLOCKER',
      '  description: IN with BLOCKER drifts',
    ].join('\n');
    const issues = parsePlanIssuesToFindings(planMd);
    assert.equal(issues.length, 2);
    assert.equal(issues[0].id, 'CR-01');
    assert.equal(issues[0].driftDetected, false);
    assert.equal(issues[0].description, 'Issue fallback');
    assert.equal(issues[1].id, 'IN-02');
    assert.equal(issues[1].driftDetected, true);

    // 4-space indented pass rejected, unclosed fence rejected, case-insensitive + one-sided quote accepted
    assert.equal(parseCheckOutput('plan-check', '    ## Result\n    PASSED').ok, false);
    assert.equal(parseCheckOutput('plan-check', '```\n## Result\nPASSED').ok, false);
    assert.equal(parseCheckOutput('plan-check', '## Result\n<!-- c1 -->\n\n<!-- c2 -->\nPASSED').ok, true);
    assert.equal(parseCheckOutput('plan-check', '## Result\n<!-- unclosed\nPASSED').ok, false);
    assert.equal(parseCheckOutput('plan-check', '"\nSTATUS: PASSED').ok, false);
    assert.equal(parseCheckOutput('plan-check', 'STATUS: PASSED\n"').ok, false);
    assert.equal(parseCheckOutput('plan-check', 'STATUS: PASSED').ok, true);
    assert.equal(parseCheckOutput('code-review', '## summary\nlgtm').ok, true);
    assert.equal(parseCheckOutput('plan-check', '## result\npassed').ok, true);
  });
});

describe('dispatch-contract mutation hardening round 4 (advice checklist 1-5)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('checklist 1: hasExplicitPassMarker negation alternatives, positive markers, CRITICAL:/BLOCKER:, and ? questions', () => {
    const negations = [
      'NOT PASSED',
      'NOT YET PASSED',
      'NOT CLEAN',
      'NOT YET CLEAN',
      'NEVER PASSED',
      'FAILED',
      'FAILING',
      'BLOCKER REMAIN',
      'BLOCKERS REMAIN',
      'ISSUE REMAIN',
      'ISSUES REMAIN',
      'STILL BROKEN',
      'BUT NOW',
      'NO LONGER',
      'UNRESOLVED',
      'CRITICAL: secret',
      'BLOCKER: bug',
      'PASSED?',
      'CLEAN?',
      'LGTM?',
    ];
    for (const neg of negations) {
      const r1 = parseCheckOutput('plan-check', `## Result\nPASSED\n${neg}`);
      assert.equal(r1.ok, false, `Expected plan-check rejection for "${neg}"`);
      const r2 = parseCheckOutput('code-review', `## Summary\nCLEAN\n${neg}`);
      assert.equal(r2.ok, false, `Expected code-review rejection for "${neg}"`);
    }

    // Word boundary positive check: RESOLVED (contains 'resolved', not 'unresolved') & CRITICAL without ':'
    const posBoundary = parseCheckOutput('plan-check', '## Result\nPASSED\nAll items RESOLVED\nCRITICAL path ok');
    assert.equal(posBoundary.ok, true);
    assert.equal(posBoundary.explicitPass, true);

    for (const marker of ['VERIFICATION PASSED', 'PASSED', 'NO ISSUES', 'NO ISSUES FOUND', '0 ISSUES']) {
      const r = parseCheckOutput('plan-check', `## Result\n${marker}`);
      assert.equal(r.ok, true, `Expected plan-check pass for ${marker}`);
      assert.equal(r.explicitPass, true);
    }
    for (const marker of ['NO ISSUES', 'NO ISSUES FOUND', '0 ISSUES', 'CLEAN', 'PASSED', 'LGTM']) {
      const r = parseCheckOutput('code-review', `## Summary\n${marker}`);
      assert.equal(r.ok, true, `Expected code-review pass for ${marker}`);
      assert.equal(r.explicitPass, true);
    }
  });

  test('checklist 2: hasExplicitPassMarker heading swaps, non-adjacent pass line, quote sandwiches, and empty heading', () => {
    const rejections = [
      ['plan-check', '## Summary\nPASSED'],
      ['code-review', '## Result\nPASSED'],
      ['plan-check', '## Result\nSome prose\nPASSED'],
      ['code-review', '## Summary\nSome prose\nCLEAN'],
      ['plan-check', '"\nstatus: passed'],
      ['plan-check', 'status: passed\n"'],
      ['plan-check', "'\nstatus: passed"],
      ['plan-check', "status: passed\n'"],
      ['plan-check', '`\nstatus: clean'],
      ['plan-check', 'status: clean\n`'],
      ['plan-check', '## Result'],
      ['code-review', '## Summary'],
    ];
    for (const [mode, text] of rejections) {
      const r = parseCheckOutput(mode, text);
      assert.equal(r.ok, false, `Expected rejection for ${mode}: ${text}`);
    }

    for (const statusLine of ['status: passed', 'STATUS: PASSED.', 'status: clean', 'STATUS: CLEAN.']) {
      const r = parseCheckOutput('code-review', statusLine);
      assert.equal(r.ok, true, `Expected pass for ${statusLine}`);
      assert.equal(r.explicitPass, true);
    }
  });

  test('checklist 3: parsePlanIssuesToFindings field table (level fallback, drift isolation, quotes, bracketed case)', () => {
    const md = [
      '- severity: BLOCKER',
      '  description: Outside Issues ignored',
      '## Issues',
      '- level: WARNING',
      '  description: Level fallback',
      '- severity: ""',
      '  description: Missing severity only',
      '- severity: INFO',
      '  description: ""',
      '- severity: HIGH',
      '  description: Drifted severity only',
      '- id: WR-01',
      '  severity: BLOCKER',
      '  description: WR with BLOCKER',
      '- id: WR-02',
      '  severity: CRITICAL',
      '  description: WR with CRITICAL',
      '- id: IN-01',
      '  severity: BLOCKER',
      '  description: IN with BLOCKER',
      '- id: IN-02',
      '  severity: CRITICAL',
      '  description: IN with CRITICAL',
      '- id: BL-03',
      '  severity: BLOCKER',
      '  dimension: custom-sec',
      '  title: "Quoted Title"',
      "  description: 'Single Quoted Desc'",
      '- [blocker] Lowercase blocker',
      '- [warning] Lowercase warning',
      '- [info] Lowercase info',
      '## Notes',
      '- severity: BLOCKER',
      '  description: After Issues ignored',
    ].join('\n');

    const res = parsePlanIssuesToFindings(md);
    assert.equal(res.length, 12);

    // 0: level fallback
    assert.equal(res[0].severity, 'warning');
    assert.equal(res[0].dimension, 'plan-check');
    assert.equal('title' in res[0], false);
    assert.equal(res[0].driftDetected, false);

    // 1: missingSeverity only
    assert.equal(res[1].severity, 'critical');
    assert.equal(res[1].preDowngradeSeverity, 'critical');
    assert.equal(res[1].driftDetected, true);
    assert.deepEqual(res[1].driftFields, ['severity']);

    // 2: missingDesc only
    assert.equal(res[2].severity, 'critical');
    assert.equal(res[2].preDowngradeSeverity, 'critical');
    assert.equal(res[2].driftDetected, true);
    assert.deepEqual(res[2].driftFields, ['description']);

    // 3: drifted severity only
    assert.equal(res[3].severity, 'critical');
    assert.equal(res[3].preDowngradeSeverity, 'critical');
    assert.equal(res[3].driftDetected, true);
    assert.deepEqual(res[3].driftFields, ['severity']);

    // 4-7: WR/IN + BLOCKER/CRITICAL drift
    for (const idx of [4, 5, 6, 7]) {
      assert.equal(res[idx].driftDetected, true);
      assert.ok(res[idx].driftFields.includes('severity'));
    }

    // 8: custom dimension, quoted title & description
    assert.equal(res[8].dimension, 'custom-sec');
    assert.equal(res[8].title, 'Quoted Title');
    assert.equal(res[8].description, 'Single Quoted Desc');

    // 9-11: [blocker], [warning], [info]
    assert.equal(res[9].severity, 'critical');
    assert.equal(res[10].severity, 'warning');
    assert.equal(res[11].severity, 'info');
  });

  test('checklist 4: codeAliasCompatible & meaningfulTokens every stopword, len 2 vs 3, and plan vs code', () => {
    const stopwords = ['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'missing', 'check'];
    for (const sw of stopwords) {
      const prev = [
        makeFinding({
          id: 'SW-1',
          evidenceFile: 'src/sw.ts',
          evidenceLine: undefined,
          dimension: 'sec',
          title: sw,
          description: 'x',
          recurrence: 1,
        }),
      ];
      const curr = makeFinding({
        id: '',
        evidenceFile: 'src/sw.ts',
        evidenceLine: undefined,
        dimension: 'sec',
        title: sw,
        description: 'x',
      });
      assert.equal(trackFindingRecurrence(prev, [curr])[0].recurrence, 1, `Stopword "${sw}" must not match`);
    }

    // 2-char token 'ab' -> 1; 3-char token 'abc' -> 2; plan sourceKind -> 2
    const p2 = [makeFinding({ id: 'L2', evidenceFile: 'src/l.ts', evidenceLine: undefined, dimension: 'sec', title: 'ab', description: 'x' })];
    const c2 = makeFinding({ id: '', evidenceFile: 'src/l.ts', evidenceLine: undefined, dimension: 'sec', title: 'ab', description: 'x' });
    assert.equal(trackFindingRecurrence(p2, [c2])[0].recurrence, 1);

    const p3 = [makeFinding({ id: 'L3', evidenceFile: 'src/l.ts', evidenceLine: undefined, dimension: 'sec', title: 'abc', description: 'x' })];
    const c3 = makeFinding({ id: '', evidenceFile: 'src/l.ts', evidenceLine: undefined, dimension: 'sec', title: 'abc', description: 'x' });
    assert.equal(trackFindingRecurrence(p3, [c3])[0].recurrence, 2);

    const pPlan = [makeFinding({ id: 'PL1', sourceKind: 'plan', plan: '05-01', requiredProperty: 'rp', dimension: 'plan-check', evidenceLine: 1 })];
    const cPlan = makeFinding({ id: '', sourceKind: 'plan', plan: '05-01', requiredProperty: 'rp', dimension: 'plan-check', evidenceLine: 999 });
    assert.equal(trackFindingRecurrence(pPlan, [cPlan])[0].recurrence, 2);
  });

  test('checklist 5: openFindingToNormalized via loadOpenFindingsWithHistory (CR/BL/WR/IN, drift, title fallback)', () => {
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-open');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(
      path.join(phaseDir, '05-REVIEW.pass-1.md'),
      [
        '---',
        'status: issues_found',
        '---',
        '### CR-01: Critical bug',
        'src/a.ts:10 desc1',
        '',
        '### BL-02: Blocker bug',
        '',
        '### WR-03: Drifted high',
        '**Severity:** HIGH',
        '',
        '### IN-04: Info nit',
        'No citation here',
        '',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(phaseDir, '05-REVIEW.md'),
      ['---', 'status: issues_found', '---', '### IN-04: Info nit', 'No citation here', ''].join('\n'),
      'utf8',
    );

    const loaded = loadOpenFindingsWithHistory(phaseDir);
    assert.equal(loaded.ok, true);
    const byId = new Map(loaded.findings.map((f) => [f.id, f]));
    assert.equal(byId.get('CR-01').severity, 'critical');
    assert.equal(byId.get('CR-01').evidenceFile, 'src/a.ts');
    assert.equal(byId.get('CR-01').evidenceLine, 10);
    assert.equal(byId.get('BL-02').severity, 'critical');
    assert.equal(byId.get('BL-02').driftDetected, false);
    assert.equal(byId.get('WR-03').severity, 'warning');
    assert.equal(byId.get('WR-03').driftDetected, false);
    assert.equal(byId.get('IN-04').severity, 'info');
    assert.equal(byId.get('IN-04').evidenceFile, undefined);
  });
});

describe('dispatch-contract mutation hardening round 5 (micro checklist 1-5)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('micro 1-2: downgradeOneLevel (critical/warning/info) & verifyPlanFindingEvidence 4-combo', () => {
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-micro');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(phaseDir, '05-01-PLAN.md'), '# Plan\n', 'utf8');

    // Micro 1: critical -> warning, warning -> info, info -> info (no downgrade)
    const dCrit = verifyFindingEvidence(
      makeFinding({ id: 'CR-D', severity: 'critical', preDowngradeSeverity: 'critical', description: 'no cite', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(dCrit.severity, 'warning');
    assert.equal(dCrit.preDowngradeSeverity, 'critical');
    assert.equal(dCrit.downgraded, true);
    assert.equal(dCrit.evidenceStatus, 'downgraded');

    const dWarn = verifyFindingEvidence(
      makeFinding({ id: 'WR-D', severity: 'warning', preDowngradeSeverity: 'warning', description: 'no cite', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(dWarn.severity, 'info');
    assert.equal(dWarn.preDowngradeSeverity, 'warning');
    assert.equal(dWarn.downgraded, true);
    assert.equal(dWarn.evidenceStatus, 'downgraded');

    const dInfo = verifyFindingEvidence(
      makeFinding({ id: 'IN-D', severity: 'info', preDowngradeSeverity: 'info', description: 'no cite', evidenceFile: undefined, evidenceLine: undefined }),
      { repoRoot: tmpDir },
    );
    assert.equal(dInfo.severity, 'info');
    assert.equal(dInfo.preDowngradeSeverity, 'info');
    assert.equal(dInfo.downgraded, false);
    assert.equal(dInfo.evidenceStatus, 'verified');

    // Micro 2: verifyPlanFindingEvidence missing plan / missing requiredProperty / whitespace description / all present
    const pMissingPlan = verifyFindingEvidence(
      makeFinding({ id: 'P1', sourceKind: 'plan', plan: undefined, requiredProperty: 'rp', description: 'ok', evidenceFile: undefined, evidenceLine: undefined }),
      { phaseDir },
    );
    assert.equal(pMissingPlan.downgraded, true);
    assert.equal(pMissingPlan.downgradeReason, 'missing plan, required_property, or description');

    const pMissingProp = verifyFindingEvidence(
      makeFinding({ id: 'P2', sourceKind: 'plan', plan: '05-01', requiredProperty: '', description: 'ok', evidenceFile: undefined, evidenceLine: undefined }),
      { phaseDir },
    );
    assert.equal(pMissingProp.downgraded, true);
    assert.equal(pMissingProp.downgradeReason, 'missing plan, required_property, or description');

    const pBlankDesc = verifyFindingEvidence(
      makeFinding({ id: 'P3', sourceKind: 'plan', plan: '05-01', requiredProperty: 'rp', description: '   \t ', evidenceFile: undefined, evidenceLine: undefined }),
      { phaseDir },
    );
    assert.equal(pBlankDesc.downgraded, true);
    assert.equal(pBlankDesc.downgradeReason, 'missing plan, required_property, or description');

    const pOk = verifyFindingEvidence(
      makeFinding({ id: 'P4', sourceKind: 'plan', plan: '05-01', requiredProperty: 'rp', description: 'ok', evidenceFile: undefined, evidenceLine: undefined }),
      { phaseDir },
    );
    assert.equal(pOk.downgraded, false);
    assert.equal(pOk.evidenceStatus, 'verified');
    assert.equal(pOk.downgradeReason, undefined);
  });

  test('micro 3-5: parseCheckOutput exact fields, trackFindingRecurrence consumed/alias guard, and openFindingToNormalized driftFields', () => {
    // Micro 3: exact field-by-field assertions on parseCheckOutput
    assert.deepEqual(parseCheckOutput('plan-check', ''), {
      ok: false,
      reason: 'unparseable_output',
      detail: 'Empty check output',
    });
    assert.deepEqual(parseCheckOutput('plan-check', '   \n'), {
      ok: false,
      reason: 'unparseable_output',
      detail: 'Empty check output',
    });
    assert.deepEqual(parseCheckOutput('plan-check', 'unstructured prose'), {
      ok: false,
      reason: 'unparseable_output',
      detail: 'Plan check output contained neither ## Issues entries nor an explicit PASS marker',
    });
    assert.deepEqual(parseCheckOutput('code-review', 'unstructured prose'), {
      ok: false,
      reason: 'unparseable_output',
      detail: 'Code review output contained neither ### CR/BL/WR/IN-NN findings nor an explicit clean/pass marker',
    });
    assert.deepEqual(parseCheckOutput('plan-check', '## Result\nPASSED'), {
      ok: true,
      findings: [],
      explicitPass: true,
    });
    assert.deepEqual(parseCheckOutput('code-review', '## Summary\nCLEAN'), {
      ok: true,
      findings: [],
      explicitPass: true,
    });

    // Micro 4: exact ID consumed vs unconsumed vs alias fallback vs no match
    const prev = [
      makeFinding({ id: 'A', evidenceFile: 'src/a.ts', evidenceLine: 1, dimension: 'sec', recurrence: 2 }),
      makeFinding({ id: 'X', evidenceFile: 'src/a.ts', evidenceLine: 2, dimension: 'sec', recurrence: 5 }),
    ];
    const curr = [
      makeFinding({ id: 'A', evidenceFile: 'src/a.ts', evidenceLine: 1, dimension: 'sec' }),
      makeFinding({ id: 'A', evidenceFile: 'src/a.ts', evidenceLine: 2, dimension: 'sec' }),
      makeFinding({ id: 'Z', evidenceFile: 'src/z.ts', evidenceLine: 1, dimension: 'sec' }),
    ];
    const tracked = trackFindingRecurrence(prev, curr);
    assert.deepEqual(tracked.map((f) => f.recurrence), [3, 6, 1]);

    // Micro 5: openFindingToNormalized driftFields === [] on valid carried findings
    const phaseDir = path.join(tmpDir, '.planning', 'phases', '05-open-micro');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(
      path.join(phaseDir, '05-REVIEW.pass-1.md'),
      ['---', 'status: issues_found', '---', '### CR-01: Valid', 'src/a.ts:1 bug', ''].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(phaseDir, '05-REVIEW.md'),
      ['---', 'status: issues_found', '---', ''].join('\n'),
      'utf8',
    );
    const loaded = loadOpenFindingsWithHistory(phaseDir);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.findings.length, 1);
    assert.equal(loaded.findings[0].driftDetected, false);
    assert.deepEqual(loaded.findings[0].driftFields, []);
  });

  test('verdict parsing: bare & bold VERDICT PASS/FAIL variants, FAIL precedence, prose non-match, and fail-closed default', () => {
    for (const mode of ['plan-check', 'code-review']) {
      for (const passLine of ['VERDICT: PASS', '**VERDICT: PASS**', 'VERDICT: **PASS**', '**VERDICT:** PASS']) {
        const res = parseCheckOutput(mode, `Summary complete.\n${passLine}\n`);
        assert.equal(res.ok, true, `${mode} should accept ${passLine}`);
        assert.equal(res.explicitPass, true);
        assert.deepEqual(res.findings, []);
      }

      for (const failLine of ['VERDICT: FAIL', '**VERDICT: FAIL**', 'VERDICT: **FAIL**', '**VERDICT:** FAIL']) {
        const res = parseCheckOutput(mode, `Summary complete.\n${failLine}\n`);
        assert.equal(res.ok, false, `${mode} should reject ${failLine} when no findings`);
      }

      const both = parseCheckOutput(mode, 'VERDICT: PASS\n**VERDICT: FAIL**\n');
      assert.equal(both.ok, false, `${mode}: FAIL must take precedence over PASS`);

      const prose = parseCheckOutput(mode, 'The previous report wrote VERDICT: PASS in prose.\n');
      assert.equal(prose.ok, false, `${mode}: inline prose VERDICT: PASS must not pass`);

      const missing = parseCheckOutput(mode, 'Everything looks reasonable overall.');
      assert.equal(missing.ok, false, `${mode}: missing verdict must fail-closed`);
    }
  });

  test('MUT-01: parseCheckOutput findings, stripQuotedAndFencedLines, parsePlanIssuesToFindings, and dedup tie-breakers', () => {
    const {
      parseCheckOutput,
      parsePlanIssuesToFindings,
      deduplicateCrossFormatFindings,
    } = require('../gsd-core/bin/lib/dispatch/contract.cjs');

    // 1) parseCheckOutput with findings (plan-check & code-review)
    const planOut = parseCheckOutput('plan-check', '## Issues\n- id: BL-10\n  severity: BLOCKER\n  description: Missing test\n');
    assert.equal(planOut.ok, true);
    assert.equal(planOut.explicitPass, false);
    assert.equal(planOut.findings.length, 1);
    assert.equal(planOut.findings[0].id, 'BL-10');

    const codeOut = parseCheckOutput('code-review', '### CR-10: Missing guard\nsrc/a.ts:5 unguarded\n');
    assert.equal(codeOut.ok, true);
    assert.equal(codeOut.explicitPass, false);
    assert.equal(codeOut.findings.length, 1);
    assert.equal(codeOut.findings[0].id, 'CR-10');

    // 2) hasExplicitPassMarker & stripQuotedAndFencedLines boundaries
    assert.equal(parseCheckOutput('plan-check', '## Result\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '<!-- note -->\n## Result\nPASSED\n').ok, true);
    assert.equal(parseCheckOutput('plan-check', '""\nstatus: passed\n""').ok, false);
    assert.equal(parseCheckOutput('plan-check', 'status: passed\n""').ok, false);
    assert.equal(parseCheckOutput('plan-check', '""\nstatus: passed').ok, false);
    assert.equal(parseCheckOutput('plan-check', '~~~\n```\n## Result\nPASSED\n~~~\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '```\n~~~\n## Result\nPASSED\n```\n').ok, false);
    assert.equal(parseCheckOutput('code-review', '## Summary\nLGTM?\n').ok, false);
    assert.equal(parseCheckOutput('code-review', '## Summary\nNOT YET CLEAN\n').ok, false);
    assert.equal(parseCheckOutput('code-review', '> ## Summary\n> CLEAN\n').ok, false);
    assert.equal(parseCheckOutput('code-review', '\t## Summary\n\tCLEAN\n').ok, false);

    // 3) parsePlanIssuesToFindings bracketed bullets, quoted values, fence skip, and ## section exit
    const planParsed = parsePlanIssuesToFindings([
      '## Issues',
      '```yaml',
      '- [BLOCKER] First bracketed blocker',
      '- [WARNING] Second bracketed warning',
      '- id: "WR-20"',
      '  severity: "info"',
      '  description: "Quoted fields"',
      '## Summary',
      '- [BLOCKER] Must not be parsed outside Issues',
    ].join('\n'));
    assert.equal(planParsed.length, 3);
    assert.equal(planParsed[0].severity, 'critical');
    assert.equal(planParsed[1].severity, 'warning');
    assert.equal(planParsed[2].id, 'WR-20');
    assert.equal(planParsed[2].severity, 'info');
    assert.equal(planParsed[2].description, 'Quoted fields');

    // 4) mergeFindingMaxSeverity equal-severity tie-breaker & deduplicateCrossFormatFindings alias-only
    const fBase = makeFinding({ id: 'BL-1', severity: 'warning', preDowngradeSeverity: 'warning', description: 'first' });
    const fSame = makeFinding({ id: 'BL-1', severity: 'warning', preDowngradeSeverity: 'warning', description: 'second' });
    const mergedEq = deduplicateCrossFormatFindings([fBase], [fSame]);
    assert.equal(mergedEq.length, 1);
    assert.equal(mergedEq[0].severity, 'warning');
    assert.equal(mergedEq[0].preDowngradeSeverity, 'warning');
    assert.equal(mergedEq[0].description, 'second');

    const noIdA = makeFinding({ id: '', aliasKey: 'file:1', severity: 'warning' });
    const noIdB = makeFinding({ id: '', aliasKey: 'file:1', severity: 'critical' });
    const deduped = deduplicateCrossFormatFindings([noIdA], [noIdB]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].severity, 'critical');
  });

  test('MUT-01 round 2: codeAliasCompatible, CURRENT_HEADING_RE, verifyCodeFindingEvidence, and pass/fail regex anchors', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const {
      trackFindingRecurrence,
      parseCurrentReviewFindings,
      parseCheckOutput,
      verifyFindingEvidence,
    } = require('../gsd-core/bin/lib/dispatch/contract.cjs');

    // 1) codeAliasCompatible: sourceKind !== 'code' and evidenceLine undefined vs number
    const planF = makeFinding({ id: 'P1', sourceKind: 'plan', evidenceFile: 'a.ts', evidenceLine: 10, description: 'shared token overlap here' });
    const codeF = makeFinding({ id: 'C1', sourceKind: 'code', evidenceFile: 'a.ts', evidenceLine: 10, description: 'shared token overlap here' });
    const recMixed = trackFindingRecurrence([codeF], [planF]);
    assert.equal(recMixed[0].recurrence, 1);

    const codeNoLine = makeFinding({ id: 'C2', sourceKind: 'code', evidenceFile: 'a.ts', evidenceLine: undefined, description: 'shared token overlap here' });
    const recNoLine = trackFindingRecurrence([codeNoLine], [codeF]);
    assert.equal(recNoLine[0].recurrence, 1);

    // 2) CURRENT_HEADING_RE anchors and multi-whitespace
    assert.equal(parseCurrentReviewFindings('prefix ### CR-01: Not start\nsrc/a.ts:1 bug\n').length, 0);
    assert.equal(parseCurrentReviewFindings('### CR-01 extra without colon\nsrc/a.ts:1 bug\n').length, 0);
    const multiWs = parseCurrentReviewFindings('###  \tCR-01\t : \tSpaced title  \nsrc/a.ts:1 bug\n');
    assert.equal(multiWs.length, 1);
    assert.equal(multiWs[0].id, 'CR-01');
    assert.equal(multiWs[0].title, 'Spaced title');

    // 3) verifyCodeFindingEvidence missing file vs missing line
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-mut2-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'a.ts'), 'line 1\nline 2\n', 'utf8');
      const noLineRes = verifyFindingEvidence(makeFinding({ sourceKind: 'code', evidenceFile: 'a.ts', evidenceLine: undefined, severity: 'critical', preDowngradeSeverity: 'critical' }), { repoRoot: tmpDir });
      assert.equal(noLineRes.downgraded, true);
      assert.equal(noLineRes.severity, 'warning');
      const noFileRes = verifyFindingEvidence(makeFinding({ sourceKind: 'code', evidenceFile: undefined, evidenceLine: 1, severity: 'critical', preDowngradeSeverity: 'critical' }), { repoRoot: tmpDir });
      assert.equal(noFileRes.downgraded, true);
      assert.equal(noFileRes.severity, 'warning');
    } finally {
      cleanup(tmpDir);
    }

    // 4) headingRe anchors & zero-space
    assert.equal(parseCheckOutput('plan-check', 'Prefix ## Result\nPASSED\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '## Result extra\nPASSED\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '##Result\nPASSED\n').ok, true);
    assert.equal(parseCheckOutput('code-review', 'Prefix ## Summary\nCLEAN\n').ok, false);
    assert.equal(parseCheckOutput('code-review', '## Summary extra\nCLEAN\n').ok, false);
    assert.equal(parseCheckOutput('code-review', '##Summary\nCLEAN\n').ok, true);

    // 5) verdictFailRe anchors, spacing, and single-star variants
    assert.equal(parseCheckOutput('plan-check', 'In prose VERDICT: FAIL is mentioned.\nVERDICT: PASS\n').ok, true);
    assert.equal(parseCheckOutput('plan-check', 'VERDICT: FAIL trailing words\nVERDICT: PASS\n').ok, true);
    assert.equal(parseCheckOutput('plan-check', 'VERDICT:FAIL\nVERDICT: PASS\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', 'VERDICT:  FAIL\nVERDICT: PASS\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '*VERDICT:* *FAIL*\nVERDICT: PASS\n').ok, false);
    assert.equal(parseCheckOutput('plan-check', '**VERDICT:** **FAIL**\nVERDICT: PASS\n').ok, false);

    // 6) Multi-space negation phrases
    for (const neg of ['NOT  PASSED', 'NOT  YET  PASSED', 'NOT  CLEAN', 'NOT  YET  CLEAN', 'NEVER  PASSED', 'BLOCKERS  REMAIN', 'ISSUES  REMAIN', 'STILL  BROKEN']) {
      assert.equal(parseCheckOutput('code-review', `## Summary\nCLEAN\n${neg}\n`).ok, false, neg);
    }
  });
});
