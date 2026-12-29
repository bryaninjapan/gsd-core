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
  filterClosedScopeFindings,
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

describe('dispatch-loop mutation hardening round 1 (table-driven)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('loadDispatchStateStrict rejects every invalid schema field and accepts full valid optional fields', () => {
    const fs = require('node:fs');
    const missingPath = path.join(tmpDir, 'does-not-exist.json');
    assert.deepEqual(loadDispatchStateStrict(missingPath), { status: 'missing' });

    const badJsonPath = path.join(tmpDir, 'bad-json.json');
    fs.writeFileSync(badJsonPath, '{not valid json', 'utf8');
    const badJsonRes = loadDispatchStateStrict(badJsonPath);
    assert.equal(badJsonRes.status, 'corrupt');
    assert.match(badJsonRes.error, /Corrupt DISPATCH-STATE\.json/);

    const baseValid = {
      ...createInitialLoopState('code-review'),
      stateSeq: 1,
      failedStep: null,
      prevIssueCount: 2,
      pendingConflict: {
        dimension: 'd',
        target: 't',
        requiredProperty: 'p',
        conflictsWith: 'c',
        alternatives: 'a',
      },
      escalationReason: 'esc',
      failureReason: 'fail',
      round1Findings: [makeFinding()],
      activeFindings: [makeFinding()],
      backlogFindings: [makeFinding()],
      arbitrationHistory: [{ timestamp: '2026-12-29T00:00:00Z', action: 'proceed', reason: 'ok', resolution: 'yes' }],
      verifySkipped: false,
      verify_skipped: false,
      expectedDirtyFiles: ['a.ts'],
      roundBaselineDirtyFiles: ['b.ts'],
      verifyDirtyFiles: ['c.ts'],
      forcedRuns: [{ timestamp: '2026-12-29T00:00:00Z', mode: 'plan-check', reason: 'r' }],
      opencodeSessions: [{ round: 1, role: 'check', sessionId: 'ses_1', timestamp: '2026-12-29T00:00:00Z' }],
      configSnapshot: { verifyCommands: ['npm test'], allowEmptyVerify: false, maxFixerFiles: 5 },
    };

    const validPath = path.join(tmpDir, 'full-valid.json');
    fs.writeFileSync(validPath, JSON.stringify(baseValid), 'utf8');
    assert.equal(loadDispatchStateStrict(validPath).status, 'ok');

    const invalidMutations = [
      { version: 2 },
      { mode: 'invalid' },
      { state: 'UNKNOWN' },
      { zeroWarning: 'false' },
      { autoMode: 0 },
      { iteration: -1 },
      { iteration: 1.5 },
      { maxRounds: 0 },
      { maxRounds: 11 },
      { retryCount: -1 },
      { maxTotalRetries: -1 },
      { conflictCount: -1 },
      { failedStep: 'REVISING_BAD' },
      { recurrenceMap: null },
      { recurrenceMap: [] },
      { recurrenceMap: { a: 0 } },
      { openFindingIds: [123] },
      { prevIssueCount: -1 },
      { pendingConflict: { dimension: 1, target: 't', requiredProperty: 'p', conflictsWith: 'c', alternatives: 'a' } },
      { escalationReason: 123 },
      { failureReason: 123 },
      { stateSeq: 0 },
      { round1Findings: [{ ...makeFinding(), id: '  ' }] },
      { activeFindings: [{ ...makeFinding(), severity: 'high' }] },
      { backlogFindings: [{ ...makeFinding(), recurrence: 0 }] },
      { arbitrationHistory: [{ timestamp: 't', action: 'invalid', reason: 'r' }] },
      { verifySkipped: 'yes' },
      { verify_skipped: 'no' },
      { verifySkipped: true, verify_skipped: false },
      { expectedDirtyFiles: [42] },
      { roundBaselineDirtyFiles: [42] },
      { verifyDirtyFiles: [42] },
      { forcedRuns: [{ timestamp: 't', mode: 'bad', reason: 'r' }] },
      { opencodeSessions: [{ round: -1, role: 'check', sessionId: 's', timestamp: 't' }] },
      { configSnapshot: { verifyCommands: ['npm test'], allowEmptyVerify: false, maxFixerFiles: 0 } },
    ];

    const mutPath = path.join(tmpDir, 'mut.json');
    for (const mut of invalidMutations) {
      fs.writeFileSync(mutPath, JSON.stringify({ ...baseValid, ...mut }), 'utf8');
      const r = loadDispatchStateStrict(mutPath);
      assert.equal(r.status, 'corrupt', `Expected corrupt for mutation ${JSON.stringify(mut)}`);
      assert.equal(r.error, 'DISPATCH-STATE.json failed schema validation');
    }
  });

  test('saveDispatchState enforces corrupt guard, CAS stateSeq, and stale lock recovery', () => {
    const fs = require('node:fs');
    const statePath = path.join(tmpDir, '.planning', 'phases', '05-test', 'DISPATCH-STATE.json');

    const s1 = saveDispatchState(statePath, createInitialLoopState('plan-check'));
    assert.equal(s1.stateSeq, 1);

    const s2 = saveDispatchState(statePath, { ...s1, state: 'CHECKING' });
    assert.equal(s2.stateSeq, 2);

    // CAS mismatch -> throws & releases lock
    assert.throws(
      () => saveDispatchState(statePath, { ...s1, state: 'CHECKING' }),
      /Concurrent state modification detected \(expected stateSeq === 2, got 1\)/,
    );
    assert.equal(fs.existsSync(`${statePath}.lock`), false);

    // Stale lock (>30s old, dead PID 999999) is automatically cleaned up
    const lockPath = `${statePath}.lock`;
    fs.writeFileSync(lockPath, '999999:1:old\n', 'utf8');
    const oldTime = new Date(Date.now() - 60_000);
    fs.utimesSync(lockPath, oldTime, oldTime);
    const s3 = saveDispatchState(statePath, { ...s2, state: 'EVALUATING' });
    assert.equal(s3.stateSeq, 3);
    assert.equal(fs.existsSync(lockPath), false);

    // Corrupt state on disk -> refuses overwrite & releases lock
    fs.writeFileSync(statePath, '{corrupt', 'utf8');
    assert.throws(
      () => saveDispatchState(statePath, createInitialLoopState('plan-check')),
      /Refusing to overwrite corrupt state/,
    );
    assert.equal(fs.existsSync(lockPath), false);
  });

  test('sanitizeConflictField, countOpenConflictsInSlot, and upsertConflictSlot handle formatting and boundaries', () => {
    assert.equal(sanitizeConflictField('  ###-|` \n\tHello\t  World\r\n '), 'Hello World');
    assert.equal(countOpenConflictsInSlot('no markers'), 0);
    assert.equal(countOpenConflictsInSlot('<!-- gsd:plan-revision-conflicts:end --><!-- gsd:plan-revision-conflicts:begin -->'), 0);

    const conflict = {
      dimension: '#dim',
      target: '05-01',
      requiredProperty: 'prop\n1',
      conflictsWith: 'D-1',
      alternatives: 'Alt\t1',
    };
    const emptyRes = upsertConflictSlot('', conflict);
    assert.equal(countOpenConflictsInSlot(emptyRes), 1);

    const noTrailingNl = upsertConflictSlot('# Title', conflict);
    assert.equal(countOpenConflictsInSlot(noTrailingNl), 1);

    // Slot without header adds header; closed [x] line not counted as open
    const slotWithoutHeader = [
      '<!-- gsd:plan-revision-conflicts:begin -->',
      '- [x] REVISION_CONFLICT old',
      '<!-- gsd:plan-revision-conflicts:end -->',
    ].join('\r\n');
    assert.equal(countOpenConflictsInSlot(slotWithoutHeader), 0);
    const appended = upsertConflictSlot(slotWithoutHeader, conflict);
    assert.match(appended, /## Plan-Revision Conflicts/);
    assert.equal(countOpenConflictsInSlot(appended), 1);
  });

  test('filterClosedScopeFindings covers Round 1, verify-runner, Round 1 targets, and mode-specific diff rules', () => {
    const r1 = [
      makeFinding({ id: 'BL-1', sourceKind: 'plan', plan: '05-01', requiredProperty: 'ReqA', severity: 'critical', preDowngradeSeverity: 'critical' }),
      makeFinding({ id: 'CR-1', sourceKind: 'code', evidenceFile: 'src/a.ts', evidenceLine: 10, severity: 'critical', preDowngradeSeverity: 'critical' }),
    ];

    // Iteration 1 -> all inScope
    const it1 = filterClosedScopeFindings(r1, { mode: 'code-review', iteration: 1, round1Findings: [] });
    assert.equal(it1.inScope.length, 2);
    assert.equal(it1.backlog.length, 0);

    // Code-review Round 2: verify-runner + Round1 target + fixerDiff critical/warning -> inScope; fixerDiff info & unrelated -> backlog
    const crFindings = [
      makeFinding({ id: 'VR-1', dimension: 'verify-runner', evidenceFile: 'other.ts', severity: 'critical', preDowngradeSeverity: 'critical' }),
      makeFinding({ id: 'CR-1', evidenceFile: 'src/a.ts', evidenceLine: 10 }),
      makeFinding({ id: 'CR-NEW', evidenceFile: 'src/fixed.ts', evidenceLine: 5, severity: 'warning', preDowngradeSeverity: 'warning' }),
      makeFinding({ id: 'IN-NEW', evidenceFile: 'src/fixed.ts', evidenceLine: 6, severity: 'info', preDowngradeSeverity: 'info' }),
      makeFinding({ id: 'WR-OUT', evidenceFile: 'src/unrelated.ts', evidenceLine: 6, severity: 'critical', preDowngradeSeverity: 'critical' }),
    ];
    const crFiltered = filterClosedScopeFindings(crFindings, {
      mode: 'code-review',
      iteration: 2,
      round1Findings: r1,
      fixerDiffFiles: ['src\\fixed.ts'],
    });
    assert.deepEqual(crFiltered.inScope.map((f) => f.id), ['VR-1', 'CR-1', 'CR-NEW']);
    assert.deepEqual(crFiltered.backlog.map((f) => f.id), ['IN-NEW', 'WR-OUT']);

    // Plan-check Round 2: requiredProperty match -> inScope; critical in changed plan -> inScope; warning in changed plan -> backlog; critical in unchanged plan -> backlog
    const planFindings = [
      makeFinding({ id: 'BL-ALIAS', sourceKind: 'plan', plan: '05-09', requiredProperty: 'reqa', severity: 'warning', preDowngradeSeverity: 'warning' }),
      makeFinding({ id: 'BL-CHG', sourceKind: 'plan', plan: '05-02', requiredProperty: 'newp', severity: 'critical', preDowngradeSeverity: 'critical' }),
      makeFinding({ id: 'WR-CHG', sourceKind: 'plan', plan: '05-02', requiredProperty: 'newp2', severity: 'warning', preDowngradeSeverity: 'warning' }),
      makeFinding({ id: 'BL-UNCHG', sourceKind: 'plan', plan: '05-03', requiredProperty: 'newp3', severity: 'critical', preDowngradeSeverity: 'critical' }),
    ];
    const planFiltered = filterClosedScopeFindings(planFindings, {
      mode: 'plan-check',
      iteration: 2,
      round1Findings: r1,
      planDiffFiles: ['.planning/phases/05/05-02-PLAN.md'],
    });
    assert.deepEqual(planFiltered.inScope.map((f) => f.id), ['BL-ALIAS', 'BL-CHG']);
    assert.deepEqual(planFiltered.backlog.map((f) => f.id), ['WR-CHG', 'BL-UNCHG']);

    // Plan-check Round 2 with empty planDiffFiles allows critical regression
    const emptyDiffPlan = filterClosedScopeFindings(
      [makeFinding({ id: 'BL-ANY', sourceKind: 'plan', plan: '05-03', requiredProperty: 'x', severity: 'critical', preDowngradeSeverity: 'critical' })],
      { mode: 'plan-check', iteration: 2, round1Findings: [], planDiffFiles: [] },
    );
    assert.equal(emptyDiffPlan.inScope.length, 1);
  });

  test('state machine transitions, invalid-state guards, retry budget, conflicts, and escalations', () => {
    const idle = createInitialLoopState('plan-check', { maxRounds: 2, maxTotalRetries: 1, zeroWarning: true });
    assert.throws(() => recordCheckOutcome(idle, { kind: 'ok', slug: 's' }), /Cannot recordCheckOutcome from state IDLE/);
    assert.throws(() => evaluateRound(idle, []), /Cannot evaluateRound from state IDLE/);
    assert.throws(() => recordRevisionOutcome(idle, { kind: 'revised' }), /Cannot recordRevisionOutcome from state IDLE/);
    assert.throws(() => resolveConflict(idle, 'x'), /Cannot resolveConflict from state IDLE/);
    assert.throws(() => resolveEscalation(idle, 'proceed', 'x'), /Cannot resolveEscalation from state IDLE/);
    assert.throws(() => retryFailedStep(idle), /Cannot retryFailedStep from state IDLE/);

    const checking = startLoop(idle);
    assert.throws(() => startLoop(checking), /Cannot startLoop from state CHECKING/);

    // Check failure -> FAILED -> retry -> CHECKING -> fail again -> ESCALATED (budget exhausted)
    const failed1 = recordCheckOutcome(checking, { kind: 'dispatch_failed', slug: 's', reason: 'timeout', detail: 'timed out' });
    assert.equal(failed1.state, 'FAILED');
    assert.equal(failed1.failedStep, 'CHECKING');
    assert.equal(failed1.failureReason, 'timeout: timed out');
    assert.throws(() => retryFailedStep(failed1, 'REVISING'), /Cannot retryFailedStep into REVISING; failed step was CHECKING/);
    assert.throws(() => retryFailedStep({ ...failed1, failedStep: null }), /Cannot retryFailedStep: failedStep is unknown/);

    const retried = retryFailedStep(failed1);
    assert.equal(retried.state, 'CHECKING');
    assert.equal(retried.retryCount, 1);

    const failed2 = recordCheckOutcome(retried, { kind: 'dispatch_failed', slug: 's', reason: 'empty_output', detail: 'empty' });
    const exhausted = retryFailedStep(failed2);
    assert.equal(exhausted.state, 'ESCALATED');
    assert.match(exhausted.escalationReason, /Retry budget exhausted \(1\/1\)/);

    // evaluateRound: driftCount > 0 -> ESCALATED; openConflictsInSlot > 0 -> ESCALATED
    const evalState = recordCheckOutcome(checking, { kind: 'ok', slug: 's' });
    const driftEsc = evaluateRound(evalState, [makeFinding({ driftDetected: true, driftFields: ['severity'] })]);
    assert.equal(driftEsc.state, 'ESCALATED');
    assert.match(driftEsc.escalationReason, /Schema drift detected/);

    const conflictEsc = evaluateRound(evalState, [], { openConflictsInSlot: 1 });
    assert.equal(conflictEsc.state, 'ESCALATED');
    assert.match(conflictEsc.escalationReason, /Open REVISION_CONFLICT entries/);

    // zeroWarning: true with downgraded warning (info post, warning pre) -> REVISING, not CONVERGED
    const revState = evaluateRound(evalState, [
      makeFinding({ id: 'WR-1', severity: 'info', preDowngradeSeverity: 'warning', downgraded: true }),
    ]);
    assert.equal(revState.state, 'REVISING');
    assert.equal(revState.prevIssueCount, 1);

    // recordRevisionOutcome: failed, autoMode conflict, repeat conflict, 3rd conflict, revised
    const revFailed = recordRevisionOutcome(revState, {
      kind: 'failed',
      status: { kind: 'dispatch_failed', slug: 's', reason: 'non_zero_exit', detail: 'exit 1' },
    });
    assert.equal(revFailed.state, 'FAILED');
    assert.equal(revFailed.failedStep, 'REVISING');

    const conflictObj = {
      dimension: 'd',
      target: 't',
      requiredProperty: 'propA',
      conflictsWith: 'c',
      alternatives: 'a',
    };
    const autoEsc = recordRevisionOutcome({ ...revState, autoMode: true }, { kind: 'conflict', conflict: conflictObj });
    assert.equal(autoEsc.state, 'ESCALATED');
    assert.match(autoEsc.escalationReason, /unattended \(--auto\) mode/);

    const c1 = recordRevisionOutcome(revState, { kind: 'conflict', conflict: conflictObj });
    assert.equal(c1.state, 'CONFLICT');
    const c1Resolved = resolveConflict(c1, 'resolved');
    const cRepeat = recordRevisionOutcome(c1Resolved, { kind: 'conflict', conflict: conflictObj });
    assert.equal(cRepeat.state, 'ESCALATED');
    assert.match(cRepeat.escalationReason, /Conflict stalled on repeated required_property: propA/);

    const c3 = recordRevisionOutcome({ ...revState, conflictCount: 2, previousConflictProperty: 'other' }, { kind: 'conflict', conflict: conflictObj });
    assert.equal(c3.state, 'ESCALATED');
    assert.match(c3.escalationReason, /Conflict cap reached \(3\/3\)/);

    const nextRoundCheck = recordRevisionOutcome(revState, { kind: 'revised' });
    assert.equal(nextRoundCheck.state, 'CHECKING');
    assert.equal(nextRoundCheck.iteration, 2);
    assert.equal(nextRoundCheck.retryCount, 0);

    // Terminal state guards for recordAuditViolation & resolveEscalation('proceed')
    const eval2 = recordCheckOutcome(nextRoundCheck, { kind: 'ok', slug: 's' });
    const converged = evaluateRound(eval2, []);
    assert.equal(converged.state, 'CONVERGED');
    assert.throws(() => recordAuditViolation(converged, ['v']), /Cannot recordAuditViolation from terminal state CONVERGED/);

    const esc = recordAuditViolation(revState, ['v1', 'v2']);
    assert.equal(esc.state, 'ESCALATED');
    assert.equal(esc.escalationReason, 'Write-role audit violation: v1; v2');

    const proceeded = resolveEscalation(esc, 'proceed', 'accept');
    assert.equal(proceeded.state, 'ESCALATED_PROCEEDED');
    assert.throws(() => recordAuditViolation(proceeded, ['v']), /Cannot recordAuditViolation from terminal state ESCALATED_PROCEEDED/);
  });
});

describe('dispatch-loop mutation hardening round 2', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('loadDispatchStateStrict nested shape boundaries and optional valid combinations', () => {
    const fs = require('node:fs');
    const baseValid = {
      ...createInitialLoopState('plan-check', { maxRounds: 10 }),
      stateSeq: 1,
      failedStep: 'REVISING',
      verifySkipped: true,
    };

    const validPath = path.join(tmpDir, 'valid-bounds.json');
    fs.writeFileSync(validPath, JSON.stringify(baseValid), 'utf8');
    assert.equal(loadDispatchStateStrict(validPath).status, 'ok');

    fs.writeFileSync(
      validPath,
      JSON.stringify({ ...createInitialLoopState('plan-check', { maxRounds: 1 }), failedStep: 'CHECKING', verify_skipped: true }),
      'utf8',
    );
    assert.equal(loadDispatchStateStrict(validPath).status, 'ok');

    const badCases = [
      { round1Findings: [null] },
      { round1Findings: [{ ...makeFinding(), dimension: '  ' }] },
      { round1Findings: [{ ...makeFinding(), description: '  ' }] },
      { round1Findings: [{ ...makeFinding(), sourceKind: 'other' }] },
      { round1Findings: [{ ...makeFinding(), preDowngradeSeverity: 'high' }] },
      { round1Findings: [{ ...makeFinding(), recurrence: 1.5 }] },
      { round1Findings: [{ ...makeFinding(), driftDetected: 'false' }] },
      { arbitrationHistory: [{ timestamp: '  ', action: 'proceed', reason: 'r' }] },
      { arbitrationHistory: [{ timestamp: 't', action: 123, reason: 'r' }] },
      { arbitrationHistory: [{ timestamp: 't', action: 'proceed', reason: 123 }] },
      { arbitrationHistory: [{ timestamp: 't', action: 'proceed', reason: 'r', resolution: 123 }] },
      { opencodeSessions: [{ round: 1.5, role: 'check', sessionId: 's', timestamp: 't' }] },
      { opencodeSessions: [{ round: 0, role: '  ', sessionId: 's', timestamp: 't' }] },
      { opencodeSessions: [{ round: 0, role: 'check', sessionId: '  ', timestamp: 't' }] },
      { opencodeSessions: [{ round: 0, role: 'check', sessionId: 's', timestamp: '  ' }] },
      { forcedRuns: [{ timestamp: '  ', mode: 'plan-check', reason: 'r' }] },
      { forcedRuns: [{ timestamp: 't', mode: 'plan-check', reason: '  ' }] },
      { configSnapshot: { verifyCommands: [1], allowEmptyVerify: false, maxFixerFiles: 1 } },
      { configSnapshot: { verifyCommands: [], allowEmptyVerify: 'no', maxFixerFiles: 1 } },
      { configSnapshot: { verifyCommands: [], allowEmptyVerify: false, maxFixerFiles: 1.5 } },
      { pendingConflict: { dimension: 'd', target: 1, requiredProperty: 'p', conflictsWith: 'c', alternatives: 'a' } },
      { recurrenceMap: { a: 1.5 } },
      { prevIssueCount: 1.5 },
      { stateSeq: 1.5 },
    ];
    const mutPath = path.join(tmpDir, 'mut2.json');
    for (const mut of badCases) {
      fs.writeFileSync(mutPath, JSON.stringify({ ...baseValid, ...mut }), 'utf8');
      assert.equal(loadDispatchStateStrict(mutPath).status, 'corrupt', `Expected corrupt for ${JSON.stringify(mut)}`);
    }
  });

  test('saveDispatchState live-pid lock timeout and missing-file stateSeq bump; evaluateRound & resolveEscalation adjust', () => {
    const fs = require('node:fs');
    const statePath = path.join(tmpDir, '.planning', 'phases', '05-r2', 'DISPATCH-STATE.json');

    // Missing file with caller stateSeq=2 -> saved with stateSeq=3
    const initSaved = saveDispatchState(statePath, { ...createInitialLoopState('code-review'), stateSeq: 2 });
    assert.equal(initSaved.stateSeq, 3);

    // Live PID lock is NOT broken and throws EEXIST after timeout
    const lockPath = `${statePath}.lock`;
    fs.writeFileSync(lockPath, `${process.pid}:${Date.now()}:live\n`, 'utf8');
    assert.throws(() => saveDispatchState(statePath, initSaved), /EEXIST/);
    fs.unlinkSync(lockPath);

    // zeroWarning: false converges even with warnings; cap escalation when count improves (2 < 5) at maxRounds 2/2
    let st = createInitialLoopState('code-review', { zeroWarning: false, maxRounds: 2 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 's' });
    const convWarn = evaluateRound(st, [makeFinding({ id: 'WR-1', severity: 'warning', preDowngradeSeverity: 'warning' })]);
    assert.equal(convWarn.state, 'CONVERGED');

    // Multi-round with backlog deduplication + cap escalation (count 2 < prev 5)
    const r1 = evaluateRound(st, [
      makeFinding({ id: 'CR-1' }),
      makeFinding({ id: 'CR-2', evidenceLine: 30 }),
      makeFinding({ id: 'CR-3', evidenceLine: 60 }),
      makeFinding({ id: 'CR-4', evidenceLine: 90 }),
      makeFinding({ id: 'CR-5', evidenceLine: 120 }),
    ]);
    assert.equal(r1.state, 'REVISING');
    assert.equal(r1.prevIssueCount, 5);

    const r2Check = recordRevisionOutcome(r1, { kind: 'revised' });
    const r2Eval = recordCheckOutcome(r2Check, { kind: 'ok', slug: 's' });
    const capEsc = evaluateRound(
      r2Eval,
      [
        makeFinding({ id: 'CR-1' }),
        makeFinding({ id: 'CR-2', evidenceLine: 30 }),
        makeFinding({ id: 'WR-BACK', evidenceFile: 'src/other.ts', evidenceLine: 5, severity: 'warning', preDowngradeSeverity: 'warning' }),
      ],
      { fixerDiffFiles: ['src/auth.ts'] },
    );
    assert.equal(capEsc.state, 'ESCALATED');
    assert.equal(capEsc.backlogFindings.length, 1);
    assert.equal(capEsc.recurrenceMap['WR-BACK'], 1);
    assert.match(capEsc.escalationReason, /Iteration cap reached \(2\/2\) with 2 open in-scope issue\(s\)/);

    // resolveEscalation('adjust') resets all loop fields and appends arbitrationHistory
    const adjusted = resolveEscalation(capEsc, 'adjust', 'narrow scope', '2026-12-29T12:00:00Z');
    assert.equal(adjusted.state, 'IDLE');
    assert.equal(adjusted.iteration, 0);
    assert.equal(adjusted.prevIssueCount, null);
    assert.equal(adjusted.retryCount, 0);
    assert.equal(adjusted.conflictCount, 0);
    assert.equal(adjusted.previousConflictProperty, null);
    assert.equal(adjusted.pendingConflict, null);
    assert.deepEqual(adjusted.openFindingIds, []);
    assert.deepEqual(adjusted.round1Findings, []);
    assert.deepEqual(adjusted.activeFindings, []);
    assert.deepEqual(adjusted.recurrenceMap, {});
    assert.deepEqual(adjusted.backlogFindings, []);
    assert.equal(adjusted.escalationReason, null);
    assert.equal(adjusted.failureReason, null);
    assert.equal(adjusted.failedStep, null);
    assert.deepEqual(adjusted.arbitrationHistory.slice(-1)[0], {
      timestamp: '2026-12-29T12:00:00Z',
      action: 'adjust',
      reason: 'narrow scope',
    });
  });
});
