/* 真实浏览器里的「最长主线程独占」测量（应用实机性能）。
 * 用法：由 test/browser-verify.sh 注入 headless Firefox 执行。
 * 口径：1 ms 心跳计时器记录两次心跳的最大间隔 = 最长主线程独占。 */
return (async function () {
  var out = {};
  try {
    /* 造 2 万行 × 4 列 */
    var R = 20000, C = 4;
    setGridRows(R + 5);   /* 先扩容量，否则 ensureCell 越界 */
    for (var r = 0; r < R; r++) for (var c = 0; c < C; c++) {
      var o = ensureCell(r, c); o.f = ''; o.v = c === 0 ? String((R - r) % 1009) : ('v' + r + '_' + c);
    }
    CS()._store.compact();
    CS().sel = { r1: 0, c1: 0, r2: R - 1, c2: C - 1 };

    function measure(fn) {
      return new Promise(function (resolve) {
        var max = 0, last = Date.now(), beats = 0;
        var hb = setInterval(function () { var n = Date.now(); var g = n - last; if (g > max) max = g; last = n; beats++; }, 1);
        var t0 = Date.now();
        Promise.resolve(fn()).then(function (r) {
          clearInterval(hb);
          resolve({ ms: Date.now() - t0, maxStallMs: max, beats: beats });
        }, function (e) { clearInterval(hb); resolve({ error: e.message }); });
      });
    }

    /* 1) 异步排序：最关键的一条（同步版实测独占 3383 ms） */
    out.asyncSort = await measure(function () { return rsSortAsync(0, false, false, CS().sel, {}); });

    /* 2) 同步排序：对照组（预期独占接近整段耗时） */
    out.syncSort = await measure(function () { doSort(0, false, false, CS().sel); });

    /* 3) 异步快照 v2（保存路径用的格式） */
    out.asyncSnapshotV2 = await measure(function () { return snapshotCompactAsync({}); });

    /* 4) 异步重算 */
    out.asyncRecalc = await measure(function () { return recalcAllAsync({}); });

    out.cells = R * C;
    out.logCounts = window.RSLog ? window.RSLog.counts() : 'n/a';
  } catch (e) { out.error = e.message; }
  return JSON.stringify(out);
})();
