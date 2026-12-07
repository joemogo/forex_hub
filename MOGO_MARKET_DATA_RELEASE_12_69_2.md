# MOGO v12.69.2: Market-Data Reliability, Release Readiness (2026-12-06)

**Status: RELEASE CANDIDATE READY.** Committed locally and bundled. **Not pushed, not deployed.**

## 1. State verified and exact commits

| Item | Value |
|---|---|
| Remote `mogo-main` (`git ls-remote`, re-read 2026-12-06) | **`225fd93df`** (v12.69.1, production) |
| Worktree `m6-signal-binding` | HEAD `abfc7634f`, stale and unrelated. Untouched; not used as a base. |
| Branch | `claude/market-data-reliability-20261206` |
| `ea23ec273` | the original fix, plus `MOGO_MARKET_DATA_RELIABILITY_2026-12-06.md` (its §4 counts are pre-release: 20 fixtures and 13 mutants; superseded here) |
| **`6b4c9292b`** | **v12.69.2 release commit.** `index.html` sha256 `1584d7f4…5feea` is the file every gate below ran on. |
| (next commit) | this report |
| Ancestry | `225fd93df → ea23ec273 → 6b4c9292b → report`: **0 behind, a pure fast-forward** |

## 2. Modified files (vs `225fd93df`)

| File | Change |
|---|---|
| `index.html` | `oandaFetch()` plus `OANDA_REQUEST_TIMEOUT_MS=30000`. The five live market-data requests use it. The `scanAll` status line now shows sweep coverage. `APP_VERSION` is 12.69.2, with `APP_VERSION_LOG`. **No protected function or constant touched.** |
| `tests/run_market_data_reliability_tests.js` | New: 26 fixtures, Node, `RUN_ALL_EXEC` |
| `tests/run_v142_exit_fidelity_reentrancy_tests.js` | `RUN_ALL_EXEC` line, plus `ALEXG_LIVE_PAIRS` in the poll test realm (§3.1). No assertion changed. |
| `tests/expected_fixture_counts.tsv` | `run_v142… 32`, `run_market_data_reliability… 26` |
| `docs/RELEASE_NOTES.md`, `docs/TESTING.md`, `docs/KNOWN_ISSUES.md` | v12.69.2 entry; the two suites; disclosed limits |
| `MOGO_MARKET_DATA_RELIABILITY_2026-12-06.md` | investigation report (from `ea23ec273`) |

## 3. Release-blocking questions, answered

### 3.1 PRE-3/PRE-4: outdated test realm, not a defect

**Cause.**
- `alexGLivePollTickGuarded` records a skipped tick with `instrumentsConfigured:ALEXG_LIVE_PAIRS.length`, and has done since `503c2450f` (2026-09-06).
- The v142 poll realm was last edited in `0e1756d63` (2026-09-03) and provides only `SCAN_PAIRS`.
- In the realm, the reference throws inside the guard's own `try{…}catch(e){}`, so the observation was silently dropped.

**In the real app** `ALEXG_LIVE_PAIRS` is a top-level const, so the record is written.

**Evidence:**
- With the realm corrected, **production 12.69.1 passes 32/32**.
- **Positive control:** with the skipped-tick `evidenceRecordForwardObservations` call removed, PRE-3/PRE-4 fail (30/32), and the file is restored byte-identical afterwards.

**Correction.** Two lines in the realm only. The suite was also registered with `run_all.sh`; it had no exec line, so `run_all` could not run it.

### 3.2 The 30-second bound really releases requests and locks

**What changed since `ea23ec273`.** That version fell back to plain, **unbounded** `fetch` where `AbortController` was absent. It now releases the caller **by its own timer**:
- in every environment that has `setTimeout`;
- for headers **and** body;
- even if `fetch` ignores cancellation.

The abort signal is still passed where it exists, so the browser stops the transfer.

| Fixture | Shows |
|---|---|
| HANG-1, HANG-SCAN, HANG-EXIT, HANG-RANGE | Each of the five call sites returns its normal failure value at the bound: `null` / `NETWORK_ERROR` / `UNAVAILABLE`. |
| HANG-BODY, **HANG-BODY-NOABORT** | A stalled body is released, with and without `AbortController`. |
| **NOABORT-HANG** | No `AbortController`, and fetch never answers: still released. |
| HANG-2 | The ALEX poll guard is released. The following ticks run once connectivity returns; on 12.69.1, 2 of 3 were skipped. |
| **LATE-1** | A response arriving after expiry is **never read** (0 body reads), and the caller's value is unchanged. |
| SAFE-SLOW-OK, SAFE-NO-LEAK, SAFE-SAME-REQUEST, SAFE-JXA-FALLBACK | A 29 s answer is accepted. No timer is left armed. URL and headers are unchanged. Where `setTimeout` is absent, plain fetch is used. |

### 3.3 The exit monitor resumes, with truthful provenance

**EXIT-RESUME and EXIT-RESUME-NOABORT** run the **real** `alexGCheckLivePositions` and `alexGReconstructExitFromCandles` over the real `alexGFetchExecutableCandles`/`fetchBidAsk`. The network is fully stalled, and the stalled requests ignore cancellation.

**Timed-out tick:**
- returns after its two bounds (history, then the live snapshot);
- **no close**;
- the exit cursor is **not advanced**.

**Next tick, after recovery:** exactly **one** close, with:
- `Loss` booked at the **stop** (1.095), under the frozen fixed-R methodology;
- `exitDetectionSource:'historical_candle'`, not `live_snapshot`;
- `exitDetectedAt` equal to the **market end of the M1 bar** that traded through the stop, about 2 h before detection.

**Late answers.** The stalled tick's late answers (a target hit) arrive afterwards and are **ignored**: no second close.

**Detection time.** The protected `alexGCloseLivePosition` stamps `closedAt` with the wall-clock recording time. So the delay is visible as `closedAt − exitDetectedAt`.

**None of these are broker fills.** These are SIMULATED paper closes reconstructed from OANDA M1 bid/ask history. That wording is disclosed in KNOWN_ISSUES.

### 3.4 Partial failure: nothing counted as evaluated, no stale signals, honest status

**SWEEP-PARTIAL** runs the **real** `scanPair` and `scanAll`. Only the protected evaluators are stubbed, to record what they receive.
- **Sweep 1:** all 6 pairs healthy.
- **Sweep 2:** one pair answers 504, one is CORS/network-rejected, one stalls.

**Results:**
- The three failed pairs were evaluated on `null`.
- Their previous sweep's signals were **cleared**: `evaluationSuppressed:true`, no signals.
- The coverage ledger lists only the 3 COMPLETE pairs as evaluated; the other 3 are recorded `MARKET_DATA_UNAVAILABLE`.
- The header reads `market data 3/6`.

**Related fixtures:**
- STATUS-1/2/3: all failed → `NO MARKET DATA (0/N)` with the dot off; partial → `K/N`; healthy → unchanged.
- MD-504, MD-CORS-NETWORK, MD-AUTH, MD-INCOMPLETE, MD-DUP-ORDER, MD-RECOVERY: classification and recovery.

## 4. Tests and results

| Run | 12.69.1 (production) | v12.69.2 |
|---|---|---|
| `run_market_data_reliability_tests.js` | **12/26**: all 14 failures are reproductions (hangs, no-AbortController, late, exit resume, partial sweep, status) | **26/26** |
| `run_v142_exit_fidelity_reentrancy_tests.js` | 30/32 (stale realm) | **32/32**; PRE-3/PRE-4 fail if recording is removed |
| Mutation check | — | **14/14 killed**. Mutants: timer removed; expiry not releasing; no-AbortController unbounded fallback; body unbounded; timer leaked; each of the 5 call sites unwrapped; dot never off; coverage unstated; coverage from the wrong source; timeout too short. |
| Protected drift (`regression-baseline-tools.py`) | — | **none**: 64/64 functions, 4/4 constants |
| All 68 `tests/run_*_tests.js`, production vs this tree (exec line, JXA shim, or plain `node`) | — | **Identical except the two intended suites.** 2,909 PASS / 0 FAIL on the exec/shim group. The 24 plain-`node` suites are identical. |
| Registered suites under `run_all` counting rules (market data 26, v142 32, banner 12, v165 19, v164 18, v1269 19) | — | all OK |
| Inline script parse; version | — | OK; `APP_VERSION` = `APP_VERSION_LOG[0]` = 12.69.2 |

**Pre-existing, unchanged, and not touched:**
- `run_v1232_forward_coverage_observability_tests.js` yields no fixtures under either runner;
- v160 prints one description line beginning "FAILED" (it exits 0).

**Order of runs.** The full-suite comparison ran on the tree **before** the version bump. The bump changes only `APP_VERSION`, `APP_VERSION_DATE` and a log entry; the registered suites and the drift check were re-run after it.

## 5. Unresolved risks (none release-blocking)

1. **Not observed live.** The hang (D1) is reproduced synthetically. Whether it has occurred in the operator's browser is unknown.
2. **No real-browser run.** All verification is Node/vm with the real functions. INC-004 excludes the live origin, and the sandbox blocks `osascript`, so the canonical `tests/run_all.sh` was not run here.
3. **Exit-check delay.** A fully stalled exit check costs up to **two 30 s bounds per open position** while the poll guard is held. It is bounded, and missed exits are reconstructed, but detection is delayed.
4. **"CORS" diagnosis.** That the CORS errors are header-less edge 504s remains an inference. Confirming it needs a request to OANDA, which is not authorised.
5. **No freshness check.** There is still no provider-side freshness check (P3, disclosed).

## 6. Release readiness

**Ready.** No release-blocking defect remains:
- the outdated PRE-3/PRE-4 realm is corrected and mutation-proven;
- the time bound now holds without cancellation support;
- exit recovery, stale-data rejection and status reporting each have passing, mutation-backed tests;
- protected strategy, accounting, evidence schemas and broker-practice controls are unchanged.

## 7. Bundle and deployment (operator; not done)

**Bundle.** `.scratch/mogo-12.69.2.bundle` in this worktree. It holds `refs/heads/claude/market-data-reliability-20261206` with basis `225fd93df`; the session report gives its sha256.

**Deploy.** Immediately beforehand, `git fetch origin` and confirm `mogo-main` is still `225fd93df`. Then:
```
cd ~/Desktop/"Forex Hub" && git fetch "/Users/joemogollon/Desktop/Forex Hub/.claude/worktrees/m6-signal-binding/.scratch/mogo-12.69.2.bundle" refs/heads/claude/market-data-reliability-20261206:refs/temp/release-12.69.2 && git push origin refs/temp/release-12.69.2:mogo-main && echo "=== DEPLOYED OK ==="
```

**Afterwards:**
- Pages serves 12.69.2;
- a normal reload of the MOGO tab shows 12.69.2;
- during an outage the header shows `market data K/N`.

**Do not clear site data.**

**Rollback.** No storage change, so rolling back needs no clearing. Preferred: a forward revert to `225fd93df`'s `index.html`.

## 8. Single next action

**The operator decides whether to deploy v12.69.2.** If yes, re-check `git fetch origin`, then run the §7 command.
