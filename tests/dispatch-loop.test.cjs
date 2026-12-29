'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempProject, cleanup } = require('./helpers.cjs');

const {
  createInitialLoopState,
  loadDispatchStateStrict,
  saveDispatchState,
  startLoop,
  recordCheckOutcome,
  evaluateRound,
  recordRevisionOutcome,
  resolveConflict,
  resolveEscalation,
  recordAuditViolation,
  retryFailedStep,
  sanitizeConflictField,
  upsertConflictSlot,
  countOpenConflictsInSlot,
} = require('../gsd-core/bin/lib/dispatch/loop.cjs');

function makeFinding(overrides = {}) {
  return {
    id: 'CR-01',
    sourceKind: 'code',
    severity: 'critical',
    preDowngradeSeverity: 'critical',
    downgraded: false,
    dimension: 'security',
    description: 'src/auth.ts:10 bug',
    evidenceFile: 'src/auth.ts',
    evidenceLine: 10,
    recurrence: 1,
    driftDetected: false,
    driftFields: [],
    ...overrides,
  };
}

describe('dispatch-loop (LOOP-01..04, LOOP-06)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('LOOP-01: persists DISPATCH-STATE.json and resumes cleanly across restarts', () => {
    const statePath = path.join(tmpDir, '.planning', 'phases', '02-test', 'DISPATCH-STATE.json');
    let st = createInitialLoopState('code-review', { zeroWarning: true, maxRounds: 3 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [makeFinding({ id: 'CR-01' }), makeFinding({ id: 'WR-01', severity: 'warning', preDowngradeSeverity: 'warning', evidenceLine: 40 })]);
    assert.equal(st.state, 'REVISING');
    assert.equal(st.prevIssueCount, 2);

    st = saveDispatchState(statePath, st);
    const loaded = loadDispatchStateStrict(statePath);
    assert.equal(loaded.status, 'ok');
    assert.deepEqual(loaded.state, st);

    // Rejects tampered/corrupt DISPATCH-STATE.json (W6)
    const fs = require('node:fs');
    fs.writeFileSync(statePath, JSON.stringify({ ...st, state: 'BOGUS_STATE' }));
    assert.equal(loadDispatchStateStrict(statePath).status, 'corrupt');
    fs.writeFileSync(statePath, JSON.stringify({ ...st, maxRounds: 0 }));
    assert.equal(loadDispatchStateStrict(statePath).status, 'corrupt');
    fs.writeFileSync(statePath, JSON.stringify({ ...st, retryCount: -1 }));
    assert.equal(loadDispatchStateStrict(statePath).status, 'corrupt');
  });

  test('LOOP-03: zeroWarning enforces preDowngrade counts, stall detection, and cap escalation', () => {
    // Decreasing -> CONVERGED
    let st = createInitialLoopState('code-review', { zeroWarning: true, maxRounds: 3 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [
      makeFinding({ id: 'WR-01', severity: 'info', preDowngradeSeverity: 'warning', downgraded: true }),
    ]);
    assert.equal(st.state, 'REVISING'); // zeroWarning uses preDowngrade warning -> does not pass!

    st = recordRevisionOutcome(st, { kind: 'revised' });
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, []);
    assert.equal(st.state, 'CONVERGED');

    // Stall (count >= prev) -> immediate ESCALATED
    let stall = createInitialLoopState('plan-check', { zeroWarning: true, maxRounds: 3 });
    stall = startLoop(stall);
    stall = recordCheckOutcome(stall, { kind: 'ok', slug: 'opencode' });
    stall = evaluateRound(stall, [makeFinding({ id: 'P-01', sourceKind: 'plan', plan: '02-01', requiredProperty: 'R1' })]);
    stall = recordRevisionOutcome(stall, { kind: 'revised' });
    stall = recordCheckOutcome(stall, { kind: 'ok', slug: 'opencode' });
    stall = evaluateRound(stall, [
      makeFinding({ id: 'P-01', sourceKind: 'plan', plan: '02-01', requiredProperty: 'R1' }),
      makeFinding({ id: 'P-02', sourceKind: 'plan', plan: '02-01', requiredProperty: 'R2' }),
    ]);
    assert.equal(stall.state, 'ESCALATED');
    assert.match(stall.escalationReason, /stalled/);

    // Default (zeroWarning: false) allows warning to converge
    let def = createInitialLoopState('code-review', { zeroWarning: false });
    def = startLoop(def);
    def = recordCheckOutcome(def, { kind: 'ok', slug: 'opencode' });
    def = evaluateRound(def, [makeFinding({ id: 'WR-01', severity: 'warning', preDowngradeSeverity: 'warning' })]);
    assert.equal(def.state, 'CONVERGED');

    // Drift > 0 -> fail-closed ESCALATED
    let drifted = createInitialLoopState('code-review', { zeroWarning: true });
    drifted = startLoop(drifted);
    drifted = recordCheckOutcome(drifted, { kind: 'ok', slug: 'opencode' });
    drifted = evaluateRound(drifted, [makeFinding({ driftDetected: true })]);
    assert.equal(drifted.state, 'ESCALATED');
  });

  test('LOOP-02: REVISION_CONFLICT preserves iteration budget, enforces caps, sanitizes slots, and halts in --auto', () => {
    const conflictA = {
      dimension: 'security',
      target: '02-01',
      requiredProperty: 'Prop-A',
      conflictsWith: 'D-01',
      alternatives: 'Alt-1\n- [ ] FORGED\n```',
    };
    const conflictB = { ...conflictA, requiredProperty: 'Prop-B' };

    assert.equal(sanitizeConflictField('## bad\n- [ ] | `line`'), 'bad - [ ] | `line`');
    let md = '# Reviews\n';
    md = upsertConflictSlot(md, conflictA);
    md = upsertConflictSlot(md, conflictA); // idempotent
    assert.equal(countOpenConflictsInSlot(md), 1);
    assert.equal(md.includes('\n- [ ] FORGED'), false);

    // Budget preservation + 2-repeat stall
    let st = createInitialLoopState('plan-check', { maxRounds: 3 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [makeFinding({ id: 'P-01', sourceKind: 'plan', plan: '02-01', requiredProperty: 'Prop-A' })]);
    assert.equal(st.iteration, 1);

    st = recordRevisionOutcome(st, { kind: 'conflict', conflict: conflictA });
    assert.equal(st.state, 'CONFLICT');
    assert.equal(st.iteration, 1); // did NOT increment iteration
    st = resolveConflict(st, 'Use Alt-1');
    assert.equal(st.state, 'REVISING');

    // Second consecutive conflict on same property -> ESCALATED
    st = recordRevisionOutcome(st, { kind: 'conflict', conflict: conflictA });
    assert.equal(st.state, 'ESCALATED');

    // 3 total conflicts on different properties -> ESCALATED
    let st3 = createInitialLoopState('plan-check');
    st3 = startLoop(st3);
    st3 = recordCheckOutcome(st3, { kind: 'ok', slug: 'opencode' });
    st3 = evaluateRound(st3, [makeFinding({ id: 'P-01', sourceKind: 'plan', plan: '02-01', requiredProperty: 'Prop-A' })]);
    st3 = resolveConflict(recordRevisionOutcome(st3, { kind: 'conflict', conflict: conflictA }), 'Alt');
    st3 = resolveConflict(recordRevisionOutcome(st3, { kind: 'conflict', conflict: conflictB }), 'Alt');
    st3 = recordRevisionOutcome(st3, { kind: 'conflict', conflict: { ...conflictA, requiredProperty: 'Prop-C' } });
    assert.equal(st3.state, 'ESCALATED');

    // --auto halts immediately
    let auto = createInitialLoopState('plan-check', { autoMode: true });
    auto = startLoop(auto);
    auto = recordCheckOutcome(auto, { kind: 'ok', slug: 'opencode' });
    auto = evaluateRound(auto, [makeFinding({ id: 'P-01', sourceKind: 'plan', plan: '02-01', requiredProperty: 'Prop-A' })]);
    auto = recordRevisionOutcome(auto, { kind: 'conflict', conflict: conflictA });
    assert.equal(auto.state, 'ESCALATED');
  });

  test('LOOP-01 & LOOP-04: closed-scope Round 2+ filtering, ESCALATED_PROCEEDED, and FAILED retry cap', () => {
    let st = createInitialLoopState('code-review', { zeroWarning: true, maxTotalRetries: 2 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [
      makeFinding({ id: 'CR-01', evidenceFile: 'src/auth.ts', evidenceLine: 10 }),
      makeFinding({ id: 'CR-02', evidenceFile: 'src/db.ts', evidenceLine: 20 }),
    ]);
    st = recordRevisionOutcome(st, { kind: 'revised' });

    // Simulate 2 retries on FAILED then 3rd fails -> ESCALATED
    st = recordCheckOutcome(st, { kind: 'dispatch_failed', slug: 'opencode', reason: 'timeout', detail: 'timed out' });
    assert.equal(st.state, 'FAILED');
    st = retryFailedStep(st, 'CHECKING');
    assert.equal(st.retryCount, 1);

    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    // Round 2 returns 1 regression in fixer diff (src/auth.ts) + 1 out-of-scope untouched file warning (src/ui.ts)
    st = evaluateRound(
      st,
      [
        makeFinding({ id: 'CR-99', evidenceFile: 'src/auth.ts', evidenceLine: 12 }),
        makeFinding({ id: 'WR-99', severity: 'warning', preDowngradeSeverity: 'warning', evidenceFile: 'src/ui.ts', evidenceLine: 5 }),
      ],
      { fixerDiffFiles: ['src/auth.ts'] },
    );
    assert.equal(st.openFindingIds.length, 1);
    assert.equal(st.openFindingIds[0], 'CR-99');
    assert.equal(st.backlogFindings.length, 1);
    assert.equal(st.backlogFindings[0].id, 'WR-99');

    // Cap reached -> ESCALATED -> Proceed anyway -> ESCALATED_PROCEEDED
    st = recordRevisionOutcome(st, { kind: 'revised' });
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [makeFinding({ id: 'CR-100', evidenceFile: 'src/auth.ts', evidenceLine: 15 })], {
      fixerDiffFiles: ['src/auth.ts'],
    });
    // Note: count=1 >= prev=1 -> stall -> ESCALATED
    assert.equal(st.state, 'ESCALATED');
    const proceeded = resolveEscalation(st, 'proceed', 'User accepted risk');
    assert.equal(proceeded.state, 'ESCALATED_PROCEEDED');

    // Adjust approach -> IDLE clears conflictCount, backlogFindings, round1Findings, recurrenceMap (W2)
    const adjusted = resolveEscalation(st, 'adjust', 'Change approach');
    assert.equal(adjusted.state, 'IDLE');
    assert.equal(adjusted.iteration, 0);
    assert.equal(adjusted.conflictCount, 0);
    assert.equal(adjusted.backlogFindings.length, 0);
    assert.equal(adjusted.round1Findings.length, 0);
    assert.deepEqual(adjusted.recurrenceMap, {});

    // Non-stall iteration cap (3 -> 2 -> 1 across 3 rounds -> ESCALATED on round 3, W1)
    let cap = createInitialLoopState('code-review', { zeroWarning: true, maxRounds: 3 });
    cap = startLoop(cap);
    cap = recordCheckOutcome(cap, { kind: 'ok', slug: 'opencode' });
    cap = evaluateRound(cap, [
      makeFinding({ id: 'CR-1', evidenceLine: 10 }),
      makeFinding({ id: 'CR-2', evidenceLine: 40 }),
      makeFinding({ id: 'CR-3', evidenceLine: 80 }),
    ]);
    cap = recordRevisionOutcome(cap, { kind: 'revised' });
    cap = recordCheckOutcome(cap, { kind: 'ok', slug: 'opencode' });
    cap = evaluateRound(cap, [
      makeFinding({ id: 'CR-1', evidenceLine: 10 }),
      makeFinding({ id: 'CR-2', evidenceLine: 40 }),
    ]);
    cap = recordRevisionOutcome(cap, { kind: 'revised' });
    cap = recordCheckOutcome(cap, { kind: 'ok', slug: 'opencode' });
    cap = evaluateRound(cap, [makeFinding({ id: 'CR-1', evidenceLine: 10 })]);
    assert.equal(cap.state, 'ESCALATED');
    assert.match(cap.escalationReason, /Iteration cap reached/);

    // B1: Round 2+ verify-runner finding is ALWAYS in-scope + out-of-scope drift still fails closed
    let b1 = createInitialLoopState('code-review', { zeroWarning: true });
    b1 = startLoop(b1);
    b1 = recordCheckOutcome(b1, { kind: 'ok', slug: 'opencode' });
    b1 = evaluateRound(b1, [makeFinding({ id: 'CR-1', evidenceFile: 'src/auth.ts', evidenceLine: 10 })]);
    b1 = recordRevisionOutcome(b1, { kind: 'revised' });
    b1 = recordCheckOutcome(b1, { kind: 'ok', slug: 'opencode' });
    b1 = evaluateRound(
      b1,
      [
        makeFinding({
          id: 'VR-1234',
          dimension: 'verify-runner',
          evidenceFile: undefined,
          evidenceLine: undefined,
          description: 'Command "npm test" failed',
        }),
      ],
      { fixerDiffFiles: ['src/auth.ts'] },
    );
    // verify-runner finding must NOT be dropped to backlog; count=1 >= prev=1 -> stall ESCALATED (never CONVERGED!)
    assert.equal(b1.state, 'ESCALATED');
    assert.equal(b1.openFindingIds.includes('VR-1234'), true);

    let b1Drift = createInitialLoopState('code-review', { zeroWarning: true });
    b1Drift = startLoop(b1Drift);
    b1Drift = recordCheckOutcome(b1Drift, { kind: 'ok', slug: 'opencode' });
    b1Drift = evaluateRound(b1Drift, [makeFinding({ id: 'CR-1', evidenceFile: 'src/auth.ts' })]);
    b1Drift = recordRevisionOutcome(b1Drift, { kind: 'revised' });
    b1Drift = recordCheckOutcome(b1Drift, { kind: 'ok', slug: 'opencode' });
    b1Drift = evaluateRound(
      b1Drift,
      [makeFinding({ id: 'DR-1', evidenceFile: 'src/untouched.ts', driftDetected: true })],
      { fixerDiffFiles: ['src/auth.ts'] },
    );
    assert.equal(b1Drift.state, 'ESCALATED');
    assert.match(b1Drift.escalationReason, /Schema drift detected/);

    // B3: audit violation -> ESCALATED
    const audited = recordAuditViolation(cap, ['Unauthorized files modified outside allowedPaths: package.json']);
    assert.equal(audited.state, 'ESCALATED');
    assert.match(audited.escalationReason, /Write-role audit violation/);

    // Retry exhaustion -> ESCALATED + step-skipping guard (W2)
    let rf = createInitialLoopState('code-review', { maxTotalRetries: 1 });
    rf = startLoop(rf);
    rf = recordCheckOutcome(rf, { kind: 'dispatch_failed', slug: 'opencode', reason: 'timeout', detail: 't1' });
    assert.throws(() => retryFailedStep(rf, 'REVISING'), /failed step was CHECKING/);
    rf = retryFailedStep(rf);
    assert.equal(rf.state, 'CHECKING');
    rf = recordCheckOutcome(rf, { kind: 'dispatch_failed', slug: 'opencode', reason: 'timeout', detail: 't2' });
    rf = retryFailedStep(rf);
    assert.equal(rf.state, 'ESCALATED');

    // Duplicate IDs in same batch are deduplicated before counting (W3)
    let dup = createInitialLoopState('code-review', { zeroWarning: true });
    dup = startLoop(dup);
    dup = recordCheckOutcome(dup, { kind: 'ok', slug: 'opencode' });
    dup = evaluateRound(dup, [makeFinding({ id: 'CR-1' }), makeFinding({ id: 'CR-1' })]);
    assert.equal(dup.openFindingIds.length, 1);
    assert.equal(dup.prevIssueCount, 1);

    // Plan-check closed-scope exact stem + preDowngrade regression retention (WR-01, WR-02)
    let pl = createInitialLoopState('plan-check', { zeroWarning: true });
    pl = startLoop(pl);
    pl = recordCheckOutcome(pl, { kind: 'ok', slug: 'opencode' });
    pl = evaluateRound(pl, [
      makeFinding({ id: 'P-01', sourceKind: 'plan', plan: '02-10', requiredProperty: 'Prop-10', evidenceFile: undefined }),
    ]);
    pl = recordRevisionOutcome(pl, { kind: 'revised' });
    pl = recordCheckOutcome(pl, { kind: 'ok', slug: 'opencode' });
    pl = evaluateRound(
      pl,
      [
        makeFinding({
          id: 'P-99',
          sourceKind: 'plan',
          plan: '02-1',
          severity: 'warning',
          preDowngradeSeverity: 'critical',
          downgraded: true,
          requiredProperty: 'Other',
          evidenceFile: undefined,
        }),
      ],
      { planDiffFiles: ['.planning/phases/02/02-10-PLAN.md'] },
    );
    // 02-1 must NOT match 02-10-PLAN.md -> routed to backlog -> 0 in-scope -> CONVERGED
    assert.equal(pl.backlogFindings.length, 1);
    assert.equal(pl.state, 'CONVERGED');

    // Invalid failedStep in persisted state must be rejected on load
    const nodeFs = require('node:fs');
    const statePath = path.join(tmpDir, 'bad-failedstep-state.json');
    nodeFs.writeFileSync(statePath, JSON.stringify({ ...pl, failedStep: 'BOGUS' }));
    assert.equal(loadDispatchStateStrict(statePath).status, 'corrupt');
  });

  test('Phase 3 B4/W3/W6/W7: strict state validation, corrupt save refusal, retryCount reset, CAS seq, and out-of-scope backlog routing', () => {
    const nodeFs = require('node:fs');

    const missing = loadDispatchStateStrict(path.join(tmpDir, 'does-not-exist.json'));
    assert.equal(missing.status, 'missing');

    const badPath = path.join(tmpDir, 'corrupt.json');
    nodeFs.writeFileSync(badPath, '{not json');
    assert.equal(loadDispatchStateStrict(badPath).status, 'corrupt');

    // W3: saveDispatchState refuses to overwrite corrupt state
    let initSt = createInitialLoopState('code-review', { zeroWarning: true });
    assert.throws(() => saveDispatchState(badPath, initSt), /Refusing to overwrite corrupt state/);

    // retryCount resets to 0 on round advance
    let st = createInitialLoopState('code-review', { zeroWarning: true, maxTotalRetries: 2 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [makeFinding({ id: 'CR-01', evidenceFile: 'src/a.ts', evidenceLine: 1 })]);
    st = recordRevisionOutcome(st, { kind: 'failed', status: { kind: 'dispatch_failed', slug: 'opencode', reason: 'timeout', detail: 't' } });
    st = retryFailedStep(st, 'REVISING');
    assert.equal(st.retryCount, 1);
    st = recordRevisionOutcome(st, { kind: 'revised' });
    assert.equal(st.retryCount, 0);

    // Out-of-scope critical & warning findings under zeroWarning=true go to backlogFindings and allow CONVERGED (Arbitration B7/W6)
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(
      st,
      [
        makeFinding({ id: 'CR-88', severity: 'critical', preDowngradeSeverity: 'critical', evidenceFile: 'src/untouched-crit.ts', evidenceLine: 1 }),
        makeFinding({ id: 'WR-88', severity: 'warning', preDowngradeSeverity: 'warning', evidenceFile: 'src/untouched.ts', evidenceLine: 1 }),
      ],
      { fixerDiffFiles: ['src/a.ts'] },
    );
    assert.equal(st.state, 'CONVERGED');
    assert.equal(st.activeFindings.length, 0);
    assert.equal(st.backlogFindings.length, 2);
    assert.equal(st.backlogFindings.some((b) => b.severity === 'critical'), true);

    // CAS stateSeq rejects stale write
    const seqPath = path.join(tmpDir, 'seq.json');
    saveDispatchState(seqPath, st);
    const saved = loadDispatchStateStrict(seqPath).state;
    saveDispatchState(seqPath, saved);
    assert.throws(() => saveDispatchState(seqPath, { ...saved, stateSeq: 1 }), /Concurrent state modification/);

    // DEBT-02: loadDispatchStateStrict rejects malformed finding/conflict/arbitration/reason/maxRounds/forcedRuns
    const fs = require('node:fs');
    const corruptCases = [
      { ...saved, maxRounds: 99 },
      { ...saved, escalationReason: 123 },
      { ...saved, failureReason: { msg: 'bad' } },
      { ...saved, pendingConflict: { dimension: 'd', target: 't', requiredProperty: 'r' } },
      { ...saved, arbitrationHistory: [{ timestamp: '', action: 'bad', reason: 'r' }] },
      { ...saved, activeFindings: [{ ...makeFinding({ id: '' }) }] },
      { ...saved, activeFindings: [{ ...makeFinding({ description: '' }) }] },
      { ...saved, activeFindings: [{ ...makeFinding({ preDowngradeSeverity: 'bogus' }) }] },
      { ...saved, activeFindings: [{ ...makeFinding({ recurrence: 0 }) }] },
      { ...saved, activeFindings: [{ ...makeFinding({ driftDetected: 'yes' }) }] },
      { ...saved, roundBaselineDirtyFiles: [123] },
      { ...saved, verifyDirtyFiles: [123] },
      { ...saved, forcedRuns: [{ timestamp: '2026-12-29T00:00:00Z', mode: 'plan-check', reason: '' }] },
      { ...saved, opencodeSessions: [{ round: 1, role: 'check', sessionId: '', timestamp: '2026-12-29T00:00:00Z' }] },
      { ...saved, version: 2 },
      { ...saved, mode: 'other' },
      { ...saved, state: 'UNKNOWN' },
      { ...saved, zeroWarning: 'true' },
      { ...saved, autoMode: 'false' },
      { ...saved, iteration: -1 },
      { ...saved, maxRounds: 0 },
      { ...saved, retryCount: -1 },
      { ...saved, maxTotalRetries: -1 },
      { ...saved, conflictCount: -1 },
      { ...saved, failedStep: 'OTHER' },
      { ...saved, prevIssueCount: -1 },
      { ...saved, recurrenceMap: { A: 0 } },
      { ...saved, openFindingIds: [42] },
      { ...saved, stateSeq: 0 },
      { ...saved, verifySkipped: true, verify_skipped: false },
      { ...saved, configSnapshot: { verifyCommands: 'bad', allowEmptyVerify: true, maxFixerFiles: 1 } },
    ];
    for (let idx = 0; idx < corruptCases.length; idx += 1) {
      const badPath = path.join(tmpDir, `corrupt-${idx}.json`);
      fs.writeFileSync(badPath, JSON.stringify(corruptCases[idx]));
      assert.equal(loadDispatchStateStrict(badPath).status, 'corrupt', `corrupt case ${idx} should fail strict load`);
    }

    // GATE-01 mutation hardening: lock steal on dead PID, lock contention on live PID, invalid state transitions, conflict slots
    const {
      recordAuditViolation,
      resolveEscalation,
      resolveConflict,
      upsertConflictSlot,
      countOpenConflictsInSlot,
    } = require('../gsd-core/bin/lib/dispatch/loop.cjs');
    const lockTestPath = path.join(tmpDir, 'lock-test.json');
    const staleLockPath = `${lockTestPath}.lock`;
    fs.writeFileSync(staleLockPath, '99999999:0:dead\n');
    const oldMtime = new Date(Date.now() - 60_000);
    fs.utimesSync(staleLockPath, oldMtime, oldMtime);
    const savedStale = saveDispatchState(lockTestPath, createInitialLoopState('plan-check'));
    assert.equal(savedStale.stateSeq, 1);
    assert.equal(fs.existsSync(staleLockPath), false);

    // Corrupt state refuses saveDispatchState
    const corruptTarget = path.join(tmpDir, 'corrupt-target.json');
    fs.writeFileSync(corruptTarget, '{bad json');
    assert.throws(() => saveDispatchState(corruptTarget, createInitialLoopState('plan-check')), /Refusing to overwrite corrupt state/);

    // Invalid state transition guards & resolveConflict/resolveEscalation/recordAuditViolation
    const initSt2 = createInitialLoopState('code-review');
    assert.throws(() => evaluateRound(initSt2, []), /Cannot evaluateRound/);
    assert.throws(() => recordCheckOutcome(initSt2, { kind: 'ok', slug: 'opencode' }), /Cannot recordCheckOutcome/);
    assert.throws(() => recordRevisionOutcome(initSt2, { kind: 'revised' }), /Cannot recordRevisionOutcome/);
    assert.throws(() => retryFailedStep(initSt2, 'CHECKING'), /Cannot retryFailedStep/);
    const auditEsc = recordAuditViolation(startLoop(initSt2), ['touched STATE.md']);
    assert.equal(auditEsc.state, 'ESCALATED');
    assert.match(auditEsc.escalationReason, /touched STATE\.md/);
    const procEsc = resolveEscalation(auditEsc, 'proceed', 'User override');
    assert.equal(procEsc.state, 'ESCALATED_PROCEEDED');
    assert.equal(procEsc.arbitrationHistory.at(-1).action, 'proceed');
    const adjEsc = resolveEscalation(auditEsc, 'adjust', 'Fix more');
    assert.equal(adjEsc.state, 'IDLE');
    assert.equal(adjEsc.iteration, 0);
    assert.equal(adjEsc.maxRounds, auditEsc.maxRounds);

    const conflictObj = {
      dimension: 'scope',
      target: '05-01',
      requiredProperty: 'Prop Z',
      conflictsWith: 'D-99',
      alternatives: 'Keep D-99',
    };
    const slotMd = upsertConflictSlot('# Reviews\n', conflictObj);
    assert.equal(countOpenConflictsInSlot(slotMd), 1);
    const slotMd2 = upsertConflictSlot(slotMd, conflictObj);
    assert.equal(countOpenConflictsInSlot(slotMd2), 1);
    const confSt = { ...startLoop(initSt2), state: 'CONFLICT', pendingConflict: conflictObj };
    const resolvedConf = resolveConflict(confSt, 'Keep D-99');
    assert.equal(resolvedConf.state, 'REVISING');
    assert.equal(resolvedConf.pendingConflict, null);

    const validExtraPath = path.join(tmpDir, 'valid-extra.json');
    fs.writeFileSync(
      validExtraPath,
      JSON.stringify({
        ...saved,
        roundBaselineDirtyFiles: ['src/dirty.ts'],
        forcedRuns: [{ timestamp: '2026-12-29T00:00:00Z', mode: 'code-review', reason: 'manual-force-cli' }],
      }),
    );
    assert.equal(loadDispatchStateStrict(validExtraPath).status, 'ok');
  });
});
