# MOGO v12.69.1: Evidence Storage Fix, Release Candidate (2026-12-06)

**Status: RELEASE CANDIDATE READY.** Committed locally only: not pushed, not merged into remote `mogo-main`, not deployed.

## 1. Exact commits

| Commit | What |
|---|---|
| `365c3a24a` | Remote `mogo-main`, re-fetched 2026-12-06 (`git ls-remote`). This is the live 12.69.0 and the release base. |
| `030430ecb` | The repair: banner truthfulness, clearing and no-overwrite; Storage-diagnostic advice; new suite; v165 SAFETY-4 corrected. |
| `3cc6f789d` | Live diagnostic findings and preflight (report only). |
| **`d5b71b968`** | **v12.69.1 release packaging** (this document's subject). `index.html` sha256 `8e871c74…c89c8f32`. |
| (next commit) | This report. |

**Branch.** All on `claude/evidence-buffer-banner-20261206`.

**Ancestry.** The branch is `0` behind and `3`, then `4`, ahead of remote `mogo-main`, so it is a pure fast-forward with no divergence.

## 2. What changed in the release commit `d5b71b968` (8 files, +92/−5)

| File | Change |
|---|---|
| `index.html` | `APP_VERSION` 12.69.0 → **12.69.1**, `APP_VERSION_DATE` → 06 Dec 2026, a new `APP_VERSION_LOG` entry. **Nothing else.** The behaviour change is the 60-line repair in `030430ecb`, confined to `evidenceTrimSetupsToBudget`, `evidenceTrimZonesToBudget` (report-only fields), `evidenceEvictBuffers`, `storageDiagnose` (text) and `evidenceBannerHtml` (title). |
| `docs/RELEASE_NOTES.md` | A v12.69.1 entry: why, what changed, upgrade, verification. |
| `docs/TESTING.md` | A section listing the three suites, their counts and their registration. |
| `docs/KNOWN_ISSUES.md` | Discloses that the write-failure history and the banner are memory-only, so a clean log covers only the current page session. |
| `tests/expected_fixture_counts.tsv` | `run_v164_storage_diagnostic_tests.js 18`, `run_v165_byte_budget_tests.js 19`, `run_evidence_buffer_banner_tests.js 12`. |
| the three suites | Each gains a `// RUN_ALL_EXEC: node tests/<suite>` line, and its result lines use the counted `PASS -- ` / `FAIL -- ` format. **No assertion changed.** |

**The registration discrepancy that was repaired.**
- `run_all.sh` runs any suite without an exec line under `osascript`, where `require` is undefined, and counts only lines matching `^PASS -- `.
- So all three suites were effectively red in the canonical runner. v164 and v165 had been in that state since before this repair.
- v164 and v165 were included because they test the exact code this release changes.
- No other suite was touched.
- `regression-baseline-tools.py`'s `FIXTURE_COUNTS` was **not** changed. It is the documented-stale historical list (KNOWN_ISSUES "regression-baseline.json is stale"), and v12.69.0 did not use it either.

## 3. What was verified (on the exact release tree)

| Check | Result |
|---|---|
| The 4 Node suites under `run_all.sh`'s own rules (exec line, `^PASS -- ` counting, `RUNNER ERROR`, expected count) | banner **12/12**, v165 **19/19**, v164 **18/18**, v1269 **19/19**; all counts match |
| Harness positive control | With the "always overwrite" mutant applied, the run_all logic reports `11 PASS, 1 FAIL → exit 1`; restored byte-identical |
| Mutation check | **7/7 killed**: no-clear, clobber, old advice, no attribution, old diagnostic advice, evict-protected (safety), unscoped clear (safety) |
| Protected drift (`regression-baseline-tools.py`) | **None.** All 64 protected functions and 4 protected constants are byte-identical |
| Broader suites (Node, and JXA via the read-only Node shim), production 12.69.0 vs release | identical: v128 evidence platform **331/331**, paper audit **391/391**, v127 88, v1027 61, v124 35, v121 30, v120 28, v146 24, v151 15, v162 40, v144 39, v163 26 |
| Python tests that read `index.html` (`test_engine_provenance`, `test_rule_conformance`) | **54/54** on both trees |
| Inline script parse | 1 script, 0 syntax errors; `APP_VERSION` = `APP_VERSION_LOG[0]` = 12.69.1 |
| Storage operations in the diff vs `365c3a24a` | **None.** The only line matching `localStorage`/`indexedDB`/`fxhub_`/`setItem`/`removeItem`/`.clear(` is the changelog text |

**Brief items 5–7:**

**(5) What stays unchanged:**
- evidence protection (the open position, or a closed trade without a tier-(b) package);
- retention: keep/evict decisions, budgets and count caps;
- storage formats: keys, IndexedDB schema and package format;
- trading calculations and broker execution.

Proof: SAFE-1/3/4 and v165 SAFETY-1..3 for the eviction behaviour, GUARD-2 and the drift check for protected code, and the diff scan for storage operations.

**(6) Critical alerts.** The buffer warning cannot overwrite a critical "Storage full" alert (BAN-CLOBBER-1), and it cannot clear another banner (BAN-CLEAR-SCOPE). Each is mutation-proven.

**(7) The upgrade needs no clearing** of `localStorage`, IndexedDB or the paper account:
- the banner and failure log are memory-only and never persisted;
- no key, schema or format changed;
- SAFE-4 restarts with preserved storage and recomputes state.

A stale 12.69.0 banner is simply absent after load, and is raised again only if the buffer really is over budget.

## 4. Remaining risks and uncertainty

1. **Earlier sessions are not covered.** The live log (`failureCount 0`) covers only the current page session. Whether a write failure or `QUOTA_EXCEEDED` occurred in an earlier browser session cannot be established now. If one recurs, v12.69.1 keeps the critical banner visible instead of masking it.
2. **There is no real-browser test of 12.69.1.** All verification is Node/vm against the shipped functions. INC-004 excludes the live origin, and no disposable-profile browser run was done.
3. **The full `tests/run_all.sh` was not run.** Most suites run under `osascript`, which the sandbox blocks. The JXA suites relevant to this change ran under the read-only Node shim, which reproduces their known production counts. The operator's own `run_all.sh` is the authoritative full run. It is already red for reasons unrelated to this release (research-gates checkpoint), so compare it with 12.69.0's result rather than expecting all green.
4. **Pre-existing, not addressed:**
   - the legacy 5.76 MB `fxhub_alexg_zones` localStorage copy and the zone byte-trim (KNOWN_ISSUES, v12.69.0);
   - the zone buffer can still legitimately go over budget while open positions protect old zones. The warning is then correct and accurate.

## 5. Deployment (operator; not done)

**Get the bundle.** Produce or obtain `mogo-12.69.1.bundle` for `refs/heads/claude/evidence-buffer-banner-20261206` with basis `365c3a24a`. One is not created by this commit; see the session report.

**Re-check the remote.** Immediately before deploying, run `git fetch origin` and confirm `mogo-main` is still `365c3a24a`. If it has moved, the command must be re-derived, not re-sent.

**Deploy** per CLAUDE.md: a temp ref, no `+`, and the working branch untouched.
```
cd ~/Desktop/"Forex Hub" \
  && git fetch <path>/mogo-12.69.1.bundle refs/heads/claude/evidence-buffer-banner-20261206:refs/temp/release-12.69.1 \
  && git push origin refs/temp/release-12.69.1:mogo-main \
  && echo "=== DEPLOYED OK ==="
```

**Confirm in the MOGO tab:**
- after GitHub Pages serves the build, a normal reload shows **12.69.1** in the header;
- the red "EVIDENCE WRITE PROBLEM" banner is gone;
- Diagnostics → Storage shows the corrected advice.

**Do not clear site data.**

## 6. Rollback

Nothing is persisted by this change, so 12.69.0 reads the same storage unchanged and rollback also needs no clearing.

**Preferred:** a forward revert. Ask for a revert bundle that restores `365c3a24a`'s `index.html` as a new commit on top of the release, and deploy it with the same temp-ref command.

**Emergency only:** this rewrites `mogo-main` and is refused if anyone has pushed since.
```
git fetch origin && git push --force-with-lease=mogo-main:<deployed-sha> origin 365c3a24a:mogo-main
```

## 7. Single next action

**The operator decides whether to deploy v12.69.1.** If yes, re-check `git fetch origin`, then run the §5 command with the bundle.
