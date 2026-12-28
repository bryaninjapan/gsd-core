'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTempGitProject, cleanup, runGsdTools, runGsdToolsAsync } = require('./helpers.cjs');
const { execGit } = require('../gsd-core/bin/lib/shell-command-projection.cjs');

describe('dispatch-cli (WIRE-01)', () => {
  let tmpDir;
  let phaseDir;

  beforeEach(() => {
    tmpDir = createTempGitProject();
    phaseDir = path.join(tmpDir, '.planning', 'phases', '03-test');
    fs.mkdirSync(phaseDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), '.planning/\n');
    fs.writeFileSync(path.join(tmpDir, '.planning', 'config.json'), JSON.stringify({ workflow: {} }));
    execGit(['rm', '-r', '--cached', '--ignore-unmatch', '.planning'], { cwd: tmpDir });
    assert.equal(execGit(['add', '-A'], { cwd: tmpDir }).exitCode, 0);
    assert.equal(execGit(['commit', '-m', 'init'], { cwd: tmpDir }).exitCode, 0);
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('WIRE-01: dispatch-loop status and resolve (ESCALATED & CONFLICT) work via gsd-tools.cjs', async () => {
    const statusEmpty = await runGsdToolsAsync('dispatch-loop status --phase 3', tmpDir);
    assert.equal(statusEmpty.success, true, statusEmpty.error);
    const parsedEmpty = JSON.parse(statusEmpty.output);
    assert.equal(parsedEmpty.ok, true);
    assert.equal(parsedEmpty.found, false);

    const { createInitialLoopState, startLoop, recordCheckOutcome, evaluateRound, recordRevisionOutcome, saveDispatchState } =
      require('../gsd-core/bin/lib/dispatch-loop.cjs');

    // Seed CONFLICT state and resolve via CLI
    let st = createInitialLoopState('plan-check', { maxRounds: 3 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [
      {
        id: 'P-01',
        sourceKind: 'plan',
        severity: 'critical',
        preDowngradeSeverity: 'critical',
        downgraded: false,
        dimension: 'scope',
        plan: '03-01',
        requiredProperty: 'Prop A',
        description: 'Conflict test',
        recurrence: 1,
        disposition: 'open',
        driftDetected: false,
        driftFields: [],
      },
    ]);
    st = recordRevisionOutcome(st, {
      kind: 'conflict',
      conflict: {
        dimension: 'scope',
        target: '03-01',
        requiredProperty: 'Prop A',
        conflictsWith: 'D-01',
        alternatives: 'Drop Prop A',
      },
    });
    const statePath = path.join(phaseDir, 'DISPATCH-STATE.json');
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
    saveDispatchState(statePath, st);

    const resolveConflictRes = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action conflict --resolution "Keep D-01"',
      tmpDir,
    );
    assert.equal(resolveConflictRes.success, true, resolveConflictRes.error);
    const resolvedConflict = JSON.parse(resolveConflictRes.output);
    assert.equal(resolvedConflict.state.state, 'REVISING');

    // Seed ESCALATED state and resolve with proceed -> ESCALATED_PROCEEDED
    const escState = { ...resolvedConflict.state, state: 'ESCALATED', escalationReason: 'cap reached' };
    saveDispatchState(statePath, escState);
    const resolveEscRes = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action proceed --resolution "Approved"',
      tmpDir,
    );
    assert.equal(resolveEscRes.success, true, resolveEscRes.error);
    const resolvedEsc = JSON.parse(resolveEscRes.output);
    assert.equal(resolvedEsc.state.state, 'ESCALATED_PROCEEDED');
  });

  test('WIRE-01: workflow.dispatch_loop.* keys are accepted by config-set and config-get', () => {
    const setRes = runGsdTools('config-set workflow.dispatch_loop.enabled true', tmpDir);
    assert.equal(setRes.success, true, setRes.error);
    const getRes = runGsdTools('config-get workflow.dispatch_loop.enabled --raw', tmpDir);
    assert.equal(getRes.success, true, getRes.error);
    assert.equal(getRes.output.trim(), 'true');

    const setAllowEmpty = runGsdTools('config-set workflow.dispatch_loop.allow_empty_verify true', tmpDir);
    assert.equal(setAllowEmpty.success, true, setAllowEmpty.error);
    const setIdle = runGsdTools('config-set workflow.dispatch_loop.idle_timeout_ms 45000', tmpDir);
    assert.equal(setIdle.success, true, setIdle.error);
  });

  test('WIRE-01 W3/B4: status rejects corrupt state, resolve blocks --slot traversal and checks off pendingConflict', async () => {
    const statePath = path.join(phaseDir, 'DISPATCH-STATE.json');
    fs.writeFileSync(statePath, '{corrupt');
    const badStatus = await runGsdToolsAsync('dispatch-loop status --phase 3', tmpDir);
    assert.equal(badStatus.success, false);

    // Seed CONFLICT + REVIEWS.md and reject --slot traversal
    const { createInitialLoopState, startLoop, recordCheckOutcome, evaluateRound, recordRevisionOutcome, saveDispatchState } =
      require('../gsd-core/bin/lib/dispatch-loop.cjs');
    let st = createInitialLoopState('plan-check', { maxRounds: 3 });
    st = startLoop(st);
    st = recordCheckOutcome(st, { kind: 'ok', slug: 'opencode' });
    st = evaluateRound(st, [
      {
        id: 'P-01',
        sourceKind: 'plan',
        severity: 'critical',
        preDowngradeSeverity: 'critical',
        downgraded: false,
        dimension: 'scope',
        plan: '03-01',
        requiredProperty: 'Prop A',
        description: 'Conflict test',
        recurrence: 1,
        disposition: 'open',
        driftDetected: false,
        driftFields: [],
      },
    ]);
    st = recordRevisionOutcome(st, {
      kind: 'conflict',
      conflict: {
        dimension: 'scope',
        target: '03-01',
        requiredProperty: 'Prop A',
        conflictsWith: 'D-01',
        alternatives: 'Drop Prop A',
      },
    });
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
    saveDispatchState(statePath, st);
    fs.writeFileSync(
      path.join(phaseDir, 'REVIEWS.md'),
      '- [ ] REVISION_CONFLICT scope/03-01 — required_property: Prop A | conflicts with: D-01 | alternatives: Drop Prop A\n- [ ] REVISION_CONFLICT scope/03-01 — required_property: Other | conflicts with: D-02 | alternatives: Keep\n',
    );

    const traversal = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action conflict --slot ../../evil.md --resolution "ok"',
      tmpDir,
    );
    assert.equal(traversal.success, false);

    const okResolve = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action conflict --slot REVIEWS.md --resolution "Keep D-01"',
      tmpDir,
    );
    assert.equal(okResolve.success, true, okResolve.error);
    const reviewsAfter = fs.readFileSync(path.join(phaseDir, 'REVIEWS.md'), 'utf8');
    assert.match(reviewsAfter, /- \[x\] REVISION_CONFLICT scope\/03-01 — required_property: Prop A/);
    assert.match(reviewsAfter, /- \[ \] REVISION_CONFLICT scope\/03-01 — required_property: Other/);
  });
});
