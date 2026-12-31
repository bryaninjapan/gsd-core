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
      require('../gsd-core/bin/lib/dispatch/loop.cjs');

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
      require('../gsd-core/bin/lib/dispatch/loop.cjs');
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

    // DEBT-05: Missing or unmatched --slot fails non-silently
    const missingSlot = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action conflict --slot NONEXISTENT.md --resolution "ok"',
      tmpDir,
    );
    assert.equal(missingSlot.success, false);
    const unmatchedSlot = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action conflict --slot REVIEWS.md --resolution "ok"',
      tmpDir,
    );
    assert.equal(unmatchedSlot.success, false);
    const unmatchedDefaultSlot = await runGsdToolsAsync(
      'dispatch-loop resolve --phase 3 --action conflict --resolution "ok"',
      tmpDir,
    );
    assert.equal(unmatchedDefaultSlot.success, false);

    // DEBT-05: Non-CONVERGED CLI run exits non-zero (disabled without --force)
    const nonConv = await runGsdToolsAsync('dispatch-loop run --phase 3 --kind plan', tmpDir);
    assert.equal(nonConv.success, false);

    // DEBT-05: Phase ambiguity fails cleanly
    fs.mkdirSync(path.join(tmpDir, '.planning', 'phases', '03-ambig'), { recursive: true });
    const ambig = await runGsdToolsAsync('dispatch-loop status --phase 3', tmpDir);
    assert.equal(ambig.success, false);
    assert.match(ambig.error, /ambiguous phase/);

    // DEBT-01: Workflow wiring invariants in plan-phase.md (via dispatch-loop-gate.md), code-review.md, code-review-fix.md
    const wfRoot = path.resolve(__dirname, '..', 'gsd-core', 'workflows');
    const refRoot = path.resolve(__dirname, '..', 'gsd-core', 'references');
    const planPhaseText = fs.readFileSync(path.join(wfRoot, 'plan-phase.md'), 'utf8');
    assert.match(planPhaseText, /gsd-core\/references\/dispatch-loop-gate\.md/);
    const reviewWfText = fs.readFileSync(path.join(wfRoot, 'code-review.md'), 'utf8');
    assert.match(reviewWfText, /gsd-core\/references\/dispatch-loop-gate\.md/);
    const fixWf = fs.readFileSync(path.join(wfRoot, 'code-review-fix.md'), 'utf8');
    assert.match(fixWf, /gsd-core\/references\/dispatch-loop-gate\.md/);
    const gateText = fs.readFileSync(path.join(refRoot, 'dispatch-loop-gate.md'), 'utf8');
    assert.match(gateText, /malformed workflow\.dispatch_loop\.enabled/);
    assert.match(gateText, /dispatch-loop run failed without DISPATCH-STATE\.json/);
    assert.match(gateText, /ESCALATED.*CONFLICT.*must NOT proceed|ESCALATED.*CONFLICT.*do NOT proceed/i);
    assert.ok(fixWf.indexOf('workflow.code_review') < fixWf.indexOf('dispatch-loop-gate.md'));
    assert.match(fixWf, /malformed workflow\.code_review/);
    const fixPreGate = fixWf.slice(0, fixWf.indexOf('<step name="check_config_gate">'));
    assert.doesNotMatch(fixPreGate, /workflow\.code_review[^\n]*\|\|\s*echo\s+"true"/);
  });

  test('GATE-02, GATE-03, GATE-04 CLI: calibrate, run calibration refusal, logbook-audit, and integration-check', async () => {
    // 1) calibrate requires --model
    const noModelCal = await runGsdToolsAsync('dispatch-loop calibrate', tmpDir);
    assert.equal(noModelCal.success, false);
    assert.match(noModelCal.error, /--model <model> is required/);

    // 2) dispatch-loop run refuses uncalibrated / failed / mismatched / expired models
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'config.json'),
      JSON.stringify({
        workflow: { dispatch_loop: { enabled: true, allow_empty_verify: true } },
        review: { timeouts: { opencode: 300_000 }, models: { opencode: 'nararouter/gpt-6-luna-free' } },
      }),
    );

    const runMissingCal = await runGsdToolsAsync('dispatch-loop run --phase 3 --kind plan', tmpDir);
    assert.equal(runMissingCal.success, false);
    assert.match(runMissingCal.output, /Missing calibration record/);

    const calPath = path.join(tmpDir, '.planning', 'DISPATCH-CALIBRATION.json');
    fs.writeFileSync(
      calPath,
      JSON.stringify({
        model: 'nararouter/other-model',
        baselineModel: 'nararouter/gpt-6-luna-free',
        calibratedAt: new Date().toISOString(),
        ttlMs: 86_400_000,
        passed: true,
        totalSamples: 20,
        parseErrors: 0,
        criticalDeviations: 0,
        warningDeviations: 0,
        reasons: [],
      }),
    );
    const runMismatchCal = await runGsdToolsAsync('dispatch-loop run --phase 3 --kind plan', tmpDir);
    assert.equal(runMismatchCal.success, false);
    assert.match(runMismatchCal.output, /Model mismatch/);

    // 3) logbook-audit aggregates forced entries and fails closed on torn half-line
    const lbPath = path.join(phaseDir, 'DISPATCH-LOGBOOK.jsonl');
    fs.writeFileSync(
      lbPath,
      `${JSON.stringify({
        timestamp: '2026-12-30T00:00:00.000Z',
        event: 'force_run',
        phase: '03-test',
        mode: 'plan-check',
        forced: true,
        reason: 'cli-audit-test',
      })}\n`,
      'utf8',
    );
    const lbOk = await runGsdToolsAsync('dispatch-loop logbook-audit', tmpDir);
    assert.equal(lbOk.success, true);
    const lbParsed = JSON.parse(lbOk.output);
    assert.equal(lbParsed.ok, true);
    assert.equal(lbParsed.entries.length, 1);
    assert.equal(lbParsed.entries[0].entry.reason, 'cli-audit-test');

    fs.appendFileSync(lbPath, '{"half":true', 'utf8');
    const lbBad = await runGsdToolsAsync('dispatch-loop logbook-audit', tmpDir);
    assert.equal(lbBad.success, false);
    assert.match(lbBad.output, /missing trailing newline/);

    // 4) integration-contract & integration-check fail closed on traversal / missing inputs and generate contract
    const contractNoEntries = await runGsdToolsAsync('dispatch-loop integration-contract', tmpDir);
    assert.equal(contractNoEntries.success, false);
    assert.match(contractNoEntries.error, /--entries <relPath> is required/);

    const contractTrav = await runGsdToolsAsync('dispatch-loop integration-contract --entries ../evil.json', tmpDir);
    assert.equal(contractTrav.success, false);
    assert.match(contractTrav.error, /escapes repoRoot/);

    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'REQUIREMENTS.md'),
      '# Requirements\n\n- **DEBT-01**: Wire workflow\n\n## Traceability\n\n| Requirement | Phase | Status |\n|---|---|---|\n| DEBT-01 | Phase 4 | Complete |\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpDir, '.planning', 'contract-entries.json'),
      JSON.stringify([
        {
          id: 'DEBT-01',
          from: 'gsd-core/workflows/plan-phase.md',
          to: 'gsd-core/bin/gsd-tools.cjs',
          contract: 'workflow gate invokes dispatch-loop CLI',
          evidence: 'gsd-core/bin/gsd-tools.cjs:5735',
        },
      ]),
      'utf8',
    );
    const contractOk = await runGsdToolsAsync(
      'dispatch-loop integration-contract --entries .planning/contract-entries.json',
      tmpDir,
    );
    assert.equal(contractOk.success, true, contractOk.error || contractOk.output);
    const contractParsed = JSON.parse(contractOk.output);
    assert.equal(contractParsed.ok, true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.planning', 'INTEGRATION-CONTRACT.json')), true);

    const intTrav = await runGsdToolsAsync('dispatch-loop integration-check --contract ../evil.json', tmpDir);
    assert.equal(intTrav.success, false);
    assert.match(intTrav.error, /escapes repoRoot/);

    fs.mkdirSync(path.join(tmpDir, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'agents', 'gsd-integration-checker.md'), '# Checker\n');
    const intMissing = await runGsdToolsAsync(
      'dispatch-loop integration-check --contract .planning/missing-contract.json',
      tmpDir,
    );
    assert.equal(intMissing.success, false);
    assert.match(intMissing.output + intMissing.error, /Missing integration contract/);

    // 5) audit-milestone.md wires logbook-audit, integration-contract, and integration-check
    const auditWf = fs.readFileSync(
      path.resolve(__dirname, '..', 'gsd-core', 'workflows', 'audit-milestone.md'),
      'utf8',
    );
    assert.match(auditWf, /dispatch-loop logbook-audit/);
    assert.match(auditWf, /dispatch-loop integration-contract/);
    assert.match(auditWf, /dispatch-loop integration-check/);
  });
});
