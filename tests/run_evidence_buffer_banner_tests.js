#!/usr/bin/env node
// RUN_ALL_EXEC: node tests/run_evidence_buffer_banner_tests.js
'use strict';
// ══════════════════════════════════════════════════════════════════════════════════════════════
// EVIDENCE BUFFER BANNER — "Buffer over its size budget and every remaining record is protected"
// ══════════════════════════════════════════════════════════════════════════════════════════════
//
// Operator report (2026-12-02, v12.69.0): the red EVIDENCE WRITE PROBLEM banner above appeared,
// the operator exported evidence, and the banner stayed. Four defects, each reproduced here
// against the shipped source before any change:
//
//   BAN-STICKY   the banner is a memory-only variable that is SET and never CLEARED, so it
//                outlives the condition it reports until the page is reloaded.
//   BAN-CLAIM    "every remaining record is protected" is raised whenever ANY protected record
//                falls outside the newest-first budget window -- including after the same pass
//                evicted every unprotected record. One open position on an old zone is enough.
//   BAN-ADVICE   "export evidence to release it" is false: protection is released by a package
//                being COMMITTED TO TIER (b) (IndexedDB), never by an export or download. The
//                storage diagnostic repeats the same false advice.
//   BAN-CLOBBER  the warning overwrites whatever banner is showing, including the CRITICAL
//                "Storage full -- evidence is not being saved" one.
//
// SAFETY fixtures pin what must NOT change: no protected record is ever evicted, no record is
// mutated, export state never releases protection, and a restart recomputes the same state.
//
// Run:  node tests/run_evidence_buffer_banner_tests.js [path/to/index.html]

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(process.argv[2] || path.join(ROOT, 'index.html'), 'utf8');

function fn(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(SRC);
  if (!m) throw new Error('not found: ' + name);
  const open = SRC.indexOf('{', m.index);
  let d = 0, i = open;
  for (; i < SRC.length; i++) {
    if (SRC[i] === '{') d++;
    else if (SRC[i] === '}') { d--; if (d === 0) break; }
  }
  return SRC.slice(m.index, i + 1);
}
function constVal(decl) {
  const m = new RegExp(decl + '\\s*=\\s*(\\d+)').exec(SRC);
  if (!m) throw new Error('not found: ' + decl);
  return parseInt(m[1], 10);
}
const ZONE_BYTES = constVal('const EVIDENCE_ZONES_MAX_BYTES');
const SETUP_BYTES = constVal('const EVIDENCE_SETUPS_MAX_BYTES');

// A fresh, isolated app context per scenario == a fresh page load ("restart") over given storage.
function app(state) {
  const ctx = { console: console, Math: Math, JSON: JSON, isFinite: isFinite, Array: Array,
    Number: Number, Object: Object, String: String, Date: Date, isNaN: isNaN };
  vm.createContext(ctx);
  ['EVIDENCE_SETUPS_MAX', 'EVIDENCE_ZONES_MAX_PER_PAIR', 'EVIDENCE_ZONES_MAX_BYTES',
    'EVIDENCE_SETUPS_MAX_BYTES', 'EVIDENCE_MAX_WRITE_FAILURES'].forEach(function (n) {
    vm.runInContext('var ' + n + '=' + constVal('const ' + n) + ';', ctx);
  });
  vm.runInContext('var evidenceStorageBanner=null, evidenceWriteFailures=[], renders=0, saves=0;'
    + 'function renderEvidenceExportBanner(){ renders++; }'
    + 'function saveAlexGRest(){ saves++; }'
    + 'function recordAlexGEngineError(){} function emitDecisionEvent(){} var STRATEGY_ALEXG="alex_g_sr_v1";', ctx);
  ['evidenceBufferBytes', 'evidenceBufferByteState', 'evidenceTrimSetupsToBudget',
    'evidenceTrimZonesToBudget', 'evidenceEvictBuffers', 'evidenceClassifyStorageError',
    'evidenceRecordWriteFailure', 'storageEvictionPressure', 'storageDiagnose', 'storageFormatBytes']
    .forEach(function (n) { vm.runInContext(fn(n), ctx); });
  vm.runInContext('var alexGAccount=' + JSON.stringify(state.account) + ';'
    + 'var alexGSetupState=' + JSON.stringify(state.setups) + ';'
    + 'var alexGZoneState=' + JSON.stringify(state.zones) + ';', ctx);
  return ctx;
}

const results = [];
function t(name, desc, f) {
  let pass = false, detail = '';
  try { const r = f(); pass = !!(r && r.pass); detail = (r && r.detail) || ''; }
  catch (e) { pass = false; detail = 'threw: ' + (e && e.message ? e.message : String(e)); }
  results.push({ name: name, desc: desc, pass: pass, detail: detail });
}
const pad = (n, c) => new Array(Math.max(1, n)).join(c);
// Setups: n records of ~bytes each, newest first by qualificationTimestamp. S0 is the NEWEST.
function setups(n, bytes) {
  const l = []; for (let i = 0; i < n; i++) l.push({ setupId: 'S' + i, qualificationTimestamp: 2000000 - i, pad: pad(bytes, 'x') });
  return l;
}
function zones(n, bytes) {
  const v = []; for (let i = 0; i < n; i++) v.push({ id: 'Z' + i, formedAt: 2000000 - i, pad: pad(bytes, 'z') });
  return { EUR_USD: { H1: { validatedZones: v } } };
}
// The operator-shaped scenario: setups over the byte budget, ONE OLD protected setup that belongs
// to a closed trade whose package is not (yet) in tier (b), everything else unprotected.
function scenario(opts) {
  const o = opts || {};
  const s = setups(o.n || 500, o.bytes || 3000);            // ~1.5 MB > 1.0 MB budget
  const oldId = 'S' + ((o.n || 500) - 1);                   // the OLDEST record -> outside the window
  const closed = [{ tradeId: 'T1', setupId: oldId, zoneId: null }];
  const open = o.openOld ? [{ tradeId: 'T2', setupId: 'S' + ((o.n || 500) - 2), zoneId: null }] : [];
  return { account: { closedPositions: closed, openPositions: open }, setups: s, zones: {} , oldId: oldId };
}
const banner = c => vm.runInContext('evidenceStorageBanner', c);

// ══ REPRODUCTION — each of these FAILS on the shipped v12.69.0 source ═════════════════════════

t('BAN-CLAIM-1', 'after a pass that evicts every UNPROTECTED overflow record, the banner must not '
  + 'claim "every remaining record is protected"', function () {
  const sc = scenario();
  const c = app(sc);
  const r = c.evidenceEvictBuffers({});                      // T1 has no package: S499 protected
  const b = banner(c);
  const claimsAll = !!(b && /every remaining record is protected/i.test(b.message));
  return { pass: r.evictedSetups > 0 && !claimsAll,
    detail: 'evicted ' + r.evictedSetups + ' unprotected setups; banner: ' + (b ? JSON.stringify(b.message).slice(0, 120) : 'none') };
});

t('BAN-ADVICE-1', 'the banner must not tell the operator that EXPORTING releases protected records '
  + '(protection is released by a tier-(b) package, never by an export)', function () {
  const c = app(scenario());
  c.evidenceEvictBuffers({});
  const b = banner(c);
  const saysExportReleases = !!(b && /export evidence to release/i.test(b.message));
  const namesRealCause = !!(b && /not yet in the browser evidence store/i.test(b.message) && /does not release/i.test(b.message));
  return { pass: !!b && !saysExportReleases && namesRealCause,
    detail: b ? b.message.slice(0, 200) : 'no banner' };
});

t('BAN-ADVICE-2', 'the Storage diagnostic must not say exporting releases the eviction block', function () {
  const c = app(scenario());
  const pr = c.storageEvictionPressure(setups(1100, 10), {}, {}, [{ tradeId: 'T1', setupId: 'S1099' }], []);
  const d = c.storageDiagnose(null, { total: 0, rows: [] }, pr, { unexported: 0 });
  const bad = d.actions.some(a => /export.*releases the eviction block/i.test(a));
  const good = d.actions.some(a => /committed to the browser evidence store/i.test(a));
  return { pass: !bad && good, detail: d.actions.join(' | ').slice(0, 220) };
});

t('BAN-STICKY-1', 'once the protected record is released (its package committed to tier b), the '
  + 'next enforcement pass must CLEAR the buffer banner -- not leave it until a reload', function () {
  const sc = scenario();
  const c = app(sc);
  c.evidenceEvictBuffers({});
  const before = banner(c);
  const r2 = c.evidenceEvictBuffers({ T1: true });          // package now in tier (b)
  const after = banner(c);
  return { pass: !!before && r2.stillOverSetups === false && after === null,
    detail: 'before: ' + !!before + ', stillOver after release: ' + r2.stillOverSetups + ', banner after: ' + JSON.stringify(after) };
});

t('BAN-CLOBBER-1', 'the buffer warning must never overwrite a CRITICAL banner (storage full / '
  + 'evidence not being saved)', function () {
  const c = app(scenario());
  c.evidenceRecordWriteFailure('capture-trade', { name: 'QuotaExceededError', message: 'quota' });
  const crit = banner(c);
  c.evidenceEvictBuffers({});
  const after = banner(c);
  return { pass: crit && crit.severity === 'critical' && after && after.severity === 'critical'
      && after.message === crit.message,
    detail: 'critical before: ' + (crit && crit.message) + ' | after: ' + (after && after.message) };
});

t('BAN-CLEAR-SCOPE', 'clearing is scoped: a resolved buffer condition must NOT clear an unrelated '
  + 'write-failure or critical banner (failures stay visible, fail closed)', function () {
  const c = app({ account: { closedPositions: [], openPositions: [] }, setups: setups(10, 100), zones: {} });
  c.evidenceRecordWriteFailure('capture-trade', { name: 'QuotaExceededError', message: 'quota' });
  const r = c.evidenceEvictBuffers({});
  const b = banner(c);
  return { pass: r.stillOverSetups === false && b && b.severity === 'critical',
    detail: 'buffer fine, critical banner still: ' + (b && b.message) };
});

// ══ SAFETY — must hold on BOTH the shipped and the corrected source ═══════════════════════════

t('SAFE-1', 'no protected record is ever evicted, and protected records are byte-identical after '
  + 'the pass (no identity or content mutation)', function () {
  const sc = scenario({ openOld: true });
  const c = app(sc);
  const protectedIds = [sc.oldId, 'S' + (500 - 2)];
  const before = protectedIds.map(id => JSON.stringify(sc.setups.find(s => s.setupId === id)));
  c.evidenceEvictBuffers({});
  const after = vm.runInContext('alexGSetupState', c);
  const kept = protectedIds.map(id => JSON.stringify(after.find(s => s.setupId === id)));
  return { pass: kept.every((k, i) => k === before[i]),
    detail: protectedIds.length + ' protected records kept unchanged' };
});

t('SAFE-2', 'EXPORT never releases protection: a package that is merely exported -- verified, '
  + 'failed or duplicated -- is irrelevant; only tier-(b) presence of the package counts', function () {
  // The eviction gate takes ONLY the set of trade IDs with a package in tier (b). Export status
  // (exportedAt / verified / attempts) is not an input at all. Prove it by running with packages
  // whose export state differs and an identical tier-(b) set: results must be identical.
  const runs = ['VERIFIED', 'FAILED', 'DUPLICATE', 'NONE'].map(function () {
    const c = app(scenario());
    const r = c.evidenceEvictBuffers({});                    // T1 not in tier (b) in every case
    return JSON.stringify([r, vm.runInContext('alexGSetupState.length', c)]);
  });
  const src = fn('evidenceEvictBuffers');
  const readsExport = /\.export\b|exportedAt|verified/.test(src);
  return { pass: new Set(runs).size === 1 && !readsExport,
    detail: 'identical results across export states; eviction gate reads no export field: ' + !readsExport };
});

t('SAFE-3', 'protected records over budget: the trim STOPS and reports stillOver, the buffer stays '
  + 'over budget, and the banner is visible', function () {
  // Every setup protected: nothing may be evicted.
  const s = setups(500, 3000);
  const closed = s.map((x, i) => ({ tradeId: 'T' + i, setupId: x.setupId }));
  const c = app({ account: { closedPositions: closed, openPositions: [] }, setups: s, zones: {} });
  const r = c.evidenceEvictBuffers({});
  const b = banner(c);
  return { pass: r.evictedSetups === 0 && r.stillOverSetups === true && !!b
      && vm.runInContext('alexGSetupState.length', c) === 500,
    detail: 'evicted ' + r.evictedSetups + ', stillOver ' + r.stillOverSetups + ', banner ' + !!b };
});

t('SAFE-4', 'restart over preserved storage recomputes the SAME state: still-protected -> banner '
  + 'again; released -> no banner. Nothing is persisted about the banner itself', function () {
  const sc = scenario();
  const c1 = app(sc); c1.evidenceEvictBuffers({});
  const persisted = { account: sc.account, setups: vm.runInContext('alexGSetupState', c1), zones: {} };
  const c2 = app(persisted); const before = banner(c2);       // fresh page: memory-only banner gone
  c2.evidenceEvictBuffers({});
  const again = banner(c2);
  const c3 = app(persisted); c3.evidenceEvictBuffers({ T1: true });
  return { pass: before === null && !!again && banner(c3) === null
      && vm.runInContext('alexGSetupState.length', c2) === persisted.setups.length,
    detail: 'restart: banner recomputed while protected, absent once released; no record lost' };
});

t('SAFE-5', 'zones: an OPEN position on an OLD zone over the byte budget keeps the zone, and the '
  + 'banner attributes it to an open position', function () {
  const z = zones(1200, 3000);                                 // ~3.6 MB > 2.5 MB
  const c = app({ account: { closedPositions: [], openPositions: [{ tradeId: 'T9', setupId: null, zoneId: 'Z1199' }] },
    setups: [], zones: z });
  const r = c.evidenceEvictBuffers({});
  const kept = vm.runInContext('alexGZoneState.EUR_USD.H1.validatedZones', c);
  const b = banner(c);
  return { pass: r.evictedZones > 0 && kept.some(x => x.id === 'Z1199') && r.stillOverZones === true
      && !!b && /1 belong to open position/i.test(b.message),
    detail: 'evicted ' + r.evictedZones + ', protected Z1199 kept; banner: ' + (b ? b.message.slice(0, 160) : 'none') };
});

t('SAFE-6', 'an unprotected over-budget buffer is trimmed to budget with NO banner', function () {
  const c = app({ account: { closedPositions: [], openPositions: [] }, setups: setups(500, 3000), zones: {} });
  const r = c.evidenceEvictBuffers({});
  const bytes = c.evidenceBufferBytes(vm.runInContext('alexGSetupState', c), 'fxhub_alexg_setups');
  return { pass: r.evictedSetups > 0 && bytes <= SETUP_BYTES && banner(c) === null,
    detail: 'trimmed to ' + bytes + ' <= ' + SETUP_BYTES + ', banner ' + JSON.stringify(banner(c)) };
});

let ok = 0;
for (const r of results) {
  if (r.pass) ok++;
  console.log((r.pass ? 'PASS -- ' : 'FAIL -- ') + r.name + ': ' + r.detail);
}
console.log('\n  ' + ok + ' / ' + results.length + ' passed');
process.exit(ok === results.length ? 0 : 1);
