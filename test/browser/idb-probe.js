/* S6.39 Chrome 实机探针：重点是 IndexedDB（本机 headless Firefox 的 IDB 后台进程
 * 报内部错误，导致冷存储路径与 S6.38 多标签页协调一直只有 fake-IDB 覆盖）。
 * 由 test/browser/chrome-run.html 加载，结果 POST 回 test/browser/serve.js。
 * 返回 JSON 字符串。 */
return (async function () {
  var out = { step: 'init' };
  function post(name, payload) {
    try { return fetch('/' + name, { method: 'POST', body: typeof payload === 'string' ? payload : JSON.stringify(payload) }); }
    catch (e) { return Promise.resolve(); }
  }
  try {
    /* ---- 0) 原始 IndexedDB 是否可用 ---- */
    out.step = 'idb-raw';
    out.hasIDB = typeof indexedDB !== 'undefined';
    if (!out.hasIDB) { out.fatal = 'no indexedDB'; return JSON.stringify(out); }
    var rawOk = await new Promise(function (res) {
      var to = setTimeout(function () { res('timeout-8s'); }, 8000);
      try {
        var rq = indexedDB.open('__rs_probe__', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
        rq.onsuccess = function () {
          clearTimeout(to);
          try { rq.result.close(); } catch (e) { }
          try { indexedDB.deleteDatabase('__rs_probe__'); } catch (e) { }
          res('ok');
        };
        rq.onerror = function () { clearTimeout(to); res('error:' + (rq.error && rq.error.name)); };
        rq.onblocked = function () { clearTimeout(to); res('blocked'); };
      } catch (e) { clearTimeout(to); res('throw:' + e.message); }
    });
    out.rawIDB = rawOk;

    /* ---- 1) 存储层：真实 IDB 下写块 / 读块 ---- */
    out.step = 'store-block';
    var sheet = CS();
    if (!sheet) {
      out.fatal = 'sheets 未就绪（应用没初始化）—— 后续探针无意义';
      await post('chrome-idb-probe', out);
      return JSON.stringify(out);
    }
    var nameBefore = sheet.name;
    sheet.name = 'IDB探针';
    for (var r = 0; r < 300; r++) for (var c = 0; c < 4; c++) {
      var o = ensureCell(r, c); o.f = ''; o.v = 'p' + r + '_' + c;
    }
    sheet._store.compact();
    out.cellsBefore = typeof countCells === 'function' ? countCells(sheet) : Object.keys(sheet.cells).length;

    /* ---- 2) 冷存储换出 → 换入（真实 IDB 往返） ---- */
    out.step = 'evict-load';
    /* 冷存储换出走的是 blockOverflowEvictWorkbook()（不是 blockOverflowEvict）。
       同时确认用的是**真实 IDB 适配器**：如果悄悄退化成 memory 适配器，
       这一整段就只是在测内存，不能算验证了 IndexedDB 路径。 */
    var ad = (typeof blockOverflowGetAdapter === 'function') ? blockOverflowGetAdapter(CS()._store) : null;
    out.adapterName = (ad && (ad.name || ad.kind)) || (ad ? '(anonymous)' : 'none');
    out.adapterIsMemory = !!(ad && /memory/i.test(String(ad.name || ad.kind || '')));
    if (typeof blockOverflowEvictWorkbook === 'function') {
      var ev = await blockOverflowEvictWorkbook();
      out.evict = ev ? { cold: (ev.cold != null ? ev.cold : (ev.coldBlocks != null ? ev.coldBlocks : null)), errors: (ev.errors != null ? ev.errors : 0), keys: Object.keys(ev).slice(0, 8) } : 'null';
      /* 换出后**同步读必须被拒绝**（coldBlock 保护）——这是设计行为，不是错误。
         所以这里先验证「确实拒绝」，再 loadAll 换回后才允许读值。 */
      try {
        out.cellsAfterEvict = typeof countCells === 'function' ? countCells(sheet) : Object.keys(sheet.cells).length;
        out.coldReadRejected = false;
      } catch (eCold) {
        out.coldReadRejected = true;
        out.coldReadMsg = String(eCold.message || eCold).slice(0, 60);
      }
      /* 随后 loadAll 必须把值原样换回 */
      if (typeof blockOverflowLoadAll === 'function') {
        await blockOverflowLoadAll();
        out.afterLoadCells = typeof countCells === 'function' ? countCells(sheet) : Object.keys(sheet.cells).length;
        out.roundTripValuesOk = sheet._store.readV(7, 2) === 'p7_2' && sheet._store.readV(299, 3) === 'p299_3';
      }
    } else { out.evict = 'no blockOverflowEvict'; }

    /* ---- 3) 保存路径：真实 IDB 下应当写入 IndexedDB（而不是回退 localStorage） ---- */
    out.step = 'save';
    var sv = await saveWorkbookIDB();
    out.saveWhere = sv;

    /* ---- 4) S6.38 多标签页协调：用**真实 IndexedDB** 跑一遍 ---- */
    out.step = 'multitab';
    /* 4a) 加载路径应把本页基线设为磁盘上的 snapshotId */
    var lw = await loadWorkbookIDB();
    out.loadWhere = lw;
    var baseline = (typeof beTabSnapshotId !== 'undefined') ? beTabSnapshotId : '(not exposed)';
    out.baselineAfterLoad = baseline;

    /* 4b) 基线一致 → 正常保存（真实 IDB） */
    var sv2 = await saveWorkbookIDB();
    out.saveSameBaseline = sv2;

    /* 4c) 人为把磁盘上的 snapshotId 改成「别的标签页写的」→ 应判冲突且不覆盖 */
    var diskIdBefore = await bePersistedMeta().then(function (m) { return m && m.snapshotId; });
    var otherId = 'other-tab-' + Date.now();
    await beOpenSnapshotDB().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(BE_SNAPSHOT_STORE, 'readwrite'), st = tx.objectStore(BE_SNAPSHOT_STORE);
        var g = st.get('current');
        g.onsuccess = function () {
          var rec = g.result; rec.snapshotId = otherId; st.put(rec);
          tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); };
        };
        g.onerror = function () { rej(g.error); };
      });
    });
    var sv3 = await saveWorkbookIDB();
    out.conflictDetected = (sv3 === 'conflict');
    var metaAfter = await bePersistedMeta();
    out.conflictDidNotOverwrite = !!metaAfter && metaAfter.snapshotId === otherId;
    out.diskIdBefore = diskIdBefore; out.otherId = otherId;
    out.metaAfterConflict = metaAfter && metaAfter.snapshotId;

    /* 4d) force=true → 允许覆盖 */
    var sv4 = await saveWorkbookIDB({ force: true });
    out.forceOverwrite = sv4;
    var metaAfterForce = await bePersistedMeta();
    out.forceDidOverwrite = !!metaAfterForce && metaAfterForce.snapshotId !== otherId;

    /* ---- 5) 写锁是否真的排他（两次 request 的进入顺序） ---- */
    out.step = 'weblock';
    if (typeof beWithWriteLock === 'function' && navigator.locks) {
      var order = [];
      await Promise.all([
        beWithWriteLock(function () { order.push('a'); return new Promise(function (r) { setTimeout(function () { order.push('a2'); r(); }, 30); }); }),
        beWithWriteLock(function () { order.push('b'); return new Promise(function (r) { setTimeout(function () { order.push('b2'); r(); }, 5); }); })
      ]);
      out.lockOrder = order.join('');
      out.lockIsExclusive = out.lockOrder === 'aa2bb2' || out.lockOrder === 'bb2aa2';
    } else { out.lockOrder = 'unavailable'; }

    sheet.name = nameBefore;   /* 不污染真实应用状态 */
    out.step = 'done';
    out.logCounts = window.RSLog ? window.RSLog.counts() : 'no-log';
    await post('chrome-idb-probe', out);
  } catch (e) {
    out.error = e.message + ' @ ' + ((e.stack || '').split('\n')[1] || '');
    out.failedAt = out.step;
    await post('chrome-idb-probe', out);
  }
  return JSON.stringify(out);
})();
