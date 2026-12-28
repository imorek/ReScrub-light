/* ===========================================================================
 * history.js —— 撤销/重做与剪贴板
 * ---------------------------------------------------------------------------
 *   - snapshot() / restore() 整簿快照序列化（下划线开头的临时字段不入快照）
 *   - pushUndo() 压栈；undo() / redo() 回退与恢复；updateUndoBtns() 按钮可用态
 *   - autoSaveHint() 保存提示
 *   - selSnapshot() / tsvOf() / copySel() / clearSel() / pasteClip() 复制剪切粘贴
 *   - goMove() 按方向移动活动格；selectAll() 全选
 *   - toggleAbsRefs() 引用方式切换提示
 *   - 名称框与编辑栏（#nameBox / #fxInput）的事件绑定
 * 依赖：model.js、render.js、interaction.js
 * =========================================================================== */
const undoStack = [], redoStack = [];
/* ---------------------------------------------------------------------------
   S1 差分撤销
   原实现每层撤销项 = 整簿 JSON（实测 60.4 MB / 层，60 层最坏 3.6 GB，撤销一次 1.3 s）。
   现在每层只存两样东西：
     · ops        本次操作真正碰过的格子（before/after 结构）——脏集由 getCell/ensureCell 登记；
     · 元数据     工作表除 cells 外的字段（列宽/行高/合并/冻结/条件格式/名称/数据验证…），
                  体积很小，直接 JSON；恢复时按工作表名复用现有 cells，未改动的格子自然保留。
   结算时机：pushUndo() 在操作「之前」被调用，所以某次操作的差分要到「下一次事件」
   （下一次 pushUndo / undo / redo）才结算——那一刻基线与当前状态的差正好就是该次操作。
   语义与原整簿快照一致；增删工作表这类结构性变更由元数据恢复覆盖（cells 按工作表名对齐）。
   --------------------------------------------------------------------------- */
const UNDO_LIMIT = 60;              /* 撤销层数上限（与原实现一致） */
const UNDO_OPS_MAX = 80000;         /* 单层改动格数上限，约合 4 MB（沿用 sidepanel 的 REC_PRE_MAX 思路） */
const UNDO_META_MAX = 4000000;      /* 单层元数据字符串上限，防「name/dv 被灌成巨型对象」 */
let baseStruct = null;              /* 增量基线：Map<工作表名\u0001单元格键, 结构>；null = 需重建 */
let baseSheets = '';                /* 基线时的工作表名单，用于识别「增删 / 改名工作表」这类结构变更 */

/* 整簿 JSON 快照：保留给低频、且需要「整簿字符串」的场景（填充回退、流程复现起点、记录器 pre）。 */
/* S4.1：改由存储层按行块流式拼接 JSON（snapshotJSON），不再先 toPlain() 物化整簿单元格对象。
   输出格式与原先「for..in 抄元数据 + JSON.stringify({sheets, cur})」逐字节一致，
   restore() 与所有外部调用点因此无需改动。 */
function snapshot() {
  return snapshotJSON(sheets, curSheet);
}
/* S6.7 异步分片快照：输出与 snapshot() 逐字节一致，但会分片让出主线程，
   避免大工作簿保存时独占线程 1 秒以上（实测 30 万行 × 4 列：同步 1210 ms 独占）。
   opts: {chunkBlocks, onProgress, yieldTo, signal}，详见 model.js 的 snapshotJSONAsync。 */
function snapshotAsync(opts) {
  return snapshotJSONAsync(sheets, curSheet, opts);
}
/* 整簿字符串恢复（外部低频调用）。注意：恢复后差分基线作废，下一次 pushUndo 会自动重建。 */
/* 紧凑快照（v2）：列式值 + 稀疏字段覆盖层。体积约为 v1 的 1/5，JSON.parse 也快一个量级。
   S6.68 订正：这里原写「对外的 snapshot() 仍是 v1 字符串契约（流程包 / 记录器依赖它）」——
   **该说法已失效**：flows.js 与 sidepanel.js（记录器）现在全部改用 snapshotCompact()（v2），
   全仓库 v1 snapshot() 已**没有任何活调用方**（仅 backend.js 两个永不触发的兜底分支 + 定义本身）。
   v1 仍保留为**对外 API**（restore() 双格式自识别，旧流程包/旧存档照常可载入），
   但它不再是任何热路径的瓶颈 —— 因此「整簿快照 v1 ≤500 ms」这个旧目标已无实际约束对象。 */
function snapshotCompact() {
  return snapshotCompactJSON(sheets, curSheet);
}
/* S6.12 异步版紧凑快照：输出与 snapshotCompact() 逐字节一致，但分片让出主线程。
   opts: {sliceMs, yieldTo, signal}，详见 snapshot-v2.js 的 sheetCompactJsonIntoAsync。 */
function snapshotCompactAsync(opts) {
  return snapshotCompactJSONAsync(sheets, curSheet, opts);
}
/* 整簿字符串恢复（外部低频调用）。接受 v1（默认）与 v2（紧凑）两种格式：
   · v2 由 {v:2,…} 标识，cells 为「每列值数组 + 稀疏字段覆盖层」；
   · v1 保持原路径不变，老快照照常可恢复。
   恢复后差分基线作废，下一次 pushUndo 会自动重建。 */
function restore(str) {
  const o = JSON.parse(str), arr = [];
  if (typeof blockOverflowSetSnapshotState === 'function') blockOverflowSetSnapshotState(0, false);
  const compact = o && o.v === 2 && Array.isArray(o.sheets);
  /* S6.2：大容量快照在全新页面恢复时 MAXR 仍是默认 500。这里分两阶段：
     ① 只扫键名/列数组求各表最高行（不建任何单元格对象）；
     ② 一次性扩容后用 putBulk 直写列块，不建 live、也不需要随后的 compact()。
     早期草稿按行 ensureRow，逐行扩容会把已建列块反复重建，30 万行时是 O(n²)；
     同时全局 MAXR 未同步，会出现「存储有 2 万行、网格只画 500 行」的不一致。 */
  let needRows = MAXR;
  const sheetRows = [];
  for (let i = 0; i < o.sheets.length; i++) {
    let maxRow = -1;
    if (compact) {
      const cols = o.sheets[i].cols || [];
      for (let c = 0; c < cols.length; c++) {
        const col = cols[c] || [];
        for (let r = 0; r < col.length; r++) if (col[r] !== '' && r > maxRow) maxRow = r;
      }
      const ex = o.sheets[i].extras || {};
      for (const key in ex) {
        const list = ex[key] || [];
        for (let i2 = 0; i2 < list.length; i2++) {
          const e = list[i2];
          if (e && e.length >= 2 && e[1] > maxRow) maxRow = e[1];
        }
      }
    } else {
      const cs = o.sheets[i].cells || {};
      for (const k in cs) {
        const u = k.indexOf('_');
        if (u < 0) continue;
        const r = +k.slice(0, u);
        if (Number.isInteger(r) && r > maxRow) maxRow = r;
      }
    }
    sheetRows.push(maxRow + 1);
    if (maxRow + 1 > needRows) needRows = maxRow + 1;
  }
  if (needRows > GRID_ROW_HARD) throw new RangeError('快照行数超过网格硬顶');
  /* 容量只增不减：全局与各表 store 一起抬到同一行数，视口与存储保持一致。 */
  if (needRows > MAXR) setGridRows(needRows);
  for (let i = 0; i < o.sheets.length; i++) {
    const raw = o.sheets[i];
    const sh = mkSheet(raw.name);
    for (const k in raw) if (k !== 'cells' && k !== 'cols' && k !== 'colIndex' && k !== 'extras' && k.charAt(0) !== '_') sh[k] = raw[k];
    const st = sh._store;
    st.ensureRows(sheetRows[i]);
    if (compact) {
      const cols = raw.cols || [];
      const colIndex = raw.colIndex || [];
      for (let ci = 0; ci < cols.length; ci++) {
        const c = colIndex[ci] != null ? colIndex[ci] : ci, col = cols[ci] || [];
        for (let r = 0; r < col.length; r++) {
          if (col[r] !== '' && r < st.maxr && c < st.maxc) st.putBulk(r, c, { v: col[r] });
        }
      }
      /* 稀疏字段覆盖层：条目为 [列, 行, 值]，按字段逐条合并进已写入的值。 */
      const ex = raw.extras || {};
      for (const key in ex) {
        if (key === 'empty') {
          /* 「存在但全空」的格：列数组里的 "" 无法表达存在性，单独登记 */
          const list = ex[key] || [];
          for (let i2 = 0; i2 < list.length; i2++) {
            const e = list[i2];
            if (!e || e.length < 2) continue;
            const c = e[0], r = e[1];
            if (!(r >= 0) || r >= st.maxr || !(c >= 0) || c >= st.maxc) continue;
            if (!st.readStruct(r, c)) st.putBulk(r, c, { v: '', f: '', s: null, cmt: '', err: null, link: '' });
          }
          continue;
        }
        const list = ex[key] || [];
        for (let i2 = 0; i2 < list.length; i2++) {
          const e = list[i2];
          if (!e || e.length < 3) continue;
          const c = e[0], r = e[1], val = e[2];
          if (!(r >= 0) || r >= st.maxr || !(c >= 0) || c >= st.maxc) continue;
          const cur = st.readStruct(r, c);
          const cell = cur || { v: '', f: '', s: null, cmt: '', err: null, link: '' };
          cell[key] = val;
          st.putBulk(r, c, cell);
        }
      }
    } else {
      const cs = raw.cells || {};
      for (const k in cs) {
        const u = k.indexOf('_');
        if (u < 0) continue;
        const r = +k.slice(0, u), c = +k.slice(u + 1);
        if (!(r >= 0) || !(c >= 0) || c >= MAXC) continue;
        st.putBulk(r, c, cs[k]);
      }
    }
    arr.push(sh);
  }
  sheets = arr; curSheet = o.cur;
  /* W6：恢复锁定区域（快照里没有就清空——此前 LOCK_RANGES 只活在内存里） */
  if (typeof LOCK_RANGES !== 'undefined' && Array.isArray(LOCK_RANGES)) {
    LOCK_RANGES.length = 0;
    if (Array.isArray(o.locks)) for (let i = 0; i < o.locks.length; i++) LOCK_RANGES.push(o.locks[i]);
  }
  baseStruct = null; baseSheets = ''; dirtyKeys = null;
  if (typeof invalidateGraph === 'function') invalidateGraph();
  layout(); renderGrid(); renderSheetTabs(); updateUndoBtns();
}
/* 工作表元数据（不含 cells、不含下划线临时字段）序列化 */
function metaStr() {
  const arr = [];
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i], o = {};
    for (const k in s) if (k !== 'cells' && k.charAt(0) !== '_') o[k] = s[k];
    arr.push(o);
  }
  return JSON.stringify({ cur: curSheet, sheets: arr });
}
/* 元数据恢复：沿用同名工作表已有的 cells 对象（未改动格子由此保留），结构按快照重建 */
function restoreMeta(str) {
  const o = JSON.parse(str);
  const keep = {}, keepStore = {};
  for (let i = 0; i < sheets.length; i++) {
    const nm = sheets[i].name;
    if (!(nm in keep)) { keep[nm] = sheets[i].cells; keepStore[nm] = sheets[i]._store; }
  }
  const ns = [];
  for (let i = 0; i < o.sheets.length; i++) {
    const src = o.sheets[i], s = {};
    for (const k in src) s[k] = src[k];
    if (keep[src.name]) { s.cells = keep[src.name]; s._store = keepStore[src.name]; }
    else { const st = new SheetStore(MAXR, MAXC); s._store = st; s.cells = makeCellsView(st); }
    ns.push(s);
  }
  sheets = ns; curSheet = o.cur;
}
function refreshView() { layout(); renderGrid(); renderSheetTabs(); updateUndoBtns(); }
/* 结算「栈顶未封层」：只结算本次操作真正碰过的格子（脏集），不再整表比对。
   脏集由 getCell / ensureCell 在「pushUndo 到结算」这个窗口内登记，规模约等于本次操作
   涉及的范围，与全表大小无关。 */
/* 记录面板删除步骤时用：把「删除前 → 回退后」两份整簿快照的差异登记进脏集。
   起因：restore() 会把差分基线作废（baseStruct = null），于是紧跟其后的 pushUndo()
   那一层在结算时会因为「键集与基线都取不到」而被降级成不可回退（degraded）。
   调用方用本函数接回基线并补齐脏键后，这次回退就变成正常的一步差分，可被 Ctrl+Z 撤回。 */
/* S6.15：快照差分（记脏键）。
   旧实现只认 v1 形状（sheets[i].cells 是扁平键值表），
   而内部回退快照已改用紧凑格式 v2（cols + extras），
   直接沿用旧实现会把两边都当成空表 → 差分全丢。
   这里把两种格式统一成「列 → 值数组 + 稀疏字段」的视图再逐列比对，
   v1 / v2 / 混排都能处理，且比对结果与旧的逐格比较一致。 */
/* 一张表的列式视图：值按列存，稀疏字段按 (列,行) 存，存在性单独记。 */
/* 一张表的列式视图：值按列存（数组下标=行号），稀疏字段按 (列,行) 存，存在性单独记。
   两种快照格式统一到这里：v1 是扁平键值表，v2 是列数组 + 稀疏覆盖层。 */
function snapshotSheetView(sheet) {
  const view = { cols: new Map(), fields: new Map(), exists: new Set() };
  if (!sheet) return view;
  if (Array.isArray(sheet.cols) && Array.isArray(sheet.colIndex)) {
    /* v2：列式值数组 + 稀疏字段覆盖层 */
    for (let ci = 0; ci < sheet.colIndex.length; ci++) {
      const c = sheet.colIndex[ci], arr = sheet.cols[ci] || [];
      view.cols.set(c, arr);
      for (let r = 0; r < arr.length; r++) {
        if (arr[r] !== '' && arr[r] !== null && arr[r] !== undefined) view.exists.add(r + '_' + c);
      }
    }
    const ex = sheet.extras || {};
    for (const key in ex) {
      const list = ex[key] || [];
      for (let i = 0; i < list.length; i++) {
        const ent = list[i], c = ent[0], r = ent[1];
        view.exists.add(r + '_' + c);
        if (key === 'empty') continue;
        let m = view.fields.get(c);
        if (!m) { m = new Map(); view.fields.set(c, m); }
        let o = m.get(r);
        if (!o) { o = {}; m.set(r, o); }
        o[key] = ent.length > 2 ? ent[2] : '';
      }
    }
    return view;
  }
  /* v1：扁平键值表 → 列式视图 */
  const cells = sheet.cells || {};
  for (const k in cells) {
    const u = k.indexOf('_');
    if (u < 0) continue;
    const r = +k.slice(0, u), c = +k.slice(u + 1);
    if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
    const cell = cells[k] || {};
    let arr = view.cols.get(c);
    if (!arr) { arr = []; view.cols.set(c, arr); }
    if (r >= arr.length) arr.length = r + 1;
    arr[r] = cell.v === undefined ? '' : cell.v;
    const f = {};
    for (const fk of ['f', 's', 'cmt', 'err', 'link']) {
      const def = { f: '', s: null, cmt: '', err: null, link: '' }[fk];
      const val = cell[fk] === undefined ? def : cell[fk];
      if (val !== def) f[fk] = val;
    }
    if (Object.keys(f).length) {
      let m = view.fields.get(c);
      if (!m) { m = new Map(); view.fields.set(c, m); }
      m.set(r, f);
    }
    view.exists.add(r + '_' + c);
  }
  /* 空洞补成空串：与 v2 的「空列位表示空值」对齐；
     「存在但全空」与「不存在」的区别由 exists 集合承担。 */
  view.cols.forEach(function (arr) {
    for (let i = 0; i < arr.length; i++) if (arr[i] === undefined) arr[i] = '';
  });
  return view;
}

function snapshotViewDiff(va, vb, out) {
  const cols = new Set();
  va.cols.forEach(function (_, c) { cols.add(c); });
  vb.cols.forEach(function (_, c) { cols.add(c); });
  cols.forEach(function (c) {
    const aa = va.cols.get(c) || [], bb = vb.cols.get(c) || [];
    const n = Math.max(aa.length, bb.length);
    for (let r = 0; r < n; r++) {
      const x = aa[r], y = bb[r];
      if (x !== y) out.add(r + '_' + c);
    }
    const fa = va.fields.get(c), fb = vb.fields.get(c);
    const rows = new Set();
    if (fa) fa.forEach(function (_, r) { rows.add(r); });
    if (fb) fb.forEach(function (_, r) { rows.add(r); });
    rows.forEach(function (r) {
      const x = fa && fa.get(r), y = fb && fb.get(r);
      if (JSON.stringify(x || null) !== JSON.stringify(y || null)) out.add(r + '_' + c);
    });
  });
  /* 存在性差异：v1 里「存在但全空」的格与「不存在」在值数组上看不出来 */
  const ex = new Set();
  va.exists.forEach(function (k) { ex.add(k); });
  vb.exists.forEach(function (k) { ex.add(k); });
  ex.forEach(function (k) {
    if (va.exists.has(k) !== vb.exists.has(k)) out.add(k);
  });
  return out;
}
function dirtyFromSnapshots(aStr, bStr, out) {
  const A = JSON.parse(aStr), B = JSON.parse(bStr);
  const na = (A && A.sheets) || [], nb = (B && B.sheets) || [];
  const byB = {};
  for (let i = 0; i < nb.length; i++) byB[nb[i].name] = nb[i];
  for (let i = 0; i < na.length; i++) {
    const nm = na[i].name, sb = byB[nm];
    const keys = new Set();
    if (!sb) {
      /* 另一侧没有这张表：整表作废 */
      const view = snapshotSheetView(na[i]);
      view.exists.forEach(function (k) { keys.add(k); });
      view.cols.forEach(function (arr, c) { for (let r = 0; r < arr.length; r++) keys.add(r + '_' + c); });
    } else {
      snapshotViewDiff(snapshotSheetView(na[i]), snapshotSheetView(sb), keys);
    }
    keys.forEach(function (k) { out.add(nm + '\u0001' + k); });
  }
  /* 另一侧多出来的表 */
  for (let i = 0; i < nb.length; i++) {
    const nm = nb[i].name;
    if (na.some(function (s) { return s.name === nm; })) continue;
    const view = snapshotSheetView(nb[i]);
    view.exists.forEach(function (k) { out.add(nm + '\u0001' + k); });
    view.cols.forEach(function (arr, c) { for (let r = 0; r < arr.length; r++) out.add(nm + '\u0001' + r + '_' + c); });
  }
  return out;
}
function settleTop() {
  const n = undoStack.length;
  if (!n) return;
  const L = undoStack[n - 1];
  if (L.settled) return;
  const curNames = sheets.map(s => s.name).join('\u0001');
  const keys = dirtyKeys;
  dirtyKeys = null;                                           /* 先关记录，结算过程中的读取不再入集 */
  const byName = {};
  for (let i = 0; i < sheets.length; i++) byName[sheets[i].name] = sheets[i];
  if (baseStruct === null || keys === null) {
    /* 基线已丢（只会在外部 restore 之后出现）：无从得知「操作前」，该层降级为不可回退 */
    L.ops = []; L.mode = 'diff'; L.degraded = true;
    baseStruct = structOfSheets(); baseSheets = curNames;
  } else {
    if (curNames !== baseSheets) {
      /* 结构变更（增删 / 改名工作表）：把「已消失工作表」的全部格子补进脏集。
         它们的 after 为 null，撤销时会连同工作表一起写回。成本 O(全表)，但只在结构变更时发生。 */
      baseStruct.forEach(function (v, k) { if (!(k.slice(0, k.indexOf('\u0001')) in byName)) keys.add(k); });
    }
    const result = opsFromDirty(baseStruct, keys, byName, UNDO_OPS_MAX);
    if (result.degraded) {
      L.ops = []; L.degraded = true;
      if (result.discardBase) { baseStruct = null; baseSheets = ''; }
    } else L.ops = result.ops;
    L.mode = 'diff';
    baseSheets = curNames;
  }
  L.afterMeta = metaStr();
  L.settled = true;
  if (L.degraded) toast('本次操作改动过大，已超出单步撤销上限，这一步将无法回退');
}
/* 忙碌期间**不得开启撤销层**（2026-12-22 实测缺陷）。
   病灶：入口先 pushUndo()，再调用自带闸门的变更函数（setCellInput / applyFormat / clearSel …）。
   忙碌时后者会 toast 并直接 return，**但 pushUndo 已经执行** → 撤销栈多出一条空记录。
   实测后果：A1=111，忙碌期间提交编辑 → 数据未变、栈深 0→1；随后按一次 Ctrl+Z，
   数据仍然毫无变化（空撤销），用户会以为「撤销失灵」，且白白消耗一步历史。

   为什么不在 pushUndo() 里直接拒绝：rsRunWrite「调用即置闸」，而 structure.js / fill.js
   的回调**在闸内合法地**调用 pushUndo()/pushUndoAsync()（实测确认）——全局拒绝会打断它们。
   所以守卫必须放在**入口**：先判忙碌，再开撤销层。

   返回 true = 已开启撤销层，调用方继续；false = 忙碌，调用方应立即 return。 */
function rsUndoBegin() {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) {
    if (typeof toast === 'function') toast('正在处理，请稍候');
    return false;
  }
  pushUndo();
  return true;
}

function pushUndo() {
  settleTop();                                                  /* 先把上一次未结算的操作收尾 */
  if (baseStruct === null) { baseStruct = structOfSheets(); baseSheets = sheets.map(s => s.name).join('\u0001'); }
  dirtyKeys = new Set();                                        /* 开启本次操作的脏键记录 */
  const beforeMeta = metaStr();
  if (beforeMeta.length > UNDO_META_MAX) {                      /* 元数据异常巨大则不再留层（防内存失控） */
    undoStack.push({ ops: [], beforeMeta: null, afterMeta: null, settled: true, degraded: true, mode: 'diff' });
  } else {
    undoStack.push({ ops: [], beforeMeta: beforeMeta, afterMeta: null, settled: false, degraded: false, mode: null });
  }
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateUndoBtns(); autoSaveHint();
}
/* S6.10 异步版 pushUndo：结算上一次操作与重建基线都分片让出主线程。
   全量基线构建（30 万行 × 4 列约 2.2 s）是排序等全表操作里最大的单次独占。 */
async function pushUndoAsync(opts) {
  const o = opts || {};
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  await settleTopAsync({ yieldTo: yieldTo, signal: signal });
  if (baseStruct === null) {
    baseStruct = await structOfSheetsAsync({ yieldTo: yieldTo, signal: signal });
    baseSheets = sheets.map(s => s.name).join('\u0001');
  }
  dirtyKeys = new Set();
  const beforeMeta = metaStr();
  if (beforeMeta.length > UNDO_META_MAX) {
    undoStack.push({ ops: [], beforeMeta: null, afterMeta: null, settled: true, degraded: true, mode: 'diff' });
  } else {
    undoStack.push({ ops: [], beforeMeta: beforeMeta, afterMeta: null, settled: false, degraded: false, mode: null });
  }
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateUndoBtns(); autoSaveHint();
}
/* S6.10 异步结算：把 settleTop 的脏键差分循环分片让出主线程。
   脏键集可达百万级（整表改动），逐键求 before/after 是同步大循环。 */
async function settleTopAsync(opts) {
  const o = opts || {};
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const n = undoStack.length;
  if (!n) return;
  const L = undoStack[n - 1];
  if (L.settled) return;
  const curNames = sheets.map(s => s.name).join('\u0001');
  const keys = dirtyKeys;
  dirtyKeys = null;
  const byName = {};
  for (let i = 0; i < sheets.length; i++) byName[sheets[i].name] = sheets[i];
  if (baseStruct === null || keys === null) {
    L.ops = []; L.mode = 'diff'; L.degraded = true;
    baseStruct = await structOfSheetsAsync({ yieldTo: yieldTo, signal: signal });
    baseSheets = curNames;
  } else {
    if (curNames !== baseSheets) {
      baseStruct.forEach(function (v, k) { if (!(k.slice(0, k.indexOf('\u0001')) in byName)) keys.add(k); });
    }
    const result = await opsFromDirtyAsync(baseStruct, keys, byName, UNDO_OPS_MAX, { yieldTo: yieldTo, signal: signal });
    if (result.degraded) {
      L.ops = []; L.degraded = true;
      if (result.discardBase) { baseStruct = null; baseSheets = ''; }
    } else L.ops = result.ops;
    L.mode = 'diff';
    baseSheets = curNames;
  }
  L.afterMeta = metaStr();
  L.settled = true;
  if (L.degraded) toast('本次操作改动过大，已超出单步撤销上限，这一步将无法回退');
}

/* 撤销 / 重做时同步把增量基线滚到对应一侧，免得下次 pushUndo 又整表重建 */
function rollBase(ops, dir) {
  if (baseStruct === null) return;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i], t = dir === 1 ? op.after : op.before;
    if (t) baseStruct.set(op.k, copyStruct(t)); else baseStruct.delete(op.k);
  }
}
function undo() {
  /* S6.11：全表异步操作进行中时拒绝撤销（避免与写回阶段交错） */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  if (!undoStack.length) { toast('没有可撤销的操作'); return; }
  settleTop();
  const L = undoStack.pop();
  if (L.degraded) { baseStruct = null; baseSheets = ''; dirtyKeys = null; updateUndoBtns(); toast('这一步改动过大，已无法回退'); return; }
  assertCellOpsLoaded(L.ops);
  restoreMeta(L.beforeMeta);
  applyCellOps(L.ops, -1);
  rollBase(L.ops, -1);
  invalidateGraph();          /* 撤销直接改回 cells 的公式文本，依赖图作废，下一次编辑或重算自动重建 */
  dirtyKeys = null;
  redoStack.push(L);
  refreshView();
}
function redo() {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  if (!redoStack.length) { toast('没有可恢复的操作'); return; }
  settleTop();
  const L = redoStack.pop();
  if (L.degraded) { baseStruct = null; baseSheets = ''; dirtyKeys = null; updateUndoBtns(); toast('这一步改动过大，已无法恢复'); return; }
  assertCellOpsLoaded(L.ops);
  restoreMeta(L.afterMeta);
  applyCellOps(L.ops, 1);
  rollBase(L.ops, 1);
  invalidateGraph();          /* 重做同样直接改 cells 的公式文本，依赖图作废，下一次编辑或重算自动重建 */
  dirtyKeys = null;
  undoStack.push(L);
  refreshView();
}
function updateUndoBtns() {
  const u = document.getElementById('btnUndoTop'), r = document.getElementById('btnRedoTop');
  u.classList.toggle('dis', !undoStack.length);
  r.classList.toggle('dis', !redoStack.length);
}
let saveTimer = null;
function autoSaveHint() {
  const dot = document.getElementById('dirtyDot');
  if (dot) dot.style.background = '#f0a92b';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (dot) dot.style.background = '#35b76a'; }, 900);
  /* S6.42：这次改动算「有未保存内容」→ 触发自动保存计时（backend.js 提供实现） */
  if (typeof beAutoSaveMarkDirty === 'function') beAutoSaveMarkDirty();
}
/* =======================================================================
   剪贴板
   ======================================================================= */
let clipData = null;
function selSnapshot() {
  const ns = normSel(), rows = [];
  for (let r = ns.r1; r <= ns.r2; r++) {
    const row = [];
    for (let c = ns.c1; c <= ns.c2; c++) {
      const ct = getCell(r, c);
      row.push(ct ? { v: ct.v, f: ct.f, s: internStyle(ct.s) } : null);
    }
    rows.push(row);
  }
  return { rows: rows, r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2 };
}
function tsvOf(snap) {
  return snap.rows.map(row => row.map(x => x ? (x.f || (x.v === undefined ? '' : String(x.v))) : '').join('\t')).join('\n');
}
function copySel(cut) {
  const snap = selSnapshot();
  clipData = snap;
  const txt = tsvOf(snap);
  try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt); } catch (e) { }
  toast(cut ? '已剪切 ' + snap.rows.length + ' 行' : '已复制 ' + snap.rows.length + ' 行 × ' + (snap.c2 - snap.c1 + 1) + ' 列');
  if (cut) clearSel('content');
}
function clearSel(mode) {
  /* S6.27：全表异步操作进行中时拒绝本命令——
     异步操作会分片让出主线程，期间用户若触发别的写命令，
     两者的写回会交错，结果不可预期（旧的会被覆盖或覆盖新的）。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  const ns = normSel(), sh = CS(), st = sh._store;
  pushUndo();
  /* S6.20：改用不物化的矩形遍历 + 存储层写入。
     原实现逐格 getCell——那会把整个选区物化成 live 活对象
     （30 万行 × 4 列实测多出 120 万个、堆 +206 MB），而且清除后这些格还在 live 里。 */
  /* 只收集坐标（扁平数组），字段在写回时再读——
     每格建一个 8 元素数组会让大选区多分配几万个临时对象（实测 12 万格时明显变慢）。
     写回时重读是安全的：每格只写一次，别的格的写入不影响它。 */
  const coords = [];
  st.eachInRange(ns.r1, ns.c1, ns.r2, ns.c2, function (r, c) {
    coords.push(r, c);
    markDirtyKey(sh.name, r + '_' + c);
  });
  /* 复用两个 scratch 对象：每格新建两个对象在 12 万格时会带来明显的 GC 压力 */
  const cur = { v: '', f: '', s: null, cmt: '', err: null, link: '' };
  const out = { v: '', f: '', s: null, cmt: '', err: null, link: '' };
  for (let i = 0; i < coords.length; i += 2) {
    const r = coords[i], c = coords[i + 1];
    st.readFields(r, c, cur);
    let v = cur.v, f = cur.f, s = cur.s, cmt = cur.cmt, err = cur.err, link = cur.link;
    if (mode === 'content' || mode === 'all') { v = ''; f = ''; err = null; }
    if (mode === 'format' || mode === 'all') s = null;
    if (mode === 'comment' || mode === 'all') cmt = '';
    /* 与旧实现同一判定：v/f/s/cmt 全空即整格删除（注意 err/link 不计入，旧行为如此） */
    if (!v && !f && !s && !cmt) { st.remove(r * st.maxc + c); continue; }
    out.v = v; out.f = f; out.s = s; out.cmt = cmt; out.err = err; out.link = link;
    st.putBulkOverride(r, c, out);
  }
  /* S6.33：多格改动后的全量重算改异步（原先同步独占主线程，10 万公式格约 421 ms）。
     返回 Promise，调用方需要「重算后的值」时可以 await（本函数的返回值语义由此明确）。 */
  return rsRecalcThen(function () { renderGrid(); });
}
function pasteClip() {
  /* S6.27：全表异步操作进行中时拒绝本命令——
     异步操作会分片让出主线程，期间用户若触发别的写命令，
     两者的写回会交错，结果不可预期（旧的会被覆盖或覆盖新的）。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  function apply(snap) {
    pushUndo();
    const s = CS(), base = s.active;
    if (typeof ensureGridRows === 'function') ensureGridRows(base.r + snap.rows.length, base.c + (snap.rows[0] ? snap.rows[0].length : 1));
    for (let i = 0; i < snap.rows.length; i++) for (let j = 0; j < snap.rows[i].length; j++) {
      const r = base.r + i, c = base.c + j;
      if (r >= MAXR || c >= MAXC) continue;
      const src = snap.rows[i][j];
      const st = s._store;
      /* S6.21：目标格改用 putBulkOverride 直写列块，不再逐格 ensureCell
         （那会把整个粘贴区域物化成 live 活对象）。
         语义照搬旧实现：只写 v/f/s/err，目标的批注与链接保持原样。 */
      const keepCmt = st.readCmt(r, c), keepLink = st.readLink(r, c);
      if (src) {
        if (src.f) {
          let f = src.f;
          if (i || j) f = f.replace(/(\$?)([A-Z]{1,3})(\$?)([0-9]+)/g, function (all, d1, col, d2, row) {
            const nc = d1 ? col : colName(colIndex(col) + j);
            const nr = d2 ? row : (parseInt(row, 10) + i);
            return d1 + nc + d2 + nr;
          });
          st.putBulkOverride(r, c, { v: src.v, f: f, s: src.s, cmt: keepCmt, err: st.readErr(r, c), link: keepLink });
          markDirtyKey(s.name, r + '_' + c);
          computeCell(r, c);
        } else {
          st.putBulkOverride(r, c, { v: src.v, f: '', s: src.s, cmt: keepCmt, err: null, link: keepLink });
          markDirtyKey(s.name, r + '_' + c);
        }
      } else {
        st.putBulkOverride(r, c, { v: '', f: '', s: null, cmt: keepCmt, err: st.readErr(r, c), link: keepLink });
        markDirtyKey(s.name, r + '_' + c);
      }
    }
    /* S6.33：同 clearSel —— 全量重算改异步 */
    return rsRecalcThen(function () { renderGrid(); toast('已粘贴'); });
  }
  /* S6.33：返回 Promise（重算已异步），调用方可 await */
  if (clipData) return apply(clipData);
  else if (navigator.clipboard && navigator.clipboard.readText) {
    navigator.clipboard.readText().then(txt => {
      if (!txt) { toast('剪贴板为空'); return; }
      const lines = txt.replace(/\r/g, '').split('\n');
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      apply({ rows: lines.map(l => l.split('\t').map(v => ({ v: v, f: '', s: null }))), r1: 0, c1: 0, r2: 0, c2: 0 });
    }).catch(() => toast('无法读取系统剪贴板'));
  } else toast('剪贴板为空');
}
/* =======================================================================
   键盘操作
   ======================================================================= */
function goMove(dr, dc, shift) {
  const s = CS();
  const r = clamp(s.active.r + dr, 0, MAXR - 1), c = clamp(s.active.c + dc, 0, MAXC - 1);
  if (shift) { s.sel.r2 = r; s.sel.c2 = c; s.active = { r: r, c: c }; ensureVisible(r, c); renderGrid(); }
  else activateCell(r, c, false);
}
function selectAll() { const s = CS(); s.sel = { r1: 0, c1: 0, r2: MAXR - 1, c2: MAXC - 1 }; s.active = { r: s.active.r, c: s.active.c }; renderGrid(); }
document.addEventListener('keydown', function (e) {
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;
  if (document.querySelector('.dlg')) return;
  const k = e.key;
  if (e.ctrlKey || e.metaKey) {
    const kk = k.toLowerCase();
    if (kk === 'c') { copySel(false); e.preventDefault(); }
    else if (kk === 'x') { copySel(true); e.preventDefault(); }
    else if (kk === 'v') { pasteClip(); e.preventDefault(); }
    else if (kk === 'z') { e.shiftKey ? redo() : undo(); e.preventDefault(); }
    else if (kk === 'y') { redo(); e.preventDefault(); }
    else if (kk === 'a') { selectAll(); e.preventDefault(); }
    else if (kk === 'b') { applyFormat({ b: 1 }); e.preventDefault(); }
    else if (kk === 'i') { applyFormat({ i: 1 }); e.preventDefault(); }
    else if (kk === 'u') { applyFormat({ u: 1 }); e.preventDefault(); }
    else if (kk === 'f') { e.stopPropagation(); document.getElementById('globalSearch').focus(); }
    else if (kk === 's') { e.preventDefault(); if (typeof beSaveWorkbookUI === 'function') beSaveWorkbookUI(); else { toast('工作簿已保存'); autoSaveHint(); } }
    else if (kk === 'k') { openDialog('hyperlinkDlg'); e.preventDefault(); }
    else if (kk === '1') { openDialog('cellFormatDlg'); e.preventDefault(); }
    /* 填充快捷键（对齐 WPS）：Ctrl+D 向下填充、Ctrl+R 向右填充、Ctrl+E 智能填充 */
    else if (kk === 'd') { if (typeof fillCmd === 'function') fillCmd('down'); e.preventDefault(); }
    else if (kk === 'r') { if (typeof fillCmd === 'function') fillCmd('right'); e.preventDefault(); }
    else if (kk === 'e') { if (typeof flashFillRun === 'function') flashFillRun(); e.preventDefault(); }
    return;
  }
  if (e.altKey) return;
  switch (k) {
    case 'ArrowUp': goMove(-1, 0, e.shiftKey); e.preventDefault(); break;
    case 'ArrowDown': goMove(1, 0, e.shiftKey); e.preventDefault(); break;
    case 'ArrowLeft': goMove(0, -1, e.shiftKey); e.preventDefault(); break;
    case 'ArrowRight': goMove(0, 1, e.shiftKey); e.preventDefault(); break;
    case 'Enter': { const s = CS(); activateCell(clamp(s.active.r + (e.shiftKey ? -1 : 1), 0, MAXR - 1), s.active.c, false); e.preventDefault(); break; }
    case 'Tab': { const s = CS(); activateCell(s.active.r, clamp(s.active.c + (e.shiftKey ? -1 : 1), 0, MAXC - 1), false); e.preventDefault(); break; }
    case 'Delete':
    case 'BackSpace': clearSel('content'); e.preventDefault(); break;
    case 'F2': startEdit(); e.preventDefault(); break;
    case 'F4': toggleAbsRefs(); e.preventDefault(); break;
    case 'F5': { const s = CS(); activateCell(0, s.active.c, false); e.preventDefault(); break; }
    case 'Home': { const s = CS(); activateCell(e.ctrlKey ? 0 : s.active.r, 0, false); e.preventDefault(); break; }
    case 'End': { const s = CS(), last = MAXC - 1; if (e.ctrlKey) { activateCell(MAXR - 1, last, false); } else { activateCell(s.active.r, last, false); } e.preventDefault(); break; }
    case 'PageUp': { const s = CS(), step = Math.max(1, Math.floor(gscroll.clientHeight / ROW_H)); activateCell(clamp(s.active.r - step, 0, MAXR - 1), s.active.c, false); e.preventDefault(); break; }
    case 'PageDown': { const s = CS(), step = Math.max(1, Math.floor(gscroll.clientHeight / ROW_H)); activateCell(clamp(s.active.r + step, 0, MAXR - 1), s.active.c, false); e.preventDefault(); break; }
    case 'Escape': if (editing) cancelEdit(); hideMenus(); break;
    default:
      if (k.length === 1 && !e.ctrlKey && !e.metaKey) { startEdit(k); e.preventDefault(); }
  }
}, true);
function toggleAbsRefs() { toast('切换引用方式（相对/绝对）'); }
/* 名称框 & 编辑栏 */
const nameBox = document.getElementById('nameBox');
const fxInput = document.getElementById('fxInput');
nameBox.addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  const v = nameBox.value.trim();
  const m = /^([A-Za-z]{1,3})([0-9]+)(?::([A-Za-z]{1,3})([0-9]+))?$/.exec(v.replace(/\$/g, ''));
  if (!m) { toast('请输入有效地址，如 A1 或 A1:C5'); return; }
  const r1 = parseInt(m[2], 10) - 1, c1 = colIndex(m[1]);
  if (m[3]) { const r2 = parseInt(m[4], 10) - 1, c2 = colIndex(m[3]); CS().sel = { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) }; CS().active = { r: r1, c: c1 }; }
  else CS().sel = { r1: r1, c1: c1, r2: r1, c2: c1 }; CS().active = { r: r1, c: c1 };
  ensureVisible(r1, c1);
  renderGrid();
});
fxInput.addEventListener('keydown', function (e) {
  if (typeof fxHelpKey === 'function' && fxHelpKey(e)) return;
  if (e.key === 'Enter') {
    const s = CS();
    startEdit(fxInput.value); commitEdit(1, 0);
    fxBarDirty = false; syncFxBar(true);
  } else if (e.key === 'Escape') { fxBarDirty = false; fxInput.blur(); syncFxBar(true); }
});
fxInput.addEventListener('input', function () {
  if (editing) editing.box.value = fxInput.value;
  if (typeof fxHelpInput === 'function') fxHelpInput();
});
document.getElementById('fxBtn').addEventListener('click', function () { openDialog('insertFnDlg'); });
document.getElementById('nameBoxWrap').addEventListener('mousedown', function (e) { if (e.target.tagName !== 'INPUT') nameBox.focus(); });
