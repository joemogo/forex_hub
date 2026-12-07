# VIDEO_DERIVED_SETUP_RESEARCH_2026-12-07

**Status:** RESEARCH LEAD / UNVERIFIED SOURCE / NOT AN EXECUTABLE STRATEGY  
**Scope:** documentation only; no implementation, backtest, paper promotion, or profitability claim.  
**Source provenance:** operator-supplied description dated 2026-12-07. **No video URL, transcript, timestamped quotations, chart evidence, or original trade ledger was supplied in this task.** All descriptions below are attributed to the operator's summary, not independently checked against the video.

## 1. Repository checkpoint and research authority

- Inspected the GitHub repository `joemogo/forex_hub`, remote `mogo-main` at `365c3a24a5f152f9dc19bef8bf0013ebc7ad9709` (verified via GitHub branch endpoint during this task).
- A separate research-only branch was created from that commit. **The operator's local checkout branch, HEAD, staged changes and untracked worktree could not be inspected through GitHub**; this record does not claim their state. Later local commits and the ongoing v12.69.1 release are **not** assumed merged.
- Reviewed `CLAUDE.md`, `architecture/STRATEGY_REGISTRY.md`, `docs/trader-intelligence/acquisition/README.md`, an existing acquisition candidate and its schema, and `docs/MOGO-RESEARCH-VALIDATION-STANDARD-V1.md`.
- Established governance: the acquisition candidate registry under `docs/trader-intelligence/acquisition/candidates/` is authoritative for source candidates. A `ResearchSourceCandidate` is not a verified `ResearchSource`; it cannot influence signal qualification, entries, stops, targets, paper or broker execution. A video not identified by URL or durable artifact **cannot yet be registered as a verified source**. Do not mint a canonical candidate ID without checking local latest records and the source's identity.
- `docs/MOGO-RESEARCH-VALIDATION-STANDARD-V1.md` is labeled **proposed / awaiting approval** at its historical checkpoint. Use its reproducibility questions as guidance, not as proof of current acceptance authority. Check the active governance and latest registered candidate evaluations before a future test.

## 2. Video-derived descriptions — unverified

The operator reports these ideas from a video: higher-timeframe support/resistance AOIs; structure break followed by retest or rejection at AOI; waiting for engulfing candle close; preference for London-session impulse; selective structural stops and targets larger than risk. The video reportedly also shows aggressive risk, FOMO, entries before stop placement, and holding an accidental wrong-side position. None of this is verified video content in this intake. The latter behaviors are **hazards to reject**, not mechanics to copy. Promotional or anecdotal profits are not outcome evidence.

## 3. Overlap versus distinct research value

- **A — Structure break + retest:** substantial conceptual overlap with existing ALEX break-and-retest strategy research. Treat as an existing-family hypothesis, **not** a novel independent edge.
- **B — AOI rejection + engulfing:** overlaps with ALEX confirmation work, source-fidelity investigations and existing zone/reaction concepts. The potentially separable question is whether a *causally pre-identified* AOI rejection followed by a completed engulfing candle has incremental predictive value.
- **C — London filter:** a conditional overlay tested separately on A and B, not an independent entry signal. London-session preference and scanner/session features already appear in MOGO context; novelty and exact implementation require latest local-code inspection.
- **JVM and ALEX comparison:** the repository's strategy registry documents both engines, but does not itself define their current entry rules. Do not claim exact equivalence based on labels; inspect the current code and frozen research specifications before coding.
- **Research-system overlap:** trader acquisition, rule reconstruction, ambiguity analysis, and governed promotion already exist in the repository; use these instead of adding a competing registry, engine, or research pipeline.

## 4. Three isolated, falsifiable hypotheses

### A. Structure break followed by retest
**Hypothesis:** Relative to a pre-registered non-B&R baseline using the same opportunities, a causal close-confirmed structure break followed by a subsequent, independently identified retest produces a higher net expectancy **after all costs**, without exceeding acceptable drawdown. The null includes no positive improvement.

**Definitions missing:** objective swing/structure points; exact break threshold and candle-close timing; AOI construction and freshness; retest band and expiry; confirmation rule (if any); stop invalidation boundary; target rule; whether entry is next open and how gaps are treated. Prevent selecting historical retests conditional on a future qualification.

**Baseline:** frozen currently implemented B&R and a matched opportunity-set control as appropriate; compare only equivalent pairs, periods, exposure and cost models. This is *not* grounds to restart retired B&R paper entries.

### B. AOI rejection followed by engulfing
**Hypothesis:** At a zone determined using only already-closed candles, a completed rejection and directional engulfing confirmation provides positive incremental net expectancy over an AOI-only matched baseline after costs.

**Definitions missing:** zone width, touch/reaction count and separation; how to exclude sliced-through zones; measurable rejection geometry; bullish/bearish engulfing (body or full range, gaps, ties); relevant timeframe; entry at first executable quote after candle close; stop beyond structural invalidation with documented buffer; expiry and minimum reward space. Require confirmation first; no hindsight zone adjustment.

**Baseline:** frozen AOI-only candidate and the prior failed engulfing research specification, with overlap recorded so these observations are not counted as independent trials.

### C. London-session preference as overlay
**Hypothesis:** A time-gated version of A, and **separately** a time-gated version of B, improves net risk-adjusted outcomes compared with each identical ungated arm; the measured gain exceeds lost opportunity and potential increased spread/slippage.

**Definitions missing:** exact session window; time zone and daylight-saving handling (Europe/London civil time versus fixed UTC); whether to gate setup formation, confirmation, or executable entry; spread/volatility context; what “clean impulse” means if tested at all. An impulse defined after the entry is leakage.

**Baseline:** A vs A+London and B vs B+London, identical rules otherwise. Declare multiple-hypothesis corrections, interactions and pre-registration before results. Do not create an omnibus A+B+C trigger.

## 5. Minimum scientific protocol before any implementation or outcome review

1. **Source verification:** obtain the original public video URL and exact timestamped transcript/chart observations if lawfully available; hash the source artifact; classify each statement as SOURCE_STATED, OBSERVED, inferred, or UNKNOWN; document losing, skipped and erroneous trades. Without source identity, the record stays a lead.
2. **Frozen causal specifications:** register A and B separately; C as two overlays; immutable rules and rule hashes, timeframe hierarchy as current code confirms, no parameter tuning to historical winners. Existing operator-stated 1% risk limit and >=1:2 minimum R:R remain unchanged unless authoritative current code or governance says otherwise. Do not copy 2–4% risk, recovery behavior, trade-before-stop, or erroneous-position holding.
3. **Data and execution assumptions:** provider and bid/ask/mid provenance; lookback and missing bars; spread by instrument and time of day; commissions, financing/swap where relevant, conservative slippage, gaps and stop/target collision ordering; realistic entry after a completed bar, session timezone/DST, overlapping/correlated currency exposure, position caps and loss controls. Simulated entry/exit != broker fill.
4. **Comparison:** same development population, fixed candidate code, transparent counts and refusals, drawdown and risk-normalized returns, costs sensitivity; avoid duplicated/truncated replay trades. Preserve untouched out-of-sample periods/pairs and use walk-forward or independent forward paper once sufficiently powered.
5. **Governance gates:** consult current authoritative thresholds/approved tests and compute minimum sample/power **before** seeing outcomes. The historical validation standard describes gates but is marked proposed; a current universal numeric pass threshold is **not established by this review**. Do not invent a threshold, declare PASS, or promote any candidate without documented operator authorization.
6. **Preregister and isolate:** keep the hypotheses as three distinct registrations/arms, and account for the fact that C yields two comparative overlay tests. Search for exact existing candidates/duplicate hashes before registration. Record negative results.

## 6. Risk and source limitations

- Video identity, provenance, precise quotes, claimed performance, discretionary selection and representative trade population remain UNKNOWN.
- Descriptions of “clean impulse,” “strong rejection,” “structure shift,” selective entries and “profitable pattern” are not objective rules.
- Lookahead, discretionary hindsight zone fitting, pre-stop entries, unusually high risk, London-session spread changes, correlated pair exposure, data mining and winner-only social media presentation are material hazards.
- No validated edge or performance figure follows from this source.

## 7. Work completed / verification / next action

**Changed:** this documentation-only Markdown research lead on a separate branch from the remote verified baseline. No acquisition JSON candidate was added, because source identity and local registry status remain unverified. No production, strategy, execution, risk, paper, broker or evidence files changed.

**Verified:** remote baseline GitHub commit; the existing intake boundary, candidate schema, strategy registry, and historical proposed validation standard were read. No code tests were run (docs-only).

**Not verified:** local working tree and newer local branches; video source; active post-baseline candidate inventory and current acceptance thresholds; trading performance.

**Single next action:** identify the original video URL or preserved timestamped transcript and, against the *current local checkout*, check the authoritative candidate registry for duplicates. Register it as a source candidate only if supported; do not code or backtest yet.
