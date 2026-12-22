/* ===========================================================================
 * structure.js —— 行列结构、单元格格式与工作表标签
 * ---------------------------------------------------------------------------
 *   - relayoutCells(fn) 批量重排单元格坐标（插入/删除行列的底层支持）
 *   - insertRows / insertCols / deleteRows / deleteCols
 *   - insertCellsShiftRight / insertCellsShiftDown 插入单元格并推挤
 *   - applyFormat(patch) / applyFormatToggle(key) / setFontFromBar() 格式应用
 *   - renderSheetTabs() 底部工作表标签渲染；gotoSheet(i) 切换工作表
 *   - 工作表标签的首/前/后/末导航按钮绑定
 * 依赖：core.js、model.js、render.js、history.js
 * =========================================================================== */
/* 批量重排单元格坐标（插入/删除行列的底层支持）。
   cells 现为存储视图，不能整体替换成普通对象，改为建一个新存储按目标坐标搬过去。 */
function relayoutCells(fn) {
  const s = CS(), old = s._store, nst = new SheetStore(MAXR, MAXC);
  /* S6.36：共享字符串表。整表搬移把每个格的字符串重新 addStr 进新表，
     120 万格就是 120 万次 Map 查找 + 数组增长（实测 putBulk 一段就要 520 ms）；
     搬移后旧表整体被丢弃，新表正好需要旧表的全部字符串 —— 直接共用同一份表即可。 */
  nst.strTab = old.strTab; nst.strMap = old.strMap;
  old.each(function (r, c, o) {
    markDirtyKey(s.name, r + '_' + c);
    const np = fn(r, c);
    if (!np) return;
    const nr = np[0], nc2 = np[1];
    if (nr < 0 || nr >= MAXR || nc2 < 0 || nc2 >= MAXC) return;
    /* S6.16：用 putBulk 直写列块，而不是 putObj 写 live 活对象。
       原实现在 30 万行 × 4 列上会留下 120 万个 live 活对象
       （堆从 120 MB 涨到 512 MB，且存储退化成非列式，后续读写都变慢）。 */
    /* 直接把解包出的格写进列块：cellStruct() 只是再复制一份同形状对象，
       而 putBulk 内部的 styleIdOf 本来就会把样式登记进池里，
       因此这层复制纯属多余——30 万行 × 4 列时少分配 120 万个临时对象。 */
    nst.putBulk(nr, nc2, o);
    markDirtyKey(s.name, nr + '_' + nc2);
  });
  s._store = nst; s.cells = makeCellsView(nst);
}
/* B6（S6.50）：块对齐零拷贝搬移核心。结构操作前 eachCursor 的 assertHot
   保证全表热（无冷块、manifest 无需改名），undo 基线在 pushUndo 时拍定（无需同步）。
   快速路径 = 块引用 splice / 列块搬移（O(列×块)）+ live 重映射 + 脏键登记，
   跳过逐格 putBulk（30 万行整段实测 ~500 ms 且造 120 万个临时对象）。
   脏键逐格登记不可省：搬移格的新旧坐标都要进脏集，撤销差分才看得到这次搬移。 */
function shiftRowsCore(st, sheetName, at, n) {
  st.assertHot();   /* 冷块未加载时不得搬移（块引用移动会让 manifest 错位）——与回退路径经 each 的 assertHot 一致 */
  const insert = n > 0;
  /* 脏键必须按搬移前的旧布局登记：搬移后旧坐标已无块，遍历新布局会漏掉旧坐标 */
  markRowsDirtySync(st, sheetName, at, n, 0, 0);
  /* nBlk 取绝对值：splice 的删除计数不能为负；insert/delete 判定看符号 */
  const atBlk = (at / STORE_BLK) | 0, nBlk = (Math.abs(n) / STORE_BLK) | 0;
  for (let c = 0; c < st.maxc; c++) {
    const col = st.cols[c];
    /* 插入的是 nBlk 个 null 块槽（与 SheetStore 构造的 fill(null) 一致）：
       插「装 null 的数组」会被 !blk 守卫当成真块，blkOcc 读它的 .tag 直接崩 */
    if (col) { if (insert) col.splice.apply(col, [atBlk, 0].concat(new Array(nBlk).fill(null))); else col.splice(atBlk, nBlk); }
  }
  if (insert) st.nblk += nBlk; else st.nblk -= nBlk;
  remapLiveRows(st, at, n);
}
function remapLiveRows(st, at, n) {
  if (!st.live.size) return;
  const insert = n > 0, dn = Math.abs(n);          /* 边界用删除量（正数），位移按方向 */
  const entries = Array.from(st.live.entries());
  st.live = new Map();
  for (let i = 0; i < entries.length; i++) {
    const idx = entries[i][0], o = entries[i][1];
    const r = (idx / st.maxc) | 0, cc = idx - r * st.maxc;
    /* 删除范围 [at, at+dn) 内的 live 格随行一起消失（旧路径 fn 返回 null 同样丢弃） */
    if (insert) { const nr = r >= at ? r + n : r; st.live.set(nr * st.maxc + cc, o); }
    else if (r >= at + dn) st.live.set((r - dn) * st.maxc + cc, o);
    else if (r < at) st.live.set(r * st.maxc + cc, o);
  }
}
function markRowsDirtySync(st, sheetName, at, n, cFrom, bFrom) {
  markLiveMoved(st, sheetName, at, n, 'row');
  const insert = n > 0;
  const bStart = insert ? (at / STORE_BLK) | 0 : (bFrom || (at / STORE_BLK) | 0);   /* 搬动块从 atBlk 起（删除同样：之前的块原地不动） */
  for (let c = cFrom; c < st.maxc; c++) {
    const col = st.cols[c];
    if (!col) continue;
    for (let b = bStart; b < st.nblk; b++) {
      const blk = col[b];
      if (!blk) continue;
      for (let i = 0; i < blk.n; i++) {
        if (!blkOcc(blk, i)) continue;
        markRowMoved(sheetName, b * STORE_BLK + i, c, at, n);
      }
    }
  }
}
async function shiftRowsCoreAsync(st, sheetName, at, n, opts) {
  st.assertHot();   /* 同 shiftRowsCore */
  const insert = n > 0;
  await markRowsDirtyAsync(st, sheetName, at, n, 0, 0, opts);   /* 旧布局登记（见上） */
  const atBlk = (at / STORE_BLK) | 0, nBlk = (Math.abs(n) / STORE_BLK) | 0;
  for (let c = 0; c < st.maxc; c++) {
    const col = st.cols[c];
    if (col) { if (insert) col.splice.apply(col, [atBlk, 0].concat(new Array(nBlk).fill(null))); else col.splice(atBlk, nBlk); }
  }
  if (insert) st.nblk += nBlk; else st.nblk -= nBlk;
  remapLiveRows(st, at, n);
}
async function markRowsDirtyAsync(st, sheetName, at, n, cFrom, bFrom, opts) {
  markLiveMoved(st, sheetName, at, n, 'row');   /* live 遍历量小，同步做 */
  const yieldTo = typeof opts.yieldTo === 'function' ? opts.yieldTo : defaultYieldToMain;
  const signal = opts.signal || null;
  let t0 = Date.now();
  const insert = n > 0;
  /* 首片从搬动块起（之前的块原地不动）；续片从传入的 bFrom 继续 ——
     从列首重标会让每片重做前缀（二次复杂度），列永远标不完 */
  const bStart = bFrom || (insert ? (at / STORE_BLK) | 0 : 0);
  for (let c = cFrom; c < st.maxc; c++) {
    const col = st.cols[c];
    if (!col) continue;
    for (let b = bStart; b < st.nblk; b++) {
      const blk = col[b];
      if (!blk) continue;
      for (let i = 0; i < blk.n; i++) {
        if (!blkOcc(blk, i)) continue;
        markRowMoved(sheetName, b * STORE_BLK + i, c, at, n);
        if (Date.now() - t0 > 8) {
          if (signal && signal.aborted) throw new Error('结构搬移已取消');
          await yieldTo();
          t0 = Date.now();          /* 重置预算 */
          return markRowsDirtyAsync(st, sheetName, at, n, c, b, opts);   /* 从当前块续标 */
        }
      }
    }
  }
}
/* 行搬移格的脏键登记：insert 时 r>=at 登记新旧两坐标；delete 时 r>=at+n 登记
   新旧两坐标、at<=r<at+n 只登记原坐标（after=null）。块与 live 都走这里。 */
function markRowMoved(sheetName, r, c, at, n) {
  const insert = n > 0, dn = Math.abs(n);
  if (insert) { if (r >= at) { markDirtyKey(sheetName, r + '_' + c); markDirtyKey(sheetName, (r + n) + '_' + c); } }
  else if (r >= at + dn) { markDirtyKey(sheetName, r + '_' + c); markDirtyKey(sheetName, (r - dn) + '_' + c); }
  else if (r >= at) markDirtyKey(sheetName, r + '_' + c);
}
/* 列搬移格的脏键登记：同 markRowMoved，但按列坐标判断（此前误用行条件，
   列操作下 c<at 的格全漏 —— 实测撤销后 (0,3) 无法还原） */
function markColMoved(sheetName, r, c, at, n) {
  const insert = n > 0, dn = Math.abs(n);
  if (insert) { if (c >= at) { markDirtyKey(sheetName, r + '_' + c); markDirtyKey(sheetName, r + '_' + (c + n)); } }
  else if (c >= at + dn) { markDirtyKey(sheetName, r + '_' + c); markDirtyKey(sheetName, r + '_' + (c - dn)); }
  else if (c >= at) markDirtyKey(sheetName, r + '_' + c);
}
/* live 活对象的搬移登记：live 的格不在块里，块遍历覆盖不到（实测 1170 个 live
   格时脏键为 0、撤销完全失效）。 */
function markLiveMoved(st, sheetName, at, n, axis) {
  if (!st.live.size) return;
  const maxc = st.maxc, dn = Math.abs(n);
  const fn = axis === 'col' ? markColMoved : markRowMoved;
  st.live.forEach(function (o, idx) {
    const r = (idx / maxc) | 0, cc = idx - r * maxc;
    /* 原地不动的格不标：行搬移看 r、列搬移看 cc（未搬的标了也只是 before===after 白算）。
       注意删除范围 [at, at+dn) 内的格要标（旧坐标，after=null）——它们是「被删」不是「原地不动」。 */
    if (axis === 'row' && (n > 0 ? r < at : r < at)) return;
    if (axis === 'col' && (n > 0 ? cc < at : cc < at)) return;
    fn(sheetName, r, cc, at, n);
  });
}
/* 列搬移（列是原子单位，无对齐要求）：整块引用在列数组间移动 */
function shiftColsCore(st, sheetName, at, n) {
  st.assertHot();   /* 同 shiftRowsCore */
  const insert = n > 0;
  /* 脏键按搬移前的旧布局登记（同 shiftRowsCore：搬移后旧坐标已无块） */
  markColsDirtySync(st, sheetName, at, n, at);
  const src = st.cols, dst = new Array(src.length + (insert ? n : -n));
  /* 与 SheetStore 构造一致：每列是「null 块数组」而非稀疏 undefined ——
     readBlock 直接下标访问 cols[c][b]，undefined 会崩 */
  for (let c = 0; c < dst.length; c++) dst[c] = new Array(st.nblk).fill(null);
  for (let c = 0; c < src.length; c++) {
    const cc = insert ? (c >= at ? c + n : c) : (c >= at + n ? c - n : c);
    dst[cc] = src[c];
  }
  /* 注意：store.maxc 是容量常量（MAXC），不随插入/删除列变化 —— keyToIdx 的
     idx 基数与 live 的键都以它为准，改了会破坏撤销的 remove(keyToIdx)。 */
  st.cols = dst;
  remapLiveCols(st, at, n);
}
function remapLiveCols(st, at, n) {
  if (!st.live.size) return;
  const entries = Array.from(st.live.entries());
  st.live = new Map();
  const maxc = st.maxc;              /* 容量常量：idx = r*maxc + c，基数不变 */
  for (let i = 0; i < entries.length; i++) {
    const idx = entries[i][0], o = entries[i][1];
    const r = (idx / maxc) | 0, cc = idx - r * maxc;
    if (n > 0) { if (cc >= at) st.live.set(r * maxc + cc + n, o); else st.live.set(idx, o); }
    else if (cc >= at + n) st.live.set(r * maxc + cc - n, o);
    /* 删除范围内的 live 格随列一起消失（旧路径 fn 返回 null 同样丢弃） */
  }
}
function markColsDirtySync(st, sheetName, at, n, cFrom) {
  markLiveMoved(st, sheetName, at, n, 'col');
  for (let c = cFrom; c < st.maxc; c++) {
    /* cFrom 已按 insert?at:at+n 传入：删除时删除范围 [at,at+n) 也要标（after=null），
       因此删除的起点是 at 而不是 at+n —— 见 shiftColsCore 的调用 */
    const col = st.cols[c];
    if (!col) continue;
    for (let b = 0; b < st.nblk; b++) {
      const blk = col[b];
      if (!blk) continue;
      for (let i = 0; i < blk.n; i++) {
        if (!blkOcc(blk, i)) continue;
        markColMoved(sheetName, b * STORE_BLK + i, c, at, n);
      }
    }
  }
}
async function shiftColsCoreAsync(st, sheetName, at, n, opts) {
  st.assertHot();   /* 同 shiftRowsCore */
  const insert = n > 0;
  await markColsDirtyAsync(st, sheetName, at, n, at, 0, opts);   /* 旧布局登记（见上） */
  const src = st.cols, dst = new Array(src.length + (insert ? n : -n));
  for (let c = 0; c < dst.length; c++) dst[c] = new Array(st.nblk).fill(null);
  for (let c = 0; c < src.length; c++) {
    const cc = insert ? (c >= at ? c + n : c) : (c >= at + n ? c - n : c);
    dst[cc] = src[c];
  }
  st.cols = dst;
  remapLiveCols(st, at, n);
}
async function markColsDirtyAsync(st, sheetName, at, n, cFrom, bFrom, opts) {
  markLiveMoved(st, sheetName, at, n, 'col');   /* live 遍历量小，同步做 */
  const yieldTo = typeof opts.yieldTo === 'function' ? opts.yieldTo : defaultYieldToMain;
  const signal = opts.signal || null;
  let t0 = Date.now();
  for (let c = cFrom; c < st.maxc; c++) {
    const col = st.cols[c];
    if (!col) continue;
    for (let b = bFrom; b < st.nblk; b++) {
      const blk = col[b];
      if (!blk) continue;
      for (let i = 0; i < blk.n; i++) {
        if (!blkOcc(blk, i)) continue;
        markColMoved(sheetName, b * STORE_BLK + i, c, at, n);
        if (Date.now() - t0 > 8) {
          if (signal && signal.aborted) throw new Error('结构搬移已取消');
          await yieldTo();
          t0 = Date.now();          /* 同上：重置时间预算 */
          return markColsDirtyAsync(st, sheetName, at, n, c, b, opts);   /* 从当前块续标 */
        }
      }
    }
  }
}

/* S6.16 异步分片重排：与 relayoutCells 等价，但按时间预算切片让出主线程。
   实测 30 万行 × 4 列上同步重排会独占主线程约 3.3 s（整表逐格搬移），
   期间页面完全无响应。切片后最长连续独占降到几十毫秒。
   依赖：eachCursor（model.js）——每次 step() 处理一个块或一个 live 活对象。 */
/* B2（S6.46）：结构搬移是整表写，经 rsRunWrite 串行化；按块让出语义不变 */
function relayoutCellsAsync(fn, opts) {
  return rsRunWrite('relayout', function (signal) {
    const merged = Object.assign({}, opts || {});
    if (signal) merged.signal = signal;
    return relayoutCellsWork(fn, merged);
  });
}
async function relayoutCellsWork(fn, opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const s = CS(), old = s._store, nst = new SheetStore(MAXR, MAXC);
  /* S6.36：与同步版一致 —— 共享字符串表，避免整表搬移时重新驻留 120 万个字符串 */
  nst.strTab = old.strTab; nst.strMap = old.strMap;
  const cursor = old.eachCursor(function (r, c, cell) {
    markDirtyKey(s.name, r + '_' + c);
    const np = fn(r, c);
    if (!np) return;
    const nr = np[0], nc2 = np[1];
    if (nr < 0 || nr >= MAXR || nc2 < 0 || nc2 >= MAXC) return;
    nst.putBulk(nr, nc2, cell);   /* 同上：不再复制一份同形状对象 */
    markDirtyKey(s.name, nr + '_' + nc2);
  });
  let sliceStart = Date.now();
  while (cursor.step()) {
    if (Date.now() - sliceStart >= sliceMs) {
      if (signal && signal.aborted) throw new Error('结构操作已取消');
      await yieldTo();
      sliceStart = Date.now();
    }
  }
  s._store = nst; s.cells = makeCellsView(nst);
}
/* 异步版行列结构操作：语义与同步版逐条对应，只是把整表搬移切片让出。 */
async function insertRowsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  if (at % STORE_BLK === 0 && n % STORE_BLK === 0) await shiftRowsCoreAsync(s._store, s.name, at, n, opts);
  else await relayoutCellsAsync((r, c) => [r >= at ? r + n : r, c], opts);
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; nh[r >= at ? r + n : r] = s.rh[k]; }); s.rh = nh;
  s.merges.forEach(m => { if (m.r1 >= at) { m.r1 += n; m.r2 += n; } else if (m.r2 >= at) m.r2 += n; });
  layout(); renderGrid();
}
async function insertColsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  await shiftColsCoreAsync(s._store, s.name, at, n, opts);   /* B6：整块搬移 */
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; nw[c >= at ? c + n : c] = s.cw[k]; }); s.cw = nw;
  s.merges.forEach(m => { if (m.c1 >= at) { m.c1 += n; m.c2 += n; } else if (m.c2 >= at) m.c2 += n; });
  layout(); renderGrid();
}
async function deleteRowsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  /* B6（S6.50）：块对齐时零拷贝搬移（传 -n），否则逐格路径 */
  if (at % STORE_BLK === 0 && n % STORE_BLK === 0) await shiftRowsCoreAsync(s._store, s.name, at, -n, opts);
  else await relayoutCellsAsync((r, c) => r >= at + n ? [r - n, c] : (r >= at ? null : [r, c]), opts);
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; if (r >= at && r < at + n) return; nh[r >= at + n ? r - n : r] = s.rh[k]; }); s.rh = nh;
  s.merges = s.merges.filter(m => !(m.r1 >= at && m.r2 < at + n));
  s.merges.forEach(m => { if (m.r1 >= at + n) { m.r1 -= n; m.r2 -= n; } else if (m.r2 >= at + n) m.r2 -= n; });
  layout(); renderGrid();
}
async function deleteColsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  await shiftColsCoreAsync(s._store, s.name, at, n, opts);   /* B6：整块搬移 */
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; if (c >= at && c < at + n) return; nw[c >= at + n ? c - n : c] = s.cw[k]; }); s.cw = nw;
  s.merges = s.merges.filter(m => !(m.c1 >= at && m.c2 < at + n));
  s.merges.forEach(m => { if (m.c1 >= at + n) { m.c1 -= n; m.c2 -= n; } else if (m.c2 >= at + n) m.c2 -= n; });
  layout(); renderGrid();
}
async function insertCellsShiftRightAsync(opts) {
  const ns = normSel(); await pushUndoAsync(opts); const s = CS();
  const w = ns.c2 - ns.c1 + 1;
  await relayoutCellsAsync((r, c) => {
    if (r >= ns.r1 && r <= ns.r2 && c >= ns.c1) return [r, c + w];
    return [r, c];
  }, opts);
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({ yieldTo: opts && opts.yieldTo, signal: opts && opts.signal });
  else recalcAll();
  renderGrid(); toast('已插入单元格（活动单元格右移）');
}
async function insertCellsShiftDownAsync(opts) {
  const ns = normSel(); await pushUndoAsync(opts);
  const h = ns.r2 - ns.r1 + 1;
  await relayoutCellsAsync((r, c) => {
    if (c >= ns.c1 && c <= ns.c2 && r >= ns.r1) return [r + h, c];
    return [r, c];
  }, opts);
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({ yieldTo: opts && opts.yieldTo, signal: opts && opts.signal });
  else recalcAll();
  renderGrid(); toast('已插入单元格（活动单元格下移）');
}
/* 界面入口统一封装：置忙碌闸门 → 异步结构操作 → 恢复（失败也必须恢复）。 */
/* B2（S6.46）：闸门与串行化交给 rsRunWrite；失败 toast 保留在入口链外 */
function rsStructureAsync(task, doneMsg) {
  return rsRunWrite('structure', function () {
    return task({}).then(function () { if (doneMsg) toast(doneMsg); },
      function (e) { toast('操作失败：' + (e && e.message ? e.message : e)); throw e; });
  });
}

function insertRows(at, n) {
  pushUndo(); const s = CS();
  /* B6（S6.50）：块对齐时零拷贝搬移，否则逐格路径 */
  if (at % STORE_BLK === 0 && n % STORE_BLK === 0) shiftRowsCore(s._store, s.name, at, n);
  else relayoutCells((r, c) => [r >= at ? r + n : r, c]);
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; nh[r >= at ? r + n : r] = s.rh[k]; }); s.rh = nh;
  s.merges.forEach(m => { if (m.r1 >= at) { m.r1 += n; m.r2 += n; } else if (m.r2 >= at) m.r2 += n; });
  layout(); renderGrid();
}
function insertCols(at, n) {
  pushUndo(); const s = CS();
  shiftColsCore(s._store, s.name, at, n);   /* B6：列是原子单位，整块搬移 */
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; nw[c >= at ? c + n : c] = s.cw[k]; }); s.cw = nw;
  s.merges.forEach(m => { if (m.c1 >= at) { m.c1 += n; m.c2 += n; } else if (m.c2 >= at) m.c2 += n; });
  layout(); renderGrid();
}
function deleteRows(at, n) {
  pushUndo(); const s = CS();
  /* S6.16：原先这里先用 Object.keys(s.cells) 枚举**全部**单元格键（30 万行 × 4 列实测 3516 ms），
     再只删落在范围内的那些——而这些格随后会被 relayoutCells 重建的存储直接丢弃，
     且 relayoutCells 已经把源坐标登记为脏键（撤销差分照样看得到）。
     因此该枚举纯属多余且是删除行/列操作的最大一笔开销，直接去掉。 */
  /* B6（S6.50）：块对齐时零拷贝搬移（传 -n：核心按符号判 insert/delete），否则逐格路径 */
  if (at % STORE_BLK === 0 && n % STORE_BLK === 0) shiftRowsCore(s._store, s.name, at, -n);
  else relayoutCells((r, c) => r >= at + n ? [r - n, c] : (r >= at ? null : [r, c]));
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; if (r >= at && r < at + n) return; nh[r >= at + n ? r - n : r] = s.rh[k]; }); s.rh = nh;
  s.merges = s.merges.filter(m => !(m.r1 >= at && m.r2 < at + n));
  s.merges.forEach(m => { if (m.r1 >= at + n) { m.r1 -= n; m.r2 -= n; } else if (m.r2 >= at + n) m.r2 -= n; });
  layout(); renderGrid();
}
function deleteCols(at, n) {
  pushUndo(); const s = CS();
  /* B6：列是原子单位，整块搬移（旧注释的「整表键枚举」问题随之消失） */
  shiftColsCore(s._store, s.name, at, n);
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; if (c >= at && c < at + n) return; nw[c >= at + n ? c - n : c] = s.cw[k]; }); s.cw = nw;
  s.merges = s.merges.filter(m => !(m.c1 >= at && m.c2 < at + n));
  s.merges.forEach(m => { if (m.c1 >= at + n) { m.c1 -= n; m.c2 -= n; } else if (m.c2 >= at + n) m.c2 -= n; });
  layout(); renderGrid();
}
function insertCellsShiftRight() {
  const ns = normSel(); pushUndo(); const s = CS();
  const w = ns.c2 - ns.c1 + 1;
  relayoutCells((r, c) => {
    if (r >= ns.r1 && r <= ns.r2 && c >= ns.c1) return [r, c + w];
    return [r, c];
  });
  /* 审计项 #14：UI 入口走 insertCellsShiftRightAsync（异步分片）；本同步版仅作
     struct-differential 的对拍参考，保持「返回即重算完毕」的同步语义。 */
  recalcAll(); renderGrid(); toast('已插入单元格（活动单元格右移）');
}
function insertCellsShiftDown() {
  const ns = normSel(); pushUndo();
  const h = ns.r2 - ns.r1 + 1;
  relayoutCells((r, c) => {
    if (c >= ns.c1 && c <= ns.c2 && r >= ns.r1) return [r + h, c];
    return [r, c];
  });
  /* 审计项 #14：UI 入口走 insertCellsShiftDownAsync（异步分片）；本同步版仅作
     struct-differential 的对拍参考，保持「返回即重算完毕」的同步语义。 */
  recalcAll(); renderGrid(); toast('已插入单元格（活动单元格下移）');
}
/* 格式操作 */
function applyFormat(patch) {
  /* S6.27：全表异步操作进行中时拒绝本命令——
     异步操作会分片让出主线程，期间用户若触发别的写命令，
     两者的写回会交错，结果不可预期（旧的会被覆盖或覆盖新的）。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  const ns = normSel(), sh = CS(), store = sh._store;
  pushUndo();
  /* S6.19：改为直写列块，不再逐格 ensureCell——
     后者会把整个选区物化成 live 活对象（30 万行 × 4 列多出 120 万个、堆 +206 MB）。
     读路径是 live 优先，所以先按块读取当前值与字段，再整体覆盖写回（putBulkOverride 会清掉 live 覆盖）。 */
  /* 合并后的样式只取决于「原样式」，而原样式来自样式池（对象身份稳定），
     因此按原样式缓存合并结果：internStyle 要为样式建键字符串，逐格调用很贵。 */
  const merged = new Map();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const oldS = store.readS(r, c);
    let s = merged.get(oldS);
    if (s === undefined) { s = internStyle(Object.assign({}, oldS || {}, patch)); merged.set(oldS, s); }
    store.setStyleBulk(r, c, s);
    markDirtyKey(sh.name, r + '_' + c);
  }
  renderGrid();
}
function applyFormatToggle(key) {
  const ns = normSel(), ct = getCell(ns.r1, ns.c1);
  const cur = ct && ct.s ? ct.s[key] : 0;
  applyFormat((function () { const o = {}; o[key] = cur ? 0 : 1; return o; })());
}
function setFontFromBar() {
  const f = document.querySelector('[data-field="fontName"]');
  const s2 = document.querySelector('[data-field="fontSize"]');
  if (!f || !s2) return;
  const patch = {};
  if (f.value) patch.ff = f.value;
  if (s2.value) patch.sz = s2.value;
  applyFormat(patch);
}
/* 工作表 */
/* S6.60：工作表多选（按住 Shift 连选）与删除二次确认。
   sheetSel = { a: 锚点下标, b: 末点下标 }；单选（普通点击）清除多选态。 */
let sheetSel = null;
function sheetSelRange() {
  if (!sheetSel) return null;
  const a = Math.min(sheetSel.a, sheetSel.b), b = Math.max(sheetSel.a, sheetSel.b);
  return (a === b) ? null : { a: a, b: b };
}
function sheetSelHas(i) { const rg = sheetSelRange(); return !!rg && i >= rg.a && i <= rg.b; }
function sheetIndicesRange(a, b) { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; }
function renderSheetTabs() {
  const wrap = document.getElementById('stabsList');
  wrap.innerHTML = sheets.map((sh, i) =>
    '<button class="stab' + (i === curSheet ? ' on' : '') + (sheetSelHas(i) ? ' sel' : '') + '" data-si="' + i + '">' + esc(sh.name) +
    (sheets.length > 1 ? '<span class="cl" data-del="' + i + '">×</span>' : '') + '</button>').join('');
}
/* S6.60：删除工作表核心（无确认——调用方负责二次确认；重放路径也走这里）。
   保留至少一张；删除后活动表落在被删位置之前最近的幸存表。 */
function deleteSheetsNow(indices) {
  if (!indices || !indices.length) return;
  if (sheets.length - indices.length < 1) { toast('工作簿中至少需要保留一张工作表'); return; }
  pushUndo();
  const set = {};
  indices.forEach(function (i) { set[i] = 1; });
  const keep = [];
  for (let i = 0; i < sheets.length; i++) if (!set[i]) keep.push(sheets[i]);
  sheets.length = 0; Array.prototype.push.apply(sheets, keep);
  let nc = curSheet; while (nc > 0 && set[nc]) nc--;
  curSheet = Math.min(nc, sheets.length - 1);
  sheetSel = null;
  layout(); renderSheetTabs(); renderGrid();
  toast('已删除 ' + indices.length + ' 个工作表');
}
/* S6.60：删除二次确认（× 点击与 delSheet 动作共用）。
   确认后经 runAction('delSheet', { sheets }) 执行——记录器把它记为一步。 */
function confirmDeleteSheets(indices) {
  const names = indices.map(function (i) { return '「' + sheets[i].name + '」'; }).join('、');
  confirmDialog('删除工作表', '确定删除 ' + indices.length + ' 个工作表' +
    (indices.length > 1 ? '（' + names + '）' : names) + '？删除后可通过 Ctrl+Z 撤销。',
    function () { runAction('delSheet', { sheets: indices, via: 'stab' }); }, { danger: true });
}
document.getElementById('stabsList').addEventListener('click', function (e) {
  if (e.target.hasAttribute('data-del')) {
    const i = +e.target.getAttribute('data-del');
    const rg = sheetSelRange();
    const targets = (rg && i >= rg.a && i <= rg.b) ? sheetIndicesRange(rg.a, rg.b) : [i];
    confirmDeleteSheets(targets);
    return;
  }
  const t = e.target.closest ? e.target.closest('.stab') : null;
  if (!t) return;
  sheetTabClick(+t.getAttribute('data-si'), !!e.shiftKey);
});
/* S6.60：标签点击语义（Shift 连选 / 普通切换）——从 DOM 处理器抽出便于断言 */
function sheetTabClick(i, shiftKey) {
  if (shiftKey) {
    /* Shift 连选：锚点为既有区间起点；无区间时以「当前活动表」为锚（Excel 语义），扩展到 i */
    sheetSel = { a: sheetSel ? sheetSel.a : curSheet, b: i };
    curSheet = i;
  } else {
    sheetSel = null;
    if (i === curSheet) return;
    curSheet = i;
  }
  layout(); renderSheetTabs(); renderGrid();
}
document.getElementById('addSheet').addEventListener('click', function () {
  pushUndo();
  let n = sheets.length + 1;
  while (sheets.some(s => s.name === 'Sheet' + n)) n++;
  sheets.push(mkSheet('Sheet' + n)); curSheet = sheets.length - 1;
  layout(); renderSheetTabs(); renderGrid(); toast('已插入工作表 Sheet' + n);
});
function gotoSheet(i) { curSheet = clamp(i, 0, sheets.length - 1); layout(); renderSheetTabs(); renderGrid(); }
document.getElementById('btnSFirst').addEventListener('click', () => gotoSheet(0));
document.getElementById('btnSPrev').addEventListener('click', () => gotoSheet(curSheet - 1));
document.getElementById('btnSNext').addEventListener('click', () => gotoSheet(curSheet + 1));
document.getElementById('btnSLast').addEventListener('click', () => gotoSheet(sheets.length - 1));
