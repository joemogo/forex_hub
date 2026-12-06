// MOGO evidence-buffer banner: READ-ONLY live diagnostic (MOGO_EVIDENCE_STORAGE_REPAIR.md §8).
//
// Paste ONCE into the DevTools console of the MOGO tab (context "top").
// - It WRITES NOTHING: no localStorage or IndexedDB write, no eviction, no export, no banner change.
//   The app's trim functions run on DEEP COPIES; the zone trimmer mutates its input, so it never
//   sees live state.
// - It reads in-memory ALEX state, the IndexedDB package list (read transaction) and the
//   in-memory write-failure log.
// - It prints one JSON block. Copy that block back.
(async function () {
  const TAG = 'EVIDENCE-BUFFER-DIAG: ';
  const need = ['evidenceListPackages', 'evidenceBufferByteState', 'evidenceTrimSetupsToBudget', 'evidenceTrimZonesToBudget'];
  for (const f of need) if (typeof window[f] !== 'function') { console.error(TAG + 'REFUSED: app function missing: ' + f); return; }
  const clone = v => JSON.parse(JSON.stringify(v));
  const before = JSON.stringify([alexGSetupState, alexGZoneState, alexGAccount]).length;
  const open = (alexGAccount && alexGAccount.openPositions) || [], closed = (alexGAccount && alexGAccount.closedPositions) || [];
  let pkgs = [], pkgErr = null;
  try { pkgs = await evidenceListPackages(); } catch (e) { pkgErr = String(e && e.message || e); }
  const persisted = {}; pkgs.forEach(p => { if (p && p.sourceTradeId != null) persisted[String(p.sourceTradeId)] = true; });
  const bs = {}, bz = {}, why = {};
  open.forEach(p => { if (p.setupId != null) { bs[p.setupId] = 1; why['S:' + p.setupId] = 'OPEN:' + p.tradeId; }
                      if (p.zoneId != null) { bz[p.zoneId] = 1; why['Z:' + p.zoneId] = 'OPEN:' + p.tradeId; } });
  const unpackaged = [];
  closed.forEach(p => { if (!p || p.tradeId == null || persisted[String(p.tradeId)]) return;
    unpackaged.push({ tradeId: p.tradeId, pair: p.pair, closedAt: p.closedAt || p.exitTime || null });
    if (p.setupId != null) { bs[p.setupId] = 1; why['S:' + p.setupId] = 'CLOSED_NO_PACKAGE:' + p.tradeId; }
    if (p.zoneId != null) { bz[p.zoneId] = 1; why['Z:' + p.zoneId] = 'CLOSED_NO_PACKAGE:' + p.tradeId; } });
  // Dry-run the trims on copies; a record kept beyond budget is "protected-over".
  const rs = evidenceTrimSetupsToBudget(clone(alexGSetupState || []), bs);
  const rz = evidenceTrimZonesToBudget(clone(alexGZoneState || {}), bz);
  const overS = [], overZ = [];
  // Re-derive which protected records sit outside the budget window (works on the unfixed 12.69.0 trimmers too).
  (alexGSetupState || []).forEach(s => { if (s && bs[s.setupId]) overS.push(s.setupId); });
  Object.keys(alexGZoneState || {}).forEach(pr => Object.keys(alexGZoneState[pr] || {}).forEach(tf =>
    ((alexGZoneState[pr][tf] || {}).validatedZones || []).forEach(z => { if (z && bz[z.id]) overZ.push(z.id); })));
  const fails = (typeof evidenceWriteFailures !== 'undefined' ? evidenceWriteFailures : []);
  const kinds = {}; fails.forEach(f => { kinds[f.kind] = (kinds[f.kind] || 0) + 1; });
  const out = {
    appVersion: typeof APP_VERSION !== 'undefined' ? APP_VERSION : null, at: new Date().toISOString(),
    banner: typeof evidenceStorageBanner !== 'undefined' ? evidenceStorageBanner : null,
    dbUnavailable: typeof evidenceDbUnavailableReason !== 'undefined' ? evidenceDbUnavailableReason : null,
    writeFailures: { count: fails.length, byKind: kinds, latest: fails.slice(0, 5).map(f => ({ at: f.at, context: f.context, kind: f.kind, message: String(f.message).slice(0, 120) })) },
    byteState: evidenceBufferByteState(),
    packages: { count: pkgs.length, listError: pkgErr, unexported: typeof evidenceUnexportedCount !== 'undefined' ? evidenceUnexportedCount : null,
      attemptedUnverified: typeof evidenceAttemptedUnverifiedCount !== 'undefined' ? evidenceAttemptedUnverifiedCount : null },
    positions: { open: open.length, closed: closed.length, closedWithoutPackage: unpackaged.length, closedWithoutPackageList: unpackaged.slice(0, 20) },
    dryRunTrim: { setups: { wouldEvict: rs.evicted, protectedSkipped: rs.skipped, stillOver: rs.stillOver },
                  zones: { wouldEvict: rz.evicted, protectedSkipped: rz.skipped, stillOver: rz.stillOver } },
    protectedRecords: { setups: overS.map(id => ({ id, why: why['S:' + id] })), zones: overZ.map(id => ({ id, why: why['Z:' + id] })) }
  };
  const after = JSON.stringify([alexGSetupState, alexGZoneState, alexGAccount]).length;
  out.readOnlyCheck = before === after ? 'LIVE STATE UNCHANGED' : 'WARNING: live state size changed during the run';
  console.log(TAG + 'RESULT\n' + JSON.stringify(out, null, 1));
})();
