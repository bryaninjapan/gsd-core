# Opt-in Deterministic Dispatch Loop Gate

Start every shell that uses `GSD_WS` with its `GSD_WS="…"` assignment: `--ws <name>` when this run's arguments or your prompt name a workstream and the whole name matches `^[A-Za-z0-9][A-Za-z0-9._-]*$`, empty only when neither names one; otherwise stop.

When `workflow.dispatch_loop.enabled` is `"true"`, execute the deterministic external-agent loop instead of the manual checker/reviser or code-review/fixer loop:

1. Check `workflow.dispatch_loop.enabled` fail-closed:
```bash
: "${GSD_WS?}"; DISPATCH_LOOP=$(gsd_run query config-get workflow.dispatch_loop.enabled --raw ${GSD_WS:+--ws=${GSD_WS##* }}) || { echo "ERROR: failed to read workflow.dispatch_loop.enabled" >&2; exit 1; }
case "$DISPATCH_LOOP" in true|false) ;; *) echo "ERROR: malformed workflow.dispatch_loop.enabled=${DISPATCH_LOOP}" >&2; exit 1 ;; esac
```

2. Run `dispatch-loop run` (setting `DISPATCH_KIND` to `plan` or `code`, and `AUTO_MODE=true` when `--auto` was passed), failing closed if no `DISPATCH-STATE.json` is produced:
```bash
PHASE_NUMBER="${PHASE_NUMBER:-${phase_number:-}}"
DISPATCH_KIND="${DISPATCH_KIND:-plan}"
AUTO_FLAG=""; if [ "${AUTO_MODE:-false}" = "true" ]; then AUTO_FLAG="--auto"; fi
: "${GSD_WS?}"; gsd_run dispatch-loop run --phase "${PHASE_NUMBER}" --kind "${DISPATCH_KIND}" ${AUTO_FLAG} ${GSD_WS:+--ws=${GSD_WS##* }} || { gsd_run dispatch-loop status --phase "${PHASE_NUMBER}" ${GSD_WS:+--ws=${GSD_WS##* }} >/dev/null 2>&1 || { echo "ERROR: dispatch-loop run failed without DISPATCH-STATE.json" >&2; exit 1; }; }
```

3. Stop the manual loop below: `CONVERGED` / `ESCALATED_PROCEEDED` may proceed; `ESCALATED` / `CONFLICT` must NOT proceed automatically and must be resolved via `dispatch-loop resolve`.
