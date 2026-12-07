#!/usr/bin/env node
// RUN_ALL_EXEC: node tests/run_market_data_reliability_tests.js
'use strict';
// ══════════════════════════════════════════════════════════════════════════════════════════════
// MARKET-DATA RELIABILITY (2026-12-06): OANDA failure modes, request time bounds, sweep status.
//
// Operator report: Chrome showed repeated OANDA PRACTICE candle-request failures -- HTTP 504,
// net::ERR_FAILED and CORS errors. These fixtures drive the REAL acquisition functions extracted
// from index.html through a scripted globalThis.fetch. No network, no browser, no storage, no
// paper trade; collaborators of scanAll and the ALEX poll guard are stubbed, the functions under
// test are not.
//
//   MD-*      failure classification and fail-closed behaviour (pass on 12.69.1; regression guard)
//   HANG-*    REPRODUCTION: a request that never settles holds the ALEX poll guard forever and
//             never returns to its caller (fail on 12.69.1)
//   STATUS-*  REPRODUCTION: a sweep in which every request failed still shows a green dot and a
//             bare time in the header (fail on 12.69.1)
//   SAFE-*    the timeout changes nothing else: same URL/headers, no leaked timer, JXA fallback
//   LATE-*, NOABORT-*  the bound holds without AbortController / when fetch ignores the signal, and a
//             response arriving after expiry is never read (no state change, no double processing)
//   EXIT-*    the REAL ALEX exit monitor resumes after a timed-out tick; provenance stays truthful
//   SWEEP-*   REAL scanPair + scanAll under partial failure: only COMPLETE pairs count as evaluated
// ══════════════════════════════════════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(process.env.MOGO_INDEX || path.join(ROOT, 'index.html'), 'utf8');

function fn(name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(SRC);
  if (!m) return null;
  const open = SRC.indexOf('{', m.index);
  let d = 0, i = open;
  for (; i < SRC.length; i++) {
    if (SRC[i] === '{') d++;
    else if (SRC[i] === '}') { d--; if (d === 0) break; }
  }
  return SRC.slice(m.index, i + 1);
}
function constStmt(name) {
  const m = new RegExp('const ' + name + '\\s*=').exec(SRC);
  if (!m) return null;
  // up to the terminating ';' at bracket depth 0
  let d = 0, i = m.index + m[0].length;
  for (; i < SRC.length; i++) {
    const ch = SRC[i];
    if (ch === '(' || ch === '{' || ch === '[') d++;
    else if (ch === ')' || ch === '}' || ch === ']') d--;
    else if (ch === ';' && d === 0) break;
  }
  return 'var ' + SRC.slice(m.index + 6, i + 1);
}

// ── fake timers: nothing fires until the fixture advances the clock ──
function makeTimers() {
  let now = 0, id = 0; const q = new Map();
  return {
    setTimeout: function (f, ms) { const k = ++id; q.set(k, { at: now + (ms || 0), f }); return k; },
    clearTimeout: function (k) { q.delete(k); },
    armed: function () { return q.size; },
    advance: async function (ms) {
      for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
      now += ms;
      for (const [k, t] of [...q.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && q.has(k)) { q.delete(k); t.f(); }
      }
      for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
    }
  };
}

// ── OANDA-shaped responses ──
function candles(n, opts) {
  opts = opts || {};
  const out = []; const t0 = Date.UTC(2026, 10, 2, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const p = 1.1 + i * 0.0001;
    out.push({ time: new Date(t0 + i * 3600e3).toISOString(), complete: i < n - 1 || !!opts.lastComplete,
      mid: { o: String(p), h: String(p + 0.0005), l: String(p - 0.0005), c: String(p + 0.0001) } });
  }
  return out;
}
function respond(status, body) {
  return { ok: status >= 200 && status < 300, status: status,
    json: function () { return Promise.resolve(JSON.parse(JSON.stringify(body))); } };
}
const pricing = { prices: [{ bids: [{ price: '1.10000' }], asks: [{ price: '1.10020' }] }] };

function makeApp(opts) {
  opts = opts || {};
  const timers = makeTimers();
  const calls = [];
  const ctx = {
    console, JSON, Math, Object, Array, String, Number, Date, Promise, Error, TypeError, Set, Map,
    isFinite, parseFloat, encodeURIComponent,
    AbortController: opts.noAbortController ? undefined : AbortController,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    cfg: { env: 'practice', key: 'TEST-KEY', accountId: '101-TEST' },
  };
  ctx.fetch = function (url, init) { calls.push({ url, init }); return ctx.router(url, init); };
  ctx.router = function () { return Promise.resolve(respond(200, {})); };
  ctx.window = ctx;
  vm.createContext(ctx);
  const consts = ['MARKET_DATA_COMPLETENESS', 'MARKET_DATA_MIN_USABLE_CANDLES', 'MARKET_DATA_INTEGRITY',
    'MARKET_DATA_TRANSPORT', 'OANDA_REQUEST_TIMEOUT_MS', 'ALEXG_LIVE_CANDLE_DURATION_MS'];
  consts.forEach(function (c) { const s = constStmt(c); if (s) vm.runInContext(s, ctx); });
  ['apiBase', 'marketDataAttachCompleteness', 'marketDataClassify', 'marketDataCandleIntegrity',
   'marketDataNormalizeIdentity', 'marketDataIdentityOutcome', 'marketDataCompletenessOf', 'oandaFetch',
   'fetchCandlesDiagnosed', 'fetchCandles', 'fetchPrice', 'fetchBidAsk', 'fetchCandlesRange',
   'alexGFetchExecutableCandles', 'alexGLivePollTickGuarded', 'scanAll', 'scanPair',
   'alexGReconstructExitFromCandles', 'alexGCheckLivePositions']
    .forEach(function (n) { const s = fn(n); if (s) vm.runInContext(s, ctx); });
  return { ctx, timers, calls };
}
// A pending-state probe: resolves to 'PENDING' if p has not settled after the microtask queue drains.
async function settledOrPending(p) {
  let state = 'PENDING', value;
  p.then(function (v) { state = 'RESOLVED'; value = v; }, function (e) { state = 'REJECTED'; value = e; });
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
  return { state, value };
}

const results = [];
async function fixture(name, f) {
  try { const detail = await f(); results.push({ name, pass: true, detail: detail || '' }); }
  catch (e) { results.push({ name, pass: false, detail: (e && e.message) || String(e) }); }
}
function check(cond, msg) { if (!cond) throw new Error(msg); }

(async function main() {
  // ══ MD: classification and fail-closed behaviour ══
  await fixture('MD-FRESH', async function () {
    const { ctx } = makeApp();
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: candles(220) }));
    const r = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(r.candles && r.candles.completenessState === 'COMPLETE', 'fresh 220-bar response not COMPLETE');
    check(r.diagnostics.transportOutcome === 'OK', 'transport not OK');
    return 'COMPLETE, ' + r.candles.length + ' closed bars, identityVerified=' + r.candles.identityVerified;
  });
  await fixture('MD-504', async function () {
    const { ctx } = makeApp();
    ctx.router = () => Promise.resolve(respond(504, { errorMessage: 'Gateway Timeout' }));
    const r = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(r.candles === null, 'a 504 produced candles');
    check(r.diagnostics.transportOutcome === 'HTTP_ERROR' && r.diagnostics.httpStatus === 504, 'a 504 was not named');
    check((await ctx.fetchBidAsk('EUR_USD')) === null && (await ctx.fetchPrice('EUR_USD')) === null, 'a 504 produced a price');
    return 'candles null, HTTP_ERROR 504; bid/ask and price null';
  });
  await fixture('MD-CORS-NETWORK', async function () {
    // What a browser hands to script for a CORS rejection, net::ERR_FAILED, or an edge 504 that
    // carries no Access-Control-Allow-Origin header: a TypeError with no status.
    const { ctx } = makeApp();
    ctx.router = () => Promise.reject(new TypeError('Failed to fetch'));
    const r = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(r.candles === null && r.diagnostics.transportOutcome === 'NETWORK_ERROR' && r.diagnostics.httpStatus === null,
      'network/CORS rejection not classified NETWORK_ERROR');
    check((await ctx.fetchBidAsk('EUR_USD')) === null, 'network rejection produced a bid/ask');
    return 'NETWORK_ERROR, httpStatus null (the 504 behind a CORS-blocked response is invisible to script)';
  });
  await fixture('MD-AUTH', async function () {
    const { ctx } = makeApp();
    ctx.router = () => Promise.resolve(respond(401, { errorMessage: 'Insufficient authorization' }));
    const r = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(r.candles === null && r.diagnostics.httpStatus === 401, '401 not surfaced');
    return 'candles null, HTTP_ERROR 401';
  });
  await fixture('MD-INCOMPLETE', async function () {
    const { ctx } = makeApp();
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: candles(100) }));
    const r = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(r.candles.completenessState === 'PARTIAL', 'short response not PARTIAL');
    check(r.candles.every(c => c.t.getTime() < Date.UTC(2026, 10, 2) + 99 * 3600e3), 'the forming bar was kept');
    return 'PARTIAL (evaluation suppressed); forming bar dropped';
  });
  await fixture('MD-DUP-ORDER', async function () {
    const { ctx } = makeApp();
    const dup = candles(220); dup[150] = dup[149];
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: dup }));
    const a = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    const rev = candles(220).reverse();
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: rev }));
    const b = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(a.candles.completenessState === 'UNAVAILABLE' && b.candles.completenessState === 'UNAVAILABLE', 'dup/reversed series evaluable');
    return 'duplicate -> ' + a.candles.integrityOutcome + ', reversed -> ' + b.candles.integrityOutcome;
  });
  await fixture('MD-RECOVERY', async function () {
    const { ctx } = makeApp();
    ctx.router = () => Promise.reject(new TypeError('Failed to fetch'));
    const a = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: candles(220) }));
    const b = await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    check(a.candles === null && b.candles.completenessState === 'COMPLETE', 'no recovery on the next request');
    return 'failure then COMPLETE on the next request; no sticky failure state';
  });

  // ══ HANG: reproduction ══
  await fixture('HANG-1', async function () {
    const { ctx, timers } = makeApp();
    ctx.router = () => new Promise(function () {});               // stalled: never answers
    const p = ctx.fetchBidAsk('EUR_USD');
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value === null, 'a stalled bid/ask request is still ' + s.state + ' after 31 s');
    return 'stalled request ends as null after the time bound';
  });
  await fixture('HANG-2', async function () {
    const { ctx, timers } = makeApp();
    vm.runInContext('var alexGPollInFlight=false, alexGPollOverlapTotal=0, alexGAutoTrading={enabled:true},' +
      'ALEXG_LIVE_PAIRS=["EUR_USD"], __obs=[], __ticks=0;' +
      'function generateDecisionEventId(){ return "SCAN-x"; }' +
      'function evidenceRecordForwardObservations(o){ __obs.push(o.poll.outcome); }' +
      // the shape of the real tick: the exit monitor awaits a bid/ask for an open position
      'async function alexGLivePollTick(){ __ticks++; await fetchBidAsk("EUR_USD"); }', ctx);
    let stalled = true;
    ctx.router = () => stalled ? new Promise(function () {}) : Promise.resolve(respond(200, pricing));
    ctx.alexGLivePollTickGuarded();                               // tick 1: its request stalls
    await timers.advance(60000);
    stalled = false;                                              // connectivity returns
    await ctx.alexGLivePollTickGuarded();                         // tick 2, one minute later
    await timers.advance(60000);
    await ctx.alexGLivePollTickGuarded();                         // tick 3
    const skipped = vm.runInContext('__obs.filter(function(o){return o==="SKIPPED_POLL_IN_FLIGHT";}).length', ctx);
    const ticks = vm.runInContext('__ticks', ctx);
    check(skipped === 0 && ticks === 3, 'stalled request held the poll guard: ' + skipped + ' tick(s) skipped, ' +
      ticks + ' ran (exit monitoring stops until reload)');
    return 'guard released by the time bound; ticks 2 and 3 ran after connectivity returned';
  });
  await fixture('HANG-BODY', async function () {
    const { ctx, timers } = makeApp();
    ctx.router = function (url, init) {
      return Promise.resolve({ ok: true, status: 200, json: function () {
        return new Promise(function (res, rej) {
          if (init && init.signal) init.signal.addEventListener('abort', function () { rej(new Error('aborted')); });
        });
      } });
    };
    const p = ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value.candles === null && s.value.diagnostics.transportOutcome === 'NETWORK_ERROR',
      'a stalled response body is still ' + s.state);
    return 'stalled body ends as NETWORK_ERROR after the time bound';
  });

  await fixture('HANG-SCAN', async function () {
    // scanPair awaits candles AND price together; either one stalling stalls the JVM sweep
    const { ctx, timers } = makeApp();
    ctx.router = () => new Promise(function () {});
    const p = Promise.all([ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220), ctx.fetchPrice('EUR_USD')]);
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value[0].candles === null && s.value[0].diagnostics.transportOutcome === 'NETWORK_ERROR' &&
      s.value[1] == null, 'a stalled scanner request pair is still ' + s.state);
    return 'stalled candles + price end as NETWORK_ERROR / null (pair suppressed, sweep continues)';
  });
  await fixture('HANG-EXIT', async function () {
    // the exit monitor's history window (M1 bid/ask) -- a stall here also sits inside the poll guard
    const { ctx, timers } = makeApp();
    ctx.router = () => new Promise(function () {});
    const p = ctx.alexGFetchExecutableCandles('EUR_USD', Date.UTC(2026, 10, 2), Date.UTC(2026, 10, 2, 1));
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value === null, 'a stalled exit-history request is still ' + s.state);
    return 'stalled exit-history request ends as null (no exit decided on it; retried next tick)';
  });
  await fixture('HANG-RANGE', async function () {
    // the paginated fetch behind ALEX evaluation (fetchAlexGReplayDatasets)
    const { ctx, timers } = makeApp();
    ctx.router = () => new Promise(function () {});
    const p = ctx.fetchCandlesRange('EUR_USD', 'H1', 500);
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value && s.value.completenessState === 'UNAVAILABLE' &&
      s.value.paginationTerminationReason === 'NETWORK_ERROR', 'a stalled paginated request is still ' + s.state);
    return 'stalled paginated request ends UNAVAILABLE / NETWORK_ERROR';
  });

  // ══ STATUS: reproduction ══
  async function sweep(states) {
    const { ctx } = makeApp();
    const el = {};
    function node(id) {
      if (!el[id]) { const cls = new Set(id === 'liveDot' ? ['live-dot', 'off'] : []);
        el[id] = { textContent: '', classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) } }; }
      return el[id];
    }
    ctx.document = { getElementById: node };
    ctx.__states = states;
    vm.runInContext('var ALL_PAIRS=Object.keys(__states), __jvmSweepToken=0, __jvmCurrentScanId=null,' +
      '__jvmLastCompletedSweep=0, pairData={}, ALERT_THRESHOLD=70, activePair="EUR_USD", autoTrading={enabled:false};' +
      'function generateDecisionEventId(){ return "SCAN-y"; } function emitDecisionEvent(){}' +
      'function scanPair(p,tok,res){ pairData[p]={conf:null}; res[p]=__states[p]; }' +
      'function recordPaperEngineError(){} function renderPairList(){} function updateSessionBadge(){}' +
      'function renderScan(){} function renderMarketDataCompletenessDiagnostics(){} function dashboardIsVisible(){return false;}' +
      'function renderDashboard(){} function checkPaperPositions(){} async function checkAutoTrades(){}' +
      'async function runManualReviewScan(){} function evidenceRecordForwardObservations(){}', ctx);
    await ctx.scanAll();
    return { text: node('scanStatus').textContent, dotOff: node('liveDot').classList.contains('off') };
  }
  const ALL = n => { const o = {}; for (let i = 0; i < 35; i++) o['P' + i] = n(i); return o; };
  await fixture('STATUS-1', async function () {
    const s = await sweep(ALL(() => 'UNAVAILABLE'));
    check(s.dotOff && /NO MARKET DATA \(0\/35\)/.test(s.text),
      'every request failed, yet the header shows dot ' + (s.dotOff ? 'off' : 'GREEN') + ' and "' + s.text + '"');
    return '"' + s.text + '", dot off';
  });
  await fixture('STATUS-2', async function () {
    const s = await sweep(ALL(i => i < 20 ? 'COMPLETE' : 'UNAVAILABLE'));
    check(!s.dotOff && /market data 20\/35/.test(s.text), 'partial coverage not stated: "' + s.text + '"');
    return '"' + s.text + '", dot on';
  });
  await fixture('STATUS-3', async function () {
    const s = await sweep(ALL(() => 'COMPLETE'));
    check(!s.dotOff && /^[^·]+$/.test(s.text), 'a healthy sweep changed its display: "' + s.text + '"');
    return 'healthy sweep unchanged: "' + s.text + '", dot on (off-hours data is still COMPLETE data)';
  });

  // ══ LATE / NOABORT: the bound without cancellation; late responses have no consumer ══
  await fixture('NOABORT-HANG', async function () {
    // no AbortController AND a fetch that would ignore cancellation anyway
    const { ctx, timers } = makeApp({ noAbortController: true });
    ctx.router = () => new Promise(function () {});
    const p = ctx.fetchBidAsk('EUR_USD');
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value === null, 'without AbortController a stalled request is still ' + s.state);
    return 'no AbortController: stalled request still released as null at the bound';
  });
  await fixture('HANG-BODY-NOABORT', async function () {
    // headers arrive, the body never does, and nothing can cancel it
    const { ctx, timers } = makeApp({ noAbortController: true });
    ctx.router = () => Promise.resolve({ ok: true, status: 200, json: () => new Promise(function () {}) });
    const p = ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    await timers.advance(31000);
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value.candles === null && s.value.diagnostics.transportOutcome === 'NETWORK_ERROR',
      'without cancellation a stalled body is still ' + s.state);
    return 'no AbortController: stalled body released as NETWORK_ERROR at the bound';
  });
  await fixture('LATE-1', async function () {
    const { ctx, timers } = makeApp();
    let late, reads = 0;
    ctx.router = () => new Promise(function (r) { late = () => r({ ok: true, status: 200,
      json: function () { reads++; return Promise.resolve(pricing); } }); });   // ignores the signal
    const p = ctx.fetchBidAsk('EUR_USD');
    await timers.advance(31000);
    const s0 = await settledOrPending(p);
    check(s0.state === 'RESOLVED', 'the caller is still ' + s0.state + ' at the bound');
    const v = s0.value;
    late();                                                       // the answer arrives after expiry
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
    check(v === null && reads === 0, 'late response was consumed: value=' + JSON.stringify(v) + ' bodyReads=' + reads);
    return 'caller got null at the bound; the late response was never read';
  });

  // ══ EXIT: the real exit monitor across a timed-out tick ══
  async function exitScenario(noAbort) {
    const { ctx, timers } = makeApp({ noAbortController: noAbort });
    const now = Date.now(), t0 = now - 3 * 3600e3;
    const closes = [];
    ctx.ALEXG_LIVE_CANDLE_DURATION_MS = ctx.ALEXG_LIVE_CANDLE_DURATION_MS || 60000;
    Object.assign(ctx, {
      pipSize: () => 0.0001, openPositionGeometryQuarantined: () => false,
      saveAlexG() {}, saveAlexGRest() {}, renderAlexGLivePanel() {}, recordAlexGEngineError() {},
      alexGUpdatePositionExcursionAndCheckExit: () => ({ hitStop: false, hitTarget: false, exitVal: null }),
      alexGAccount: { balance: 10000, closedPositions: [], openPositions: [{ tradeId: 'T1', pair: 'EUR_USD', timeframe: 'H1',
        direction: 'buy', entry: 1.1, stop: 1.095, target: 1.11, plannedRR: 2, openedAt: new Date(t0).toISOString(),
        lastExitCheckTimestamp: t0, mfePips: 0, maePips: 0, mfeR: 0, maeR: 0, positionSize: 0.2, pipValue: 10 }] },
      alexGCloseLivePosition(tradeId, result, exitPrice, ba, meta) {     // PROTECTED: stubbed, args recorded
        closes.push({ tradeId, result, exitPrice, meta });
        ctx.alexGAccount.openPositions = ctx.alexGAccount.openPositions.filter(p => p.tradeId !== tradeId);
      }
    });
    function m1(bars) {   // OANDA M1 bid/ask shape
      return { instrument: 'EUR_USD', granularity: 'M1', candles: bars.map(b => ({ time: new Date(b.t).toISOString(),
        complete: true, bid: { o: String(b.o), h: String(b.h), l: String(b.l), c: String(b.c) },
        ask: { o: String(b.o), h: String(b.h), l: String(b.l), c: String(b.c) } })) };
    }
    const lates = [];
    // phase 1: everything stalls, and the stub ignores cancellation (worst case)
    ctx.router = () => new Promise(function (r) { lates.push(r); });
    const tick1 = ctx.alexGCheckLivePositions('S1');
    await timers.advance(31000);   // exit-history request expires
    await timers.advance(31000);   // then the live bid/ask snapshot request expires
    const s1 = await settledOrPending(tick1);
    const pos = ctx.alexGAccount.openPositions[0];
    const after1 = { settled: s1.state, closes: closes.length, cursor: pos && pos.lastExitCheckTimestamp };
    // phase 2: connectivity returns; one M1 bar 2 h ago traded through the stop
    const stopBar = t0 + 3600e3;
    ctx.router = (url) => Promise.resolve(respond(200, /pricing/.test(url) ? pricing
      : m1([{ t: t0 + 60000, o: 1.1, h: 1.1003, l: 1.0998, c: 1.1001 }, { t: stopBar, o: 1.0960, h: 1.0962, l: 1.0940, c: 1.0945 }])));
    const before2 = Date.now();
    await ctx.alexGCheckLivePositions('S2');
    // phase 3: the stalled phase-1 answers finally arrive -- a TARGET hit, which must not be applied
    lates.forEach(r => r(respond(200, m1([{ t: t0 + 60000, o: 1.1, h: 1.112, l: 1.1, c: 1.111 }]))));
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
    return { after1, closes, stopBar, before2, t0 };
  }
  for (const noAbort of [false, true]) {
    await fixture(noAbort ? 'EXIT-RESUME-NOABORT' : 'EXIT-RESUME', async function () {
      const r = await exitScenario(noAbort);
      check(r.after1.settled === 'RESOLVED', 'the timed-out check never returned (' + r.after1.settled + ')');
      check(r.after1.closes === 0 && r.after1.cursor === r.t0, 'a timed-out check closed or advanced: ' + JSON.stringify(r.after1));
      check(r.closes.length === 1, r.closes.length + ' close(s) -- the late response was processed or nothing resumed');
      const c = r.closes[0];
      check(c.result === 'Loss' && c.exitPrice === 1.095, 'booked ' + c.result + ' @ ' + c.exitPrice + ', expected Loss @ the 1.095 stop');
      check(c.meta.exitDetectionSource === 'historical_candle', 'source ' + c.meta.exitDetectionSource + ' (not a live snapshot, not a broker fill)');
      check(c.meta.exitDetectedAt === r.stopBar + 60000 && c.meta.exitDetectedAt < r.before2,
        'exitDetectedAt ' + c.meta.exitDetectedAt + ' is not the market bar end ' + (r.stopBar + 60000));
      return 'timed-out tick: no close, cursor kept; next tick: ONE close, Loss @ stop, source historical_candle, ' +
        'exitDetectedAt = bar end (market time, ~2 h before detection); late target-hit response ignored';
    });
  }

  // ══ SWEEP: real scanPair + scanAll, mixed outcomes ══
  await fixture('SWEEP-PARTIAL', async function () {
    const { ctx, timers } = makeApp();
    const el = {};
    const node = id => el[id] || (el[id] = (function () { const cls = new Set(id === 'liveDot' ? ['off'] : []);
      return { textContent: '', classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) } }; })());
    ctx.document = { getElementById: node };
    const evaluatedWith = {};
    vm.runInContext('var ALL_PAIRS=["EUR_USD","GBP_USD","USD_JPY","AUD_USD","NZD_USD","USD_CAD"], SWEEP_TIMEFRAME="H1",' +
      '__jvmSweepToken=0, __jvmCurrentScanId=null, __jvmLastCompletedSweep=0, pairData={}, ALERT_THRESHOLD=70,' +
      'activePair="EUR_USD", autoTrading={enabled:false}, firedAlerts=new Set(), __obs=[];' +
      'function generateDecisionEventId(){ return "SCAN-z"; } function emitDecisionEvent(){}' +
      'function recordPaperEngineError(){} function renderPairList(){} function updateSessionBadge(){}' +
      'function renderScan(){} function renderMarketDataCompletenessDiagnostics(){} function dashboardIsVisible(){return false;}' +
      'function renderDashboard(){} function checkPaperPositions(){} async function checkAutoTrades(){}' +
      'async function runManualReviewScan(){} function evidenceRecordForwardObservations(o){ __obs.push(o.poll); }' +
      'function addAlert(){} function getSession(){ return {}; }', ctx);
    // PROTECTED evaluators: stubbed to record exactly what they were handed
    ctx.detectSignals = (c, pair) => { evaluatedWith[pair] = c ? c.length : null; return c ? ['SIG'] : []; };
    ctx.bestConfluence = (c) => ({ total: c ? 10 : 0 });
    const plan = { EUR_USD: 'ok', GBP_USD: 'ok', USD_JPY: '504', AUD_USD: 'stall', NZD_USD: 'cors', USD_CAD: 'ok' };
    const body = pair => ({ instrument: pair, granularity: 'H1', candles: candles(220) });
    const route = (prevOk) => (url) => {
      const pair = (/instruments\/([A-Z_]+)\//.exec(url) || /instruments=([A-Z_]+)/.exec(url))[1];
      const mode = prevOk ? 'ok' : plan[pair];
      if (mode === '504') return Promise.resolve(respond(504, {}));
      if (mode === 'cors') return Promise.reject(new TypeError('Failed to fetch'));
      if (mode === 'stall') return new Promise(function () {});
      return Promise.resolve(respond(200, /pricing/.test(url) ? pricing : body(pair)));
    };
    async function runSweep() {
      const p = ctx.scanAll();
      for (let i = 0; i < 4; i++) await timers.advance(31000);
      const s = await settledOrPending(p);
      check(s.state === 'RESOLVED', 'sweep did not finish: ' + s.state);
    }
    ctx.router = route(true); await runSweep();                   // sweep 1: everything healthy
    const fresh = Object.keys(evaluatedWith).filter(p => evaluatedWith[p] === 219).length;
    ctx.router = route(false); await runSweep();                  // sweep 2: three pairs fail three ways
    const last = vm.runInContext('__obs[__obs.length-1]', ctx);
    const failed = ['USD_JPY', 'AUD_USD', 'NZD_USD'];
    const pd = vm.runInContext('pairData', ctx);
    check(fresh === 6, 'sweep 1 should evaluate all 6 pairs, got ' + fresh);
    check(failed.every(p => evaluatedWith[p] === null), 'a failed pair was evaluated on data: ' + JSON.stringify(evaluatedWith));
    check(failed.every(p => pd[p].evaluationSuppressed && pd[p].signals.length === 0),
      'a failed pair kept signals from the previous sweep');
    check(JSON.stringify(last.instrumentsEvaluated.sort()) === JSON.stringify(['EUR_USD', 'GBP_USD', 'USD_CAD']),
      'ledger counted as evaluated: ' + JSON.stringify(last.instrumentsEvaluated));
    check(last.instrumentsSkipped.filter(x => x.reason === 'MARKET_DATA_UNAVAILABLE').length === 3, 'skips not attributed');
    const txt = node('scanStatus').textContent;
    check(/market data 3\/6/.test(txt) && !node('liveDot').classList.contains('off'), 'header: "' + txt + '"');
    return 'sweep 2: 504, CORS and stalled pairs evaluated on null, previous signals cleared, ledger evaluated=3/6 ' +
      '(skips MARKET_DATA_UNAVAILABLE), header "' + txt.replace(/^.*· /, '') + '"';
  });

  // ══ SAFE: the time bound changes nothing else ══
  await fixture('SAFE-SAME-REQUEST', async function () {
    const { ctx, calls } = makeApp();
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: candles(220) }));
    await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    const c = calls[0];
    check(c.url === 'https://api-fxpractice.oanda.com/v3/instruments/EUR_USD/candles?count=220&granularity=H1&price=M', 'URL changed: ' + c.url);
    check(c.init.headers.Authorization === 'Bearer TEST-KEY' && c.init.headers['Accept-Datetime-Format'] === 'RFC3339', 'headers changed');
    check(Object.keys(c.init).filter(k => k !== 'signal').join() === 'headers', 'extra request options: ' + Object.keys(c.init));
    return 'same practice URL and headers; only an abort signal added';
  });
  await fixture('SAFE-NO-LEAK', async function () {
    const { ctx, timers } = makeApp();
    ctx.router = () => Promise.resolve(respond(200, { instrument: 'EUR_USD', granularity: 'H1', candles: candles(220) }));
    await ctx.fetchCandlesDiagnosed('EUR_USD', 'H1', 220);
    ctx.router = () => Promise.resolve(respond(504, {}));
    await ctx.fetchBidAsk('EUR_USD');
    ctx.router = () => Promise.reject(new TypeError('Failed to fetch'));
    await ctx.fetchPrice('EUR_USD');
    check(timers.armed() === 0, timers.armed() + ' timer(s) left armed after settled requests');
    return 'no timer left armed after success, HTTP error or network error';
  });
  await fixture('SAFE-JXA-FALLBACK', async function () {
    const { ctx, calls } = makeApp({ noAbortController: true });
    ctx.router = () => Promise.resolve(respond(200, pricing));
    const ba = await ctx.fetchBidAsk('EUR_USD');
    check(ba && ba.bid === 1.1 && ba.ask === 1.1002, 'bid/ask wrong without AbortController');
    check(!('signal' in calls[0].init), 'a signal was passed where AbortController does not exist');
    return 'no AbortController: plain fetch, identical result';
  });
  await fixture('SAFE-SLOW-OK', async function () {
    const { ctx, timers } = makeApp();
    let release;
    ctx.router = () => new Promise(r => { release = () => r(respond(200, pricing)); });
    const p = ctx.fetchBidAsk('EUR_USD');
    await timers.advance(29000);
    release();
    const s = await settledOrPending(p);
    check(s.state === 'RESOLVED' && s.value && s.value.bid === 1.1, 'a 29 s response was not accepted');
    return 'a slow (29 s) but answered request is accepted';
  });

  results.forEach(function (r) { console.log((r.pass ? 'PASS -- ' : 'FAIL -- ') + r.name + ': ' + r.detail); });
  const ok = results.filter(r => r.pass).length;
  console.log('\n  ' + ok + ' / ' + results.length + ' passed');
  process.exit(ok === results.length ? 0 : 1);
})().catch(function (e) { console.log('RUNNER ERROR: ' + (e && e.stack || e)); process.exit(1); });
