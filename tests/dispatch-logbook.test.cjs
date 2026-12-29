const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanup } = require('./helpers.cjs');

const {
  LOGBOOK_FILENAME,
  validateLogbookTail,
  appendLogbookEntry,
  aggregateForceLogbookEntries,
} = require('../gsd-core/bin/lib/dispatch/logbook.cjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-logbook-'));
}

test('GATE-03: validateLogbookTail detects torn half-line and invalid JSON before append', () => {
  const dir = makeTempDir();
  const lbPath = path.join(dir, '05-anti-cheat', LOGBOOK_FILENAME);
  try {
    // Non-existent or empty logbook is valid
    assert.deepEqual(validateLogbookTail(lbPath), { ok: true, entryCount: 0 });

    // Append valid entry
    appendLogbookEntry(lbPath, {
      timestamp: '2026-12-29T00:00:00.000Z',
      event: 'force_run',
      phase: '05',
      mode: 'code-review',
      forced: true,
      reason: 'manual override',
    });
    assert.deepEqual(validateLogbookTail(lbPath), { ok: true, entryCount: 1 });

    // Simulate torn half-line (missing trailing newline)
    fs.appendFileSync(lbPath, '{"timestamp":"2026-12-29"', 'utf8');
    const missingNewline = validateLogbookTail(lbPath);
    assert.equal(missingNewline.ok, false);
    assert.match(missingNewline.error, /missing trailing newline/);
    assert.throws(() => {
      appendLogbookEntry(lbPath, {
        timestamp: '2026-12-29T00:01:00.000Z',
        event: 'round_complete',
        phase: '05',
        mode: 'code-review',
      });
    }, /missing trailing newline/);

    // Simulate invalid JSON with trailing newline
    fs.writeFileSync(lbPath, '{broken json}\n', 'utf8');
    const badJson = validateLogbookTail(lbPath);
    assert.equal(badJson.ok, false);
    assert.match(badJson.error, /invalid JSON on last line/);
  } finally {
    cleanup(dir);
  }
});

test('GATE-03: aggregateForceLogbookEntries collects forced runs across phases and reports corrupt tails', () => {
  const dir = makeTempDir();
  const phasesRoot = path.join(dir, '.planning', 'phases');
  try {
    const p1 = path.join(phasesRoot, '04-infra', LOGBOOK_FILENAME);
    const p2 = path.join(phasesRoot, '05-gates', LOGBOOK_FILENAME);

    appendLogbookEntry(p1, {
      timestamp: '2026-12-28T10:00:00.000Z',
      event: 'round_complete',
      phase: '04',
      mode: 'plan-check',
      forced: false,
    });
    appendLogbookEntry(p1, {
      timestamp: '2026-12-28T10:05:00.000Z',
      event: 'force_run',
      phase: '04',
      mode: 'code-review',
      forced: true,
      reason: 'bypass gate for hotfix',
    });
    appendLogbookEntry(p2, {
      timestamp: '2026-12-29T10:00:00.000Z',
      event: 'converged',
      phase: '05',
      mode: 'plan-check',
      forced: false,
    });

    const res = aggregateForceLogbookEntries(phasesRoot);
    assert.equal(res.ok, true);
    assert.deepEqual(res.errors, []);
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].phaseDir, '04-infra');
    assert.equal(res.entries[0].entry.reason, 'bypass gate for hotfix');

    // Add corrupt logbook in phase 06 -> ok becomes false and error is reported
    const p3 = path.join(phasesRoot, '06-broken', LOGBOOK_FILENAME);
    fs.mkdirSync(path.dirname(p3), { recursive: true });
    fs.writeFileSync(p3, '{"half":true', 'utf8');

    const badRes = aggregateForceLogbookEntries(phasesRoot);
    assert.equal(badRes.ok, false);
    assert.equal(badRes.errors.length, 1);
    assert.match(badRes.errors[0], /06-broken/);

    // WR-02: Non-object earlier line (null/array) is reported as error without TypeError
    const p4 = path.join(phasesRoot, '07-null-line', LOGBOOK_FILENAME);
    fs.mkdirSync(path.dirname(p4), { recursive: true });
    fs.writeFileSync(p4, 'null\n{"event":"converged"}\n', 'utf8');
    const nullLineRes = aggregateForceLogbookEntries(phasesRoot);
    assert.equal(nullLineRes.ok, false);
    assert.ok(nullLineRes.errors.some((e) => e.includes('07-null-line') && e.includes('expected JSON object')));
  } finally {
    cleanup(dir);
  }
});
