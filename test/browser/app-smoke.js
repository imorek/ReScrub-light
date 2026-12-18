/* 应用实机冒烟脚本（由 test/browser-verify.sh 注入 headless Firefox 执行）。
 * 覆盖：启动无错、公式求值、异步排序（含忙碌闸门）、两种异步快照、异步重算、撤销。
 * 返回 JSON 字符串。 */
return (async function () {
  var out = {};
  try {
    /* 造数据 */
    for (var r = 0; r < 200; r++) for (var c = 0; c < 3; c++) {
      var o = ensureCell(r, c); o.f = ''; o.v = c === 0 ? String((200 - r) % 37) : ('v' + r + '_' + c);
    }
    CS()._store.compact();
    CS().sel = { r1: 0, c1: 0, r2: 199, c2: 2 };
    out.before = CS()._store.readV(0, 0);

    /* 1) 异步排序：真实浏览器里的 Promise + 让出主线程 + 忙碌闸门 */
    var t0 = Date.now();
    var p = rsSortAsync(0, false, false, CS().sel, {});
    out.sortReturnsPromise = !!(p && p.then);
    out.busyDuringSort = rsIsBusy();
    await p;
    out.sortMs = Date.now() - t0;
    out.afterSort = CS()._store.readV(0, 0);
    out.busyAfterSort = rsIsBusy();

    /* 2) 两种异步快照 */
    var t1 = Date.now();
    var s1 = await snapshotAsync({});
    var s2 = await snapshotCompactAsync({});
    out.snapshotV1Bytes = s1.length;
    out.snapshotV2Bytes = s2.length;
    out.snapshotMs = Date.now() - t1;

    /* 3) 异步重算 */
    var t2 = Date.now();
    await recalcAllAsync({});
    out.recalcMs = Date.now() - t2;

    /* 4) 撤销 */
    undo();
    out.afterUndoFirst = CS()._store.readV(0, 0);

    /* 5) 启动期错误日志 */
    /* S6.42：保存路径在真实浏览器里的行为（本机 Firefox 的 IndexedDB 不可用 →
       应当**如实回退**到 localStorage，而不是谎报已保存到 IndexedDB） */
    try {
      var sv = await saveWorkbookIDB();
      out.saveWhere = sv;
      var lsHas = false;
      try { lsHas = !!localStorage.getItem('__rescrub_snapshot__'); } catch (e) { lsHas = false; }
      out.saveLStorageHas = lsHas;
      /* S6.42：返回 'failed' 时必须**如实**（本机 Firefox 的两种存储都不可用） */
      out.saveHonest = (sv === 'indexeddb' || sv === 'localStorage' || sv === 'failed');
      out.saveFailedMeansNothingStored = (sv === 'failed' && !lsHas);
    } catch (e) { out.saveError = e.message; }
    out.logCounts = window.RSLog ? window.RSLog.counts() : 'no-log';
    out.sheetName = CS().name;
  } catch (e) {
    out.error = e.message + ' @ ' + (e.stack || '').split('\n')[1];
  }
  return JSON.stringify(out);
})();
