# MOGO Evidence Storage Repair: the persistent "EVIDENCE WRITE PROBLEM" banner (2026-12-06)

## 1. Verified branch and commit

| Item | State |
|---|---|
| Production source examined | `mogo-main` @ **`365c3a24a`** (local ref; a remote fetch is blocked by the sandbox, so this was **not** re-confirmed against GitHub), `APP_VERSION='12.69.0'`. `index.html` blob `8d99f87b` was verified identical to the copy analysed. |
| This session's worktree | `m6-signal-binding`, HEAD `abfc7634f` (stale, unrelated). Not used as a base. |
| ALEX G V2 checkpoint | Confirmed: `721d07c09` on `claude/alex-entry-research-20261203` |
| Fix branch (local, **not pushed, not deployed**) | `claude/evidence-buffer-banner-20261206`, parent `365c3a24a` (the commit is named in §6) |

## 2. Root cause: four defects, all reproduced; no storage-capacity failure in the code path

**The banner.** It comes from `evidenceEvictBuffers()`. It is raised when the byte-budget trim of the ALEX setup buffer (`fxhub_alexg_setups`, 1.0 MB) or zone buffer (`fxhub_alexg_zones`, 2.5 MB) reports `stillOver`.

**What protects a record.** A setup or zone is **protected** when it belongs to:
- an **open** ALEX position; or
- a **closed** trade whose evidence package is **not in tier (b)**, the IndexedDB evidence store, matched by `sourceTradeId`.

Nothing else protects a record. **Export status is never an input**: SAFE-2 asserts this.

**Lifecycle traced:**
1. Trade closes.
2. `evidenceCaptureClosedTrades` writes a package to IndexedDB.
3. `evidenceEnforceBufferLimits` runs **only after a capture pass**.
4. The trim keeps the newest records up to the budget, then keeps every older protected record beyond it, and sets `stillOver`.
5. The banner is set.

Export (`evidenceExportAll` / `evidenceExportPackage`) only downloads and stamps `export` metadata on packages. Verification (re-import, hash match) then clears the *unexported* count. **Neither touches protection, the buffers or this banner.**

| ID | Defect | Reproduced (fixture, fails on 12.69.0) |
|---|---|---|
| **BAN-ADVICE** | The banner says "export evidence to release it". **False:** exporting can never release a protected record. Only a package **committed to IndexedDB** (or a position closing) does. The Storage diagnostic repeats the same false remedy: "Export the unexported packages first — that is what releases the eviction block". | BAN-ADVICE-1, BAN-ADVICE-2 |
| **BAN-STICKY** | `evidenceStorageBanner` is memory-only and is **assigned in four places and cleared in none**. Once raised it stays until a page reload, even after the condition resolves. | BAN-STICKY-1 |
| **BAN-CLAIM** | "Every remaining record is protected" is raised whenever **any** protected record falls outside the newest-first budget window. That happens even in a pass that evicted every unprotected overflow record: the fixture evicts 336 and leaves 1 protected record, 6 KB over. **One open position on an old zone is enough**, and that is normal operation. | BAN-CLAIM-1, SAFE-5 |
| **BAN-CLOBBER** | The warning **unconditionally overwrites** the current banner, including the **critical** "Storage full — evidence is not being saved. Export now." banner raised on a `QuotaExceededError`. A real write failure could therefore be **hidden** behind this warning. | BAN-CLOBBER-1 |

**Classification.**
- This is a **stale, misleading UI diagnostic** (BAN-STICKY, BAN-CLAIM), combined with **wrong release advice** (BAN-ADVICE).
- It is **not** an export-acknowledgment defect: exports are handled correctly and are simply irrelevant to this banner.
- It is **not** a protected-record accounting defect: the protection rule is correct and conservative.
- In the code path, it is **not** a capacity failure. Unprotected records are still evicted to budget, so the buffer sits at *budget + protected bytes*.

**Remaining uncertainty about the live instance.** I have no read access to the operator's browser (INC-004), so it is **not known** which records hold *his* buffer. Two cases need distinguishing:
- **(a) Benign:** only open-position records, or a few closed trades awaiting capture.
- **(b) Real:** **closed trades with no package in IndexedDB.** That means evidence capture failing, which needs attention.

It is also not known whether a **critical quota banner was masked** (BAN-CLOBBER). The read-only diagnostic in §8 answers all three.

## 3. Files changed and why

**`index.html`** (60 diff lines, confined to 5 functions; **no** trading, fill, risk, sizing, broker or protection-rule change):

| Function | Change |
|---|---|
| `evidenceTrimSetupsToBudget`, `evidenceTrimZonesToBudget` | **Additive** return fields `protectedOverIds`, `protectedOverBytes`. Keep/evict decisions are byte-identical. |
| `evidenceEvictBuffers` | Records *why* each record is protected (open vs closed-without-package): reported only, never used for eviction. The banner now: states bytes over, record count and attribution; says plainly that **exporting does not release** them and what does; is tagged `kind:'BUFFER_PROTECTED_OVER_BUDGET'` and **cleared** on the next pass once not over; and is **never written over another banner** (critical or write-failure). Clearing is scoped to its own kind, so failures stay visible and fail closed. |
| `storageDiagnose` | Action text corrected: exporting does not release the block; persistent blocked closed trades mean capture is failing. Findings are unchanged. |
| `evidenceBannerHtml` | Title for this banner kind: "⚠ EVIDENCE BUFFER OVER BUDGET (nothing deleted)". Still red, still visible. Other titles are unchanged. |

**Other files:**
- **`tests/run_evidence_buffer_banner_tests.js` (new):** 12 fixtures, 6 reproduction and 6 safety (§4).
- **`tests/run_v165_byte_budget_tests.js`:** **SAFETY-4 corrected.** It pinned the defect itself, by asserting the source contains "export evidence to release it". It now asserts the true release condition and the absence of the false advice, and still requires that `stillOver` raises a banner. It fails on 12.69.0 and passes on the fix. No other fixture changed.
- **`scripts/evidence_buffer_diagnostic_snippet.js` (new):** the read-only live diagnostic (§8).

**Not changed:** `APP_VERSION` (still 12.69.0; a version bump and changelog belong to the release step), the eviction rule, budgets, export, import, verification, IndexedDB schema and package format.

## 4. Tests actually run

All runs used isolated copies (`git archive 365c3a24a`) in the session scratchpad.
- The two JXA suites (`osascript` is blocked by the sandbox) ran under a **Node file-read shim** that also removes Web Crypto, as JXA has none.
- With the shim, production 12.69.0 gives **331/331 and 391/391**, matching their documented JXA behaviour.

| Suite | 12.69.0 (production) | Fix |
|---|---|---|
| `run_evidence_buffer_banner_tests.js` (new) | **6/12**: 5 defect fixtures plus the SAFE-5 attribution fixture fail, i.e. the reproduction | **12/12** |
| `run_v165_byte_budget_tests.js` (with corrected SAFETY-4) | 18/19 (SAFETY-4 fails as intended; GUARD-2 passes when the baseline is present) | **19/19**, incl. GUARD-2 "zero protected drift" |
| `run_v164_storage_diagnostic_tests.js` | 18/18 | **18/18** |
| `run_v128_evidence_platform_tests.js` (evidence platform, exercises `evidenceEvictBuffers` and the banner) | 331/331 | **331/331** |
| `run_v_paper_trading_audit_tests.js` (banner fixtures Banner.9–11; whole paper audit) | 391/391 | **391/391** |
| Read-only snippet check (shipped 12.69.0 functions, synthetic live state) | — | Live state **byte-identical** after the run; attribution correct |

**Mutation check: 7/7 killed.** Each part of the fix was reverted, or a safety rule broken, in turn:

| Mutant | Killed by |
|---|---|
| no clearing | BAN-STICKY-1 |
| always overwrite | BAN-CLOBBER-1 |
| old advice text | BAN-ADVICE-1 + SAFETY-4 |
| no attribution | SAFE-5 |
| old diagnostic text | BAN-ADVICE-2 |
| **evict protected setups** | SAFE-1/3/4 + v165 SAFETY-1/2 |
| **unscoped clearing** | BAN-CLEAR-SCOPE |

The fixed file was restored byte-identical afterwards.

**Coverage against the brief:**

| Brief item | Fixture |
|---|---|
| Verified, failed and duplicate export (none may release protection or change eviction) | SAFE-2 |
| Protected records over budget (nothing deleted, `stillOver`, banner visible) | SAFE-3 |
| Restart with preserved storage (state recomputed; nothing about the banner persisted) | SAFE-4 |
| No deletion or identity mutation | SAFE-1 |
| Correct warning state after a verified change (cleared once released; never clears others) | BAN-STICKY-1, BAN-CLEAR-SCOPE |
| Unprotected over-budget buffer (trimmed, no banner) | SAFE-6 |

## 5. Evidence-preservation verification

**No access to the live instance or its storage:** no browser, no localStorage or IndexedDB access, no export, import or clearing.

**Untouched:**
- the evidence corpus (`docs/trader-intelligence/evidence/`, `evidence/`);
- the four ALEX packages in `~/Downloads`;
- the 16 holdout pairs.

**The 13 extended candle exports** were re-verified by SHA-256 against the pre-session record: **13/13 unchanged**.

**The fix itself cannot delete more than before:**
- keep/evict decisions are unchanged, as SAFE-1/3 and v165 SAFETY-1..3 prove;
- the trimmers only gained report fields.

## 6. Status

**Implemented and committed locally** on `claude/evidence-buffer-banner-20261206`. **Not pushed, not deployed, not merged.** Production (`mogo-main`) still runs 12.69.0 with the defects.

**Update (§9):**
- The live diagnostic points to **BAN-STICKY**: the buffer is **not** over budget, yet the banner remains. The fix is sufficient for that.
- The code is **safe to fast-forward**. The release is **not yet packaged**, and the write-failure fields are still unverified.

## 7. Remaining blockers

*(Superseded in part by §9.)*
1. **Live attribution is unknown** until the operator runs the read-only snippet (§8). If it shows **closed trades without packages**, that is a genuine capture problem. It must be investigated separately, and the banner was right to stay red.
2. **Deployment is an operator action.** It needs a version bump, a changelog entry and a bundle. Per CLAUDE.md, publish via a temp ref to `mogo-main` only, after `git fetch origin` shows where `mogo-main` actually is.
3. **On 12.69.0 the banner will continue until a reload, and possibly afterwards.** Exporting will never clear it. Deleting or clearing site data must **not** be used to clear it.

## 8. Next action (operator)

*(Done 2026-12-06; see §9 for the result and the remaining next action.)*

**Run the read-only diagnostic in the MOGO tab and send back its JSON.**
1. Open `scripts/evidence_buffer_diagnostic_snippet.js` from branch `claude/evidence-buffer-banner-20261206`. It is also in this worktree's scratch copy.
2. Paste it once into the DevTools console of the MOGO tab (context "top").
3. Copy back the block printed after `EVIDENCE-BUFFER-DIAG: RESULT`.

**What it reports** (it writes nothing and checks that live state is unchanged):
- **`protectedRecords[].why`:** `OPEN:<trade>` is benign; `CLOSED_NO_PACKAGE:<trade>` means capture has failed for that trade.
- **`positions.closedWithoutPackageList`:** which closed trades lack a package.
- **`writeFailures.byKind`:** a `QUOTA_EXCEEDED` entry means a **critical** banner was masked (BAN-CLOBBER).
- **`dryRunTrim`:** what eviction would do, computed on copies only.

That result decides between deploying this fix as-is (case a) and first investigating a capture failure (case b). Until then, do not clear site data.

## 9. Live diagnostic findings and release preflight (2026-12-06)

### 9.1 What the operator's run of the read-only snippet showed (live 12.69.0)

| Field | Value | Meaning |
|---|---|---|
| `positions.closedWithoutPackage` | **0** | Every closed trade's evidence package is in IndexedDB. **Capture is not failing**, so case (b) of §2 is excluded. |
| `dryRunTrim.setups` | wouldEvict 0, protectedSkipped 0, **stillOver false** | The setup buffer is within its 1.0 MB budget. |
| `dryRunTrim.zones` | wouldEvict 0, protectedSkipped 0, **stillOver false** | The zone buffer is within its 2.5 MB budget. |
| `protectedRecords` | setup and zone records of the **open AUD_CHF H4 ALEX paper trade** only | Benign, case (a). |
| `readOnlyCheck` | `LIVE STATE UNCHANGED` | The snippet wrote nothing. |
| Visible banner | red "⚠ EVIDENCE WRITE PROBLEM" **still shown** | — |

**Reading the `protectedRecords` field.** It lists every protected record present in the buffer, not only records beyond budget; the snippet's comment overstates this (P3, cosmetic). With `stillOver false` on both buffers, none of these records sits outside the budget window.

**Conclusion.** If the banner text is still the buffer-over-budget warning, the condition that raised it has **already resolved**: nothing is over budget, so nothing in 12.69.0 would raise it again. Its persistence is therefore **BAN-STICKY** (set, never cleared until a reload), which is exactly what fixture BAN-STICKY-1 reproduces and the fix corrects. The fix is sufficient for this state.

### 9.2 What is still unverified: write failures and quota

**Which banners use this title.** The title "EVIDENCE WRITE PROBLEM" is shown for **any non-critical** banner. A critical banner ("Storage full …" on `QUOTA_EXCEEDED`, or IndexedDB unavailable) would read "EVIDENCE NOT BEING SAVED". Two warnings share the WRITE PROBLEM title:
1. the buffer-over-budget warning (`evidenceEvictBuffers`);
2. "An evidence write failed (KIND)" (`evidenceRecordWriteFailure`, any non-quota failure).

**Why the visible title does not exclude a quota failure.** On 12.69.0 the buffer warning overwrites a critical banner (BAN-CLOBBER), so a past `QUOTA_EXCEEDED` would now be displayed under the WRITE PROBLEM title.

**Fields the operator did not report:** `banner.message`, `writeFailures` (`count`, `byKind`, `latest`), `dbUnavailable` and `packages.listError`. **Until they are seen, an actual write failure or a quota condition is unverified**, neither confirmed nor excluded.

**Collect these before any reload or deploy.** `evidenceWriteFailures` and `evidenceStorageBanner` are memory-only (`let evidenceWriteFailures=[]`, capped at 50, never persisted). A reload or a deploy **erases the only record** of any past failure.

**What the fields would decide:**

| Finding | Meaning for deploy |
|---|---|
| `banner.message` starts "Buffer over its size budget" and `writeFailures.count` is 0 | Pure BAN-STICKY; the fix is sufficient; deploy. |
| `writeFailures.byKind.QUOTA_EXCEEDED` > 0 | A critical condition was masked. The fix is still safe, and after deploy it would **keep** a new critical banner visible. Investigate quota *before* deploying (the 12.69.0 zone move was itself a quota fix), with the failure `context`s in hand. |
| Other kinds (e.g. `CONSTRAINT`, `ABORTED`) | The fix is still safe (it does not touch that warning). Record the kinds and contexts; a recurring kind is a separate defect. |
| `dbUnavailable` not null or `packages.listError` set | IndexedDB tier problem; do not deploy until understood. |

### 9.3 Release preflight against the current remote `mogo-main`

| Check | Result |
|---|---|
| Remote tip (`git fetch origin`, `git ls-remote`, 2026-12-06) | `mogo-main` = **`365c3a24a`**, unchanged. This is now confirmed against GitHub (§1 could not confirm it). |
| Fix commit `030430ecb` against the remote tip | Direct child of `365c3a24a`: a **fast-forward**, with no merge and no conflict. |
| Committed `index.html` | sha256 `bd5f6aaf…` is byte-identical to the tested copy, and still identical after the mutation run restored it. |
| `run_evidence_buffer_banner_tests.js` | **12/12** (re-run) |
| `run_v165_byte_budget_tests.js` | **19/19** (re-run; includes GUARD-2, zero protected drift) |
| `run_v164_storage_diagnostic_tests.js` | **18/18** (re-run) |
| `run_v1269_zone_persistence_tests.js` (current release suite) | **19/19** (re-run) |
| v128 evidence platform / paper audit (§4) | 331/331, 391/391, on the same blob |
| Mutation check | **7/7 killed** (re-run) |
| Trading, fills, risk, broker, protection rule | Unchanged (diff confined to 5 evidence/diagnostic functions; GUARD-2) |

**Code verdict: safe to deploy.** The change can only change banner text and clearing, and it never deletes more than 12.69.0 does.

**Release-packaging gaps.** These are not yet done and would make a deploy of `030430ecb` *as committed* non-compliant with the project's release rule (`docs/RELEASE_NOTES.md` header):

1. `APP_VERSION` still reads `12.69.0`. The operator could not confirm the new build in the header. It needs `12.69.1`, an `APP_VERSION_DATE`, and an `APP_VERSION_LOG` entry.
2. There is no `docs/RELEASE_NOTES.md` entry, and no update to `docs/TESTING.md` or `docs/KNOWN_ISSUES.md`.
3. `run_evidence_buffer_banner_tests.js` is **not registered** with `tests/run_all.sh`:
   - it has no `// RUN_ALL_EXEC: node …` line;
   - it has no entry in `tests/expected_fixture_counts.tsv`;
   - its lines read `PASS <ID> --` where run_all counts `^PASS -- `.

   This is the **same pre-existing state** as `run_v164_*`/`run_v165_*`, which are also unregistered (`run_all.sh` is already red on them, per the known red-gate checkpoint). It is not a runtime risk, but adding a third unregistered suite should be a conscious choice.
4. There is no bundle yet. Per CLAUDE.md the deploy is `git fetch <bundle> refs/heads/<branch>:refs/temp/<release>` then `git push origin refs/temp/<release>:mogo-main`. Re-check `git fetch origin` immediately before quoting it.

**Release readiness verdict: the code is ready; the release is not packaged.** Deploy is **conditionally safe**, pending §9.2: safe if the write-failure fields show no `QUOTA_EXCEEDED` and no IndexedDB problem.

### 9.4 Remaining uncertainty

- Whether the current banner is the buffer warning or a write-failure warning, and whether any `QUOTA_EXCEEDED` occurred (§9.2).
- Live behaviour of the fix in a real browser is untested; it was tested under Node/vm with the shipped functions. The live-origin test is excluded by INC-004.
- **Interim note:** on 12.69.0 a reload alone would probably clear the banner, because nothing is over budget now. Reloading would also erase the failure log, and restarting the live instance is the operator's call. So collect §9.2 first.

### 9.5 Single next action (operator)

In the MOGO tab's DevTools console, **before any reload**, paste this read-only line and send back its output:

```js
console.log(JSON.stringify({banner:evidenceStorageBanner,failureCount:evidenceWriteFailures.length,byKind:evidenceWriteFailures.reduce((m,f)=>(m[f.kind]=(m[f.kind]||0)+1,m),{}),latest:evidenceWriteFailures.slice(0,10).map(f=>({at:f.at,context:f.context,kind:f.kind,message:String(f.message).slice(0,160)})),dbUnavailable:evidenceDbUnavailableReason},null,1))
```

(The same fields are already in the earlier snippet's output under `banner`, `writeFailures`, `dbUnavailable` and `packages.listError`, if that console output is still open.)

**After that result:**
- If it shows the first row of the §9.2 table, the remaining work is packaging 12.69.1 and the bundle.
- Otherwise, the quota or IndexedDB finding comes first.
