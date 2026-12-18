/* ===========================================================================
 * snapshot-v2.js —— S6.3 紧凑快照格式（列式 + 稀疏字段覆盖层）
 * ---------------------------------------------------------------------------
 * v1 快照每格都写 6 个字段名（{"v":…,"f":…,"s":…,"cmt":…,"err":…,"link":…}），
 * 120 万格时键名本身占了绝大部分体积，JSON.parse 也被这些重复键拖慢。
 *
 * v2 改成「每表按列存值 + 稀疏字段另存」：
 *   { v:2, sheets:[ { name, meta…, cols:[[v…],[v…]], extras:{f:[[c,r,v]…], s:…, cmt:…, err:…, link:…} } ], cur }
 *   · cols[c][r] = 该格的值（空串表示空）；
 *   · extras 只记录非默认字段（公式/样式/批注/错误/链接），条目为 [列,行,值]；
 *     empty 单独记录「存在但全空」的格（[列,行]），用于保留空值格的存在性；
 *   · 空表不写 cols 行，容量按实际最高行推断（与 restore 的预扫一致）。
 *
 * 兼容边界：
 *   · snapshot() 仍返回 v1 字符串——它被流程包（外部可分享）、记录器、填充回退共同消费，
 *     改格式会破坏这些既有契约；
 *   · 新增 snapshotCompact() / restoreAny()：v2 只用于内部持久化（IndexedDB）与
 *     任何愿意显式选择紧凑格式的调用点；
 *   · restore() 同时接受 v1 / v2，按 "v" 字段判别，老快照照常可恢复。
 * ========================================================================== */
'use strict';

/* 单元格字段默认值：与 v1 的 cellJsonText 判定一致（空串 / null）。 */
const SNAP_V2_DEFAULTS = { f: '', s: null, cmt: '', err: null, link: '' };

/* 一张表的紧凑 JSON 片段。meta 字段沿用 v1 的 for..in 规则（跳过 _ 前缀与 cells）。 */
function sheetCompactJsonInto(parts, sh) {
  const st = sh._store;
  parts.push('{');
  let first = true;
  for (const k in sh) {
    if (k === 'cells' || k === 'cols' || k === 'colIndex' || k === 'extras' || k.charAt(0) === '_') continue;
    const val = sh[k];
    if (val === undefined || typeof val === 'function') continue;
    if (!first) parts.push(',');
    parts.push(JSON.stringify(k) + ':' + JSON.stringify(val));
    first = false;
  }
  /* 每列的有效行数：按「存在性」算——存在但全空的格也要占一行，
     否则该格在恢复后会连同存在性一起丢失。
     空列整列不写（colIndex 记录实际列号），稀疏表不会被 100 个 [] 撑大。
     性能：不能用「每列从 maxr-1 往下扫 existsRC」——100 列 × 30 万行就是 3000 万次调用；
     这里按列块直读一遍 tag/字段索引，顺带得到该列最后占用行。 */
  const cols = [], colLen = [], colIndex = [];
  for (let c = 0; c < st.maxc; c++) {
    const col = st.cols[c] || [];
    let last = -1;
    /* 一列可能跨多个行块（STORE_BLK=100），从后往前找最后占用行 */
    for (let bi = col.length - 1; bi >= 0; bi--) {
      const blk = col[bi];
      if (!blk) continue;
      for (let r = blk.n - 1; r >= 0; r--) {
        const has = blk.tag[r] !== 0 ||
          (blk.f !== null && blk.f[r] >= 0) || (blk.s !== null && blk.s[r] > 0) ||
          (blk.cmt !== null && blk.cmt[r] >= 0) || (blk.err !== null && blk.err[r] >= 0) ||
          (blk.link !== null && blk.link[r] >= 0) ||
          (blk.empty !== null && blk.empty[r] === 1);
        if (has) { last = bi * STORE_BLK + r; break; }
      }
      if (last >= 0) break;
    }
    /* live 里的格（交互期未 compact）可能落在列块之外：只延长它自己那一列，
       不能把别的列的行数也拉长（否则数组被大量空串填充，体积反增）。 */
    st.live.forEach(function (o, idx) {
      const rr = (idx / st.maxc) | 0, cc = idx - rr * st.maxc;
      if (cc === c && rr > last) last = rr;
    });
    if (last >= 0) { colIndex.push(c); colLen.push(last + 1); }
  }
  const maxLen = colLen.reduce((a, b) => (b > a ? b : a), 0);
  if (!first) parts.push(',');
  first = false;
  parts.push('"colIndex":' + JSON.stringify(colIndex) + ',"cols":[');
  for (let ci = 0; ci < colIndex.length; ci++) {
    if (ci) parts.push(',');
    const c = colIndex[ci], n = colLen[ci], arr = new Array(n);
    const col = st.cols[c] || [];
    for (let r = 0; r < n; r++) {
      let v;
      const live = st.live.get(r * st.maxc + c);
      if (live !== undefined) {
        v = live.v;
      } else {
        v = '';
        const bi = (r / STORE_BLK) | 0, blk = col[bi];
        if (blk) {
          const li = r - bi * STORE_BLK;
          if (blk.tag[li] === 1) v = blk.num[li];
          else if (blk.tag[li] === 2) v = st.strTab[blk.vstr[li]];
        }
      }
      arr[r] = (v === '' || v === null || v === undefined) ? '' : v;
    }
    parts.push(JSON.stringify(arr));
  }
  parts.push(']');
  /* 稀疏字段覆盖层：只写非默认值，条目为 [列, 行, 值]，按列再行升序。
     empty 单独记「存在但各字段全空」的格——列数组里的 "" 无法区分「空值格」与「不存在」。 */
  const extras = { f: [], s: [], cmt: [], err: [], link: [], empty: [] };
  const fields = ['f', 's', 'cmt', 'err', 'link'];
  for (let ci = 0; ci < colIndex.length; ci++) {
    const c = colIndex[ci], n = colLen[ci];
    for (let r = 0; r < n; r++) {
      /* 存在性用 existsRC：readStruct 对「存在但全空」的格返回 null，会漏掉它。
         existsRC 本身已把 live 计入，所以 live 与列块两种状态都覆盖。 */
      if (!st.existsRC(r, c)) continue;
      const val0 = st.readV(r, c), f0 = st.readF(r, c), s0 = st.readS(r, c),
        cmt0 = st.readCmt(r, c), err0 = st.readErr(r, c), link0 = st.readLink(r, c);
      const vals = { f: f0, s: s0, cmt: cmt0, err: err0, link: link0 };
      for (let fi = 0; fi < fields.length; fi++) {
        const key = fields[fi], val = vals[key];
        const def = SNAP_V2_DEFAULTS[key];
        if (val === def || val === undefined) continue;
        if (key === 's' && val === null) continue;
        extras[key].push([c, r, val]);
      }
      /* 全空判定与 blkOcc 一致：值、公式、样式、批注、错误、链接都为空 */
      const allEmpty = (val0 === '' || val0 === null || val0 === undefined) && !f0 && !s0 && !cmt0 && !err0 && !link0;
      if (allEmpty) extras.empty.push([c, r]);
    }
  }
  const hasExtras = fields.concat(['empty']).some(function (k) { return extras[k].length > 0; });
  if (hasExtras) {
    parts.push(',"extras":{');
    let ef = true;
    for (let fi = 0; fi < fields.length + 1; fi++) {
      const key = fi < fields.length ? fields[fi] : 'empty';
      if (!extras[key].length) continue;
      if (!ef) parts.push(',');
      parts.push(JSON.stringify(key) + ':' + JSON.stringify(extras[key]));
      ef = false;
    }
    parts.push('}');
  }
  parts.push('}');
}

/* S6.12 异步版单表紧凑快照：与 sheetCompactJsonInto 输出逐字节一致，但分片让出主线程。
   同步版有两处重活：每列的值数组构造 + 每个格子的稀疏字段扫描，
   30 万行 × 4 列时整体独占主线程约 644 ms。两处都是「按列、按行」遍历，
   因此可以按行块切分。 */
async function sheetCompactJsonIntoAsync(parts, sh, opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const st = sh._store;
  /* 进来就已取消：立即拒绝，不做无谓的序列化 */
  if (signal && signal.aborted) throw new Error('快照已取消');
  parts.push('{');
  let first = true;
  for (const k in sh) {
    if (k === 'cells' || k === 'cols' || k === 'colIndex' || k === 'extras' || k.charAt(0) === '_') continue;
    const val = sh[k];
    if (val === undefined || typeof val === 'function') continue;
    if (!first) parts.push(',');
    parts.push(JSON.stringify(k) + ':' + JSON.stringify(val));
    first = false;
  }
  /* 列有效长度：与同步版同样从后往前找最后占用行 */
  const cols = [], colLen = [], colIndex = [];
  for (let c = 0; c < st.maxc; c++) {
    const col = st.cols[c] || [];
    let last = -1;
    for (let bi = col.length - 1; bi >= 0; bi--) {
      const blk = col[bi];
      if (!blk) continue;
      for (let r = blk.n - 1; r >= 0; r--) {
        const has = blk.tag[r] !== 0 ||
          (blk.f !== null && blk.f[r] >= 0) || (blk.s !== null && blk.s[r] > 0) ||
          (blk.cmt !== null && blk.cmt[r] >= 0) || (blk.err !== null && blk.err[r] >= 0) ||
          (blk.link !== null && blk.link[r] >= 0) ||
          (blk.empty !== null && blk.empty[r] === 1);
        if (has) { last = bi * STORE_BLK + r; break; }
      }
      if (last >= 0) break;
    }
    st.live.forEach(function (cell, idx) {
      const rr = (idx / st.maxc) | 0, cc = idx - rr * st.maxc;
      if (cc === c && rr > last) last = rr;
    });
    if (last >= 0) { colIndex.push(c); colLen.push(last + 1); }
  }
  const maxLen = colLen.reduce((a, b) => (b > a ? b : a), 0);
  if (!first) parts.push(',');
  first = false;
  parts.push('"colIndex":' + JSON.stringify(colIndex) + ',"cols":[');
  /* 阶段 B：逐列输出值数组（按行块切分，元素逐个 JSON.stringify 与整数组等价） */
  for (let ci = 0; ci < colIndex.length; ci++) {
    if (ci) parts.push(',');
    const c = colIndex[ci], n = colLen[ci];
    const col = st.cols[c] || [];
    parts.push('[');
    let sliceStart = Date.now();
    /* 按「行块」批量 JSON.stringify：逐元素调用 JSON.stringify 会比整数组慢一个量级，
       而一次 stringify 一万行与整列 stringify 的输出完全等价（内层文本相同）。 */
    const CHUNK = 10000;
    let buf = [], firstElem = true;
    const flushBuf = function () {
      if (!buf.length) return;
      const s = JSON.stringify(buf);
      if (!firstElem) parts.push(',');
      parts.push(s.slice(1, -1));   /* 去掉外层方括号，内层逗号由 stringify 自己给 */
      firstElem = false;
      buf = [];
    };
    for (let r = 0; r < n; r++) {
      let v;
      const live = st.live.get(r * st.maxc + c);
      if (live !== undefined) {
        v = live.v;
      } else {
        v = '';
        const bi = (r / STORE_BLK) | 0, blk = col[bi];
        if (blk) {
          const li = r - bi * STORE_BLK;
          if (blk.tag[li] === 1) v = blk.num[li];
          else if (blk.tag[li] === 2) v = st.strTab[blk.vstr[li]];
        }
      }
      buf.push((v === '' || v === null || v === undefined) ? '' : v);
      if (buf.length >= CHUNK) {
        flushBuf();
        if (Date.now() - sliceStart >= sliceMs) {
          if (signal && signal.aborted) throw new Error('快照已取消');
          await yieldTo();
          sliceStart = Date.now();
        }
      }
    }
    flushBuf();
    parts.push(']');
  }
  parts.push(']');
  /* 阶段 C：稀疏字段覆盖层（按列、按行块切分；各字段仍按列序再行序排列） */
  const extras = { f: [], s: [], cmt: [], err: [], link: [], empty: [] };
  const fields = ['f', 's', 'cmt', 'err', 'link'];
  for (let ci = 0; ci < colIndex.length; ci++) {
    const c = colIndex[ci], n = colLen[ci];
    let sliceStart = Date.now();
    for (let r = 0; r < n; r++) {
      if (!st.existsRC(r, c)) {
        if (Date.now() - sliceStart >= sliceMs) { await yieldTo(); sliceStart = Date.now(); }
        continue;
      }
      const val0 = st.readV(r, c), f0 = st.readF(r, c), s0 = st.readS(r, c),
        cmt0 = st.readCmt(r, c), err0 = st.readErr(r, c), link0 = st.readLink(r, c);
      const vals = { f: f0, s: s0, cmt: cmt0, err: err0, link: link0 };
      for (let fi = 0; fi < fields.length; fi++) {
        const key = fields[fi], val = vals[key];
        const def = SNAP_V2_DEFAULTS[key];
        if (val === def || val === undefined) continue;
        if (key === 's' && val === null) continue;
        extras[key].push([c, r, val]);
      }
      const allEmpty = (val0 === '' || val0 === null || val0 === undefined) && !f0 && !s0 && !cmt0 && !err0 && !link0;
      if (allEmpty) extras.empty.push([c, r]);
      if (Date.now() - sliceStart >= sliceMs) {
        if (signal && signal.aborted) throw new Error('快照已取消');
        await yieldTo();
        sliceStart = Date.now();
      }
    }
  }
  const hasExtras = fields.concat(['empty']).some(function (k) { return extras[k].length > 0; });
  if (hasExtras) {
    parts.push(',"extras":{');
    let ef = true;
    for (let fi = 0; fi < fields.length + 1; fi++) {
      const key = fi < fields.length ? fields[fi] : 'empty';
      if (!extras[key].length) continue;
      if (!ef) parts.push(',');
      parts.push(JSON.stringify(key) + ':' + JSON.stringify(extras[key]));
      ef = false;
    }
    parts.push('}');
  }
  parts.push('}');
}

/* 整簿紧凑快照：{v:2,sheets:[…],cur:N} */
function snapshotCompactJSON(arr, cur) {
  const parts = ['{"v":2,"sheets":['];
  for (let i = 0; i < arr.length; i++) {
    if (i) parts.push(',');
    sheetCompactJsonInto(parts, arr[i]);
  }
  parts.push('],"cur":' + JSON.stringify(cur) + '}');
  return parts.join('');
}
/* S6.12 异步版整簿紧凑快照：输出与 snapshotCompactJSON 逐字节一致，但分片让出主线程。 */
async function snapshotCompactJSONAsync(arr, cur, opts) {
  const parts = ['{"v":2,"sheets":['];
  for (let i = 0; i < arr.length; i++) {
    if (i) parts.push(',');
    await sheetCompactJsonIntoAsync(parts, arr[i], opts);
  }
  parts.push('],"cur":' + JSON.stringify(cur) + '}');
  return parts.join('');
}
