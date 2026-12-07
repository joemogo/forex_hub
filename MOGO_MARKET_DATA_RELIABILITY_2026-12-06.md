# MOGO Market-Data Reliability and Scanner Integrity (2026-12-06)

## 1. Verified branch and commit

| Item | State |
|---|---|
| Remote `mogo-main` (`git ls-remote`, 2026-12-06) | **`225fd93df`**, the v12.69.1 release |
| GitHub Pages (read-only fetch of `joemogo.github.io/forex_hub/`) | serves `APP_VERSION='12.69.1'` |
| This worktree (`m6-signal-binding`) | HEAD `abfc7634f`, stale and unrelated. **Not used as a base**; its working tree is untouched. |
| Investigated source | `git archive 225fd93df`, an exact copy of production |
| Fix branch (local only) | `claude/market-data-reliability-20261206`, parent `225fd93df` (commit in §3) |

**Preserved and untouched:**
- M6 executor work;
- the evidence corpus;
- strategy research;
- the 16-pair holdout;
- the browser and its storage.

No OANDA endpoint was contacted.

## 2. Pipeline traced, and what each failure mode does

**Acquisition (browser, direct to `api-fxpractice.oanda.com`):**
- `fetchCandlesDiagnosed` covers the JVM scanner (`scanAll` → `scanPair`, one 220-bar request per pair, 5 pairs at a time, every 60 s), alongside `fetchPrice`.
- `fetchCandlesRange` covers ALEX evaluation, through `fetchAlexGReplayDatasets` (W/D/H4/H1 paginated).
- `alexGFetchExecutableCandles` covers the ALEX exit monitor's M1 bid/ask history.
- `fetchBidAsk` covers paper fills and live exit snapshots.

**Contract layer (pre-existing, ADR-011 / MOGO-023 / INC-006).**
- Every candle response is classified as COMPLETE, PARTIAL or UNAVAILABLE. The checks cover:
  - transport;
  - count;
  - per-bar OHLC validity;
  - strictly ascending timestamps, which catches both duplicates and out-of-order bars;
  - instrument and granularity identity.
- Forming bars (`complete:false`) are dropped.
- Only COMPLETE is evaluated: `scanPair` passes `null` to the protected `detectSignals`/`bestConfluence`, and `pairData` is overwritten with no signals.
- ALEX signals expire by `alexGIsSetupSignalStale`.
- The exit monitor reconstructs missed exits from M1 history at the trigger level, so a delayed check does not mis-price an exit.
- There are no retries. The next 60 s poll or sweep is the retry, and the contract holds no sticky failure state.

| Failure mode | Explanation (evidence) | Effect in MOGO |
|---|---|---|
| **OANDA gateway timeout (HTTP 504)** | External, OANDA's edge. When the browser can read it, it becomes `HTTP_ERROR`/`httpStatus 504`, with candles and price `null` (fixture MD-504). | Fails closed: that pair is suppressed for that sweep, and no signal, entry or exit is taken from it. |
| **"CORS error" + `net::ERR_FAILED`** | Direct browser access to OANDA's v20 REST API **is** the existing architecture, and it works: every forward trade MOGO has recorded came through it. An **error** response produced by a gateway or edge (such as a 504) commonly carries no `Access-Control-Allow-Origin` header. Chrome then logs the status, a CORS block and `net::ERR_FAILED` for the **same** request, and script sees only `TypeError: Failed to fetch`. **Inference, not verified:** confirming it needs the failing response's headers, i.e. a request to OANDA, which was not authorised. | `NETWORK_ERROR`, `httpStatus null` (MD-CORS-NETWORK). Fails closed. MOGO cannot tell an edge 504 from a true CORS refusal or being offline; the browser withholds the status. |
| **Authentication / configuration** (401/403) | Surfaced as `HTTP_ERROR` with the status (MD-AUTH). Nothing in the report suggests this; it would fail every request, not intermittently. | Fails closed. |
| **Rate limiting** (429) | Pre-existing ADR-011 coverage: a 429 yields `null`, never a partial array. Request volume: the 60 s sweep runs 7 chunks of 5 pairs × 2 requests. The hourly top-down scan fires 105 requests at once (35 × W/D/H4). The ALEX poll adds W/D/H4/H1 pages per live pair. **Not shown to be a cause.** No 429 was reported. | Fails closed. |
| **Stalled request (never answers)** | **Local defect, reproduced.** No OANDA request had a timeout, and a browser fetch has none of its own. | **D1 (below)**: hangs rather than failing. |
| **Stale or incomplete candles** | Short series → PARTIAL; duplicate or reversed → UNAVAILABLE; forming bar dropped (MD-INCOMPLETE, MD-DUP-ORDER). | Fails closed. |
| **Off-hours vs outage** | On weekends OANDA still returns full, complete historical series, so the data is **COMPLETE and correctly evaluable**. A quiet market is not a data failure, and the indicator now says so (STATUS-3). | Correct. |
| **Scanner connectivity status** | **Local defect, reproduced.** | **D2 (below).** |

**Executor independence.** `execution/oanda_practice/` is a separate Python process with its own transport and a bounded per-request timeout (`transport.py`, `DEFAULT_TIMEOUT_SECONDS`). It is not subject to browser CORS. A scanner or chart failure in the browser says nothing about the executor's reachability, and the reverse holds too.

### D1: a stalled OANDA request hangs instead of failing (fixed)

**The flaw.** Every caller turns a *thrown* request into a fail-closed result, but nothing bounded a request that **never settles**: a stalled response or stalled body. On 12.69.1:

| Fixture | What it showed on 12.69.1 |
|---|---|
| **HANG-2** | `alexGLivePollTickGuarded` holds `alexGPollInFlight` for the whole tick. With one stalled bid/ask request, the next ticks were skipped (`SKIPPED_POLL_IN_FLIGHT`, 2 of 3), **even after connectivity returned**. That includes `alexGCheckLivePositions`, the open-position exit monitor, so exit detection stops until the page is reloaded. |
| **HANG-SCAN** | The scanner's paired candles+price await stays pending, stalling that sweep chunk. `scanAll` has no re-entrancy guard, so new sweeps pile up behind it. |
| **HANG-1, HANG-BODY, HANG-EXIT, HANG-RANGE** | The same for bid/ask, a stalled response body, the exit-history fetch and the paginated ALEX fetch. |

**Not proven live.** Whether a non-settling request has actually happened in the operator's browser is **not proven**. The reported 504s show the gateway usually does answer, eventually. A stalled connection after sleep/wake or a network change is the realistic trigger.

**P&L impact even when it occurs: none found.** Exits are reconstructed from M1 history after the gap. The harm is **delayed** exit detection and evaluation, and a poll that stays silent until reload.

### D2: the header connection indicator could not show a data outage (fixed)

**The flaw.** `#liveDot` turned green when a sweep started and was **never turned off**. `#scanStatus` printed only the sweep's finish time. The Dashboard "Connection" row copies `#scanStatus`.

**STATUS-1 on 12.69.1.** A sweep in which **all 35** candle requests failed showed a **green dot and a fresh time**. The amber suppression banner (INC-006) did list the failures, but the header contradicted it.

## 3. What changed (`index.html`, non-protected code only)

**`oandaFetch(url, init)`, with `OANDA_REQUEST_TIMEOUT_MS = 30000`:**
- It passes the identical URL and headers, plus an `AbortController` signal.
- It releases the caller with a thrown `TimeoutError` after 30 s. That release happens **by itself**, not only through the browser honouring the abort.
- The bound covers headers **and** the JSON body.
- It clears its timer on every settled path, success or failure, so no timer is left behind.
- It falls back to plain `fetch` where `AbortController` does not exist (JXA).
- A timeout becomes the ordinary thrown failure every caller already handles, so it fails closed. **No retry is added.**

**Routed through `oandaFetch`.** Exactly the five live market-data requests: `fetchCandlesDiagnosed`, `fetchPrice`, `fetchBidAsk`, `fetchCandlesRange`, `alexGFetchExecutableCandles`.

**Untouched requests:** account connect, carry financing, chart-window fetch, the historical diagnostic, and the Anthropic calls.

**`scanAll` status line (display only).** It reads **this sweep's own** `__jvmResults`, never the shared `pairData`:

| Sweep outcome | Header shows | Dot |
|---|---|---|
| 0 of N pairs COMPLETE | `HH:MM:SS · NO MARKET DATA (0/N)` | off |
| some pairs COMPLETE | `HH:MM:SS · market data K/N` | on |
| all pairs COMPLETE | `HH:MM:SS` (unchanged) | on |

It is wrapped so a missing DOM node can never gate the sweep.

**Unchanged:**
- all 64 protected functions and 4 protected constants (drift check: none);
- every strategy rule, stop/target, risk limit, sizing, fill and journal path;
- the completeness contract;
- storage formats;
- `APP_VERSION`. It stays 12.69.1; a release would package this as 12.69.2.

**Tests.** New `tests/run_market_data_reliability_tests.js` (20 fixtures, Node, `RUN_ALL_EXEC`), registered in `tests/expected_fixture_counts.tsv`.

## 4. Tests actually run

| Run | 12.69.1 (production) | Fix |
|---|---|---|
| `run_market_data_reliability_tests.js` (new) | **12/20**: all 8 failures are the reproductions (HANG-1/2/BODY/SCAN/EXIT/RANGE, STATUS-1/2) | **20/20** |
| Same suite under `run_all.sh` counting rules | n/a | 20 PASS, expected 20, OK |
| Mutation check, 13 mutants (timer removed, expiry not releasing the caller, body unbounded, timer leaked, each of the five call sites unwrapped, dot never off, coverage unstated, coverage read from the wrong source, timeout too short) | n/a | **13/13 killed** |
| Protected drift (`regression-baseline-tools.py`) | n/a | **none**: 64/64 functions, 4/4 constants |
| Every `tests/run_*_tests.js`, production vs fix (Node; JXA via the read-only Node shim) | §4.1 | §4.1 |

The MD fixtures (fresh data, 504, CORS/network, 401, incomplete, duplicate/out-of-order, recovery) pass on **both**. The existing contract was already correct for those failures, so they are regression guards, not fixes.

### 4.1 Full-suite comparison

All 68 `tests/run_*_tests.js` runners were run on both trees.
- **44 runners:** run through their `RUN_ALL_EXEC` line, or under the read-only JXA shim. **2,870 PASS, 0 FAIL** on the fix.
- **24 runners:** Node suites with no exec line, which print nothing under the shim, so they were re-run with plain `node`.

**Result: identical on production and the fix for every suite except the new one.** That includes:
- v128 evidence platform 331/331 and paper audit 391/391;
- v1239 market-data continuity, v130 candle completeness, v1240 scan freshness, v1236 ALEX live-path e2e, v1239 paper-trading e2e;
- v142 exit-fidelity/re-entrancy, v156 scanner honesty, v160 JVM eligibility starvation.

**Pre-existing anomalies, identical on 12.69.1 and not caused or touched by this change:**
- `run_v142_exit_fidelity_reentrancy_tests.js` fails **PRE-3/PRE-4** ("the SKIPPED tick is RECORDED"; "gets its OWN tickId") under plain `node`, on production too. It sits next to D1 (the same poll guard), so it is recorded here as a P2 lead and not investigated.
- `run_v1232_forward_coverage_observability_tests.js` produces no fixtures under either runner.
- v160's one "FAIL" match is a description line, not a fixture; the suite exits 0.

**Not run:** the canonical `tests/run_all.sh` itself, because the sandbox blocks `osascript`. Also no real-browser run; the operator's live origin is excluded by INC-004.

## 5. Remaining external limitations

1. **Edge errors look like CORS.** OANDA's gateway 504s (and similar edge errors) appear to reach the browser without CORS headers. Script then cannot see the status, and MOGO can only record `NETWORK_ERROR`. That is outside MOGO's control.
2. **The service itself.** OANDA practice-endpoint availability is external. MOGO cannot make data appear; it can only fail closed and say so, which it now does in the header as well.
3. **Smallest remedy if outages persist** (recommended, not implemented). Read the practice executor's own, independent connectivity alongside the browser's. It already exists as a separate process with bounded timeouts. A same-origin proxy would expose the operator's credentials to another service and is **not** recommended.
4. **No provider-side freshness check.** Nothing compares the newest closed bar's age with the market session. A provider that served a **valid but frozen** series during market hours would still be classified COMPLETE. This is not observed and not demonstrated, so it is recorded as P3 rather than built.

## 6. Impact on signal discovery and paper-trading readiness

- **No wrong trading outcome found.** For every reported failure (504, CORS/network, auth, partial, duplicate, out-of-order) the existing design already **failed closed**. No signal, entry, exit or P&L was produced from failed or incomplete data in any fixture. Missed exits are reconstructed from history.
- **Discovery is lost in proportion to the outage.** Every failed sweep is a pair-hour not evaluated. That is a coverage loss, recorded in the forward-coverage ledger as `MARKET_DATA_UNAVAILABLE`. It is not a false "no setup".
- **What the fix restores:**
  - a stalled request can no longer silently freeze ALEX polling and exit monitoring until a reload;
  - the header now shows a data outage instead of a healthy green dot.

  Both are monitoring-continuity fixes; neither changes what is traded.

## 7. Single next highest-value action

**Operator decision.** Review and release the fix (`claude/market-data-reliability-20261206`) as v12.69.2, through the same packaging and bundle path as v12.69.1.

**Also useful while the 504s persist.** Note the header's new `market data K/N` reading over a few hours. It will measure, for the first time, how much of each sweep the outage actually costs.
