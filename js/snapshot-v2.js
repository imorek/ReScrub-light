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

/* ===========================================================================
   稀疏层扫描（按列块直读，避免每格 6 次访问器调用）
   ---------------------------------------------------------------------------
   旧实现对列内每一行都调 existsRC + readV/readF/readS/readCmt/readErr/readLink，
   120 万格就是约 720 万次跨层调用；而绝大多数格**没有任何**稀疏字段。
   这里改成按「列 × 块」推进：
     · 整块都没有任何字段索引数组（f/s/cmt/err/link/empty 全为 null）时，
       该块内不可能有稀疏字段——整块跳过；
     · 块内逐行直读字段索引数组取值，不再经过访问器；
     · live 独占的行（不在任何块的有效范围内）按行序单独并入。
   存在性口径与旧实现一致：live 里有该格就算存在；块内用 blkOcc 判定。
   =========================================================================== */
/* live 里的行按列分桶（每列行号升序）：live 可能有百万级，只遍历一次。 */
function snapshotV2LiveRows(st) {
  const byCol = new Map();
  st.live.forEach(function (o, idx) {
    const r = (idx / st.maxc) | 0, c = idx - r * st.maxc;
    let list = byCol.get(c);
    if (!list) { list = []; byCol.set(c, list); }
    list.push(r);
  });
  byCol.forEach(function (list) { list.sort(function (a, b) { return a - b; }); });
  return byCol;
}
/* 一列的稀疏字段扫描游标：每次 step() 处理一个块（或一批 live 独占行）。 */
function snapshotV2ColumnCursor(st, c, n, liveRows, extras, fields) {
  const col = st.cols[c] || [];
  const maxc = st.maxc;
  /* live 行按块区间切分：落在块有效范围内的行随块一起处理，块外的单独成批。 */
  const liveSet = liveRows ? new Set(liveRows) : null;
  let bi = 0, li = 0;
  const liveBeyond = liveRows ? liveRows.filter(function (r) {
    const b = (r / STORE_BLK) | 0, blk = col[b];
    return !blk || r >= b * STORE_BLK + blk.n;
  }) : [];
  function pushField(key, val, row) {
    const def = SNAP_V2_DEFAULTS[key];
    if (val === def || val === undefined) return;
    if (key === 's' && val === null) return;
    extras[key].push([c, row, val]);
  }
  return {
    step: function () {
      if (bi < col.length) {
        const blk = col[bi];
        const base = bi * STORE_BLK;
        bi++;
        if (!blk) return true;
        const hasF = blk.f !== null, hasS = blk.s !== null, hasCmt = blk.cmt !== null,
          hasErr = blk.err !== null, hasLink = blk.link !== null, hasEmpty = blk.empty !== null;
        const liveInBlk = liveRows ? liveRows.filter(function (rr) {
          return rr >= base && rr < base + blk.n;
        }) : [];
        /* 整块无任何字段索引、且块内没有 live 行 → 整块跳过 */
        if (!hasF && !hasS && !hasCmt && !hasErr && !hasLink && !hasEmpty && !liveInBlk.length) return true;
        const cnt = blk.n;
        for (let i = 0; i < cnt; i++) {
          const r = base + i;
          if (r >= n && !liveSet) break;
          const live = st.live.get(r * maxc + c);
          if (live !== undefined) {
            /* live 独占：字段直接取自活对象 */
            if (r >= n) continue;
            const v0 = live.v;
            pushField('f', live.f || '', r);
            pushField('s', live.s === undefined ? null : live.s, r);
            pushField('cmt', live.cmt || '', r);
            pushField('err', live.err === undefined ? null : live.err, r);
            pushField('link', live.link || '', r);
            const allEmpty = (v0 === '' || v0 === null || v0 === undefined) && !live.f && !live.s && !live.cmt && !live.err && !live.link;
            if (allEmpty) extras.empty.push([c, r]);
            continue;
          }
          if (r >= n) continue;
          const occ = blkOcc(blk, i);
          if (!occ) continue;
          const v0 = blk.tag[i] === 1 ? blk.num[i] : (blk.tag[i] === 2 ? st.strTab[blk.vstr[i]] : '');
          const f0 = hasF && blk.f[i] >= 0 ? st.strTab[blk.f[i]] : '';
          const s0 = hasS ? styleAtId(blk.s[i]) : null;
          const cmt0 = hasCmt && blk.cmt[i] >= 0 ? st.strTab[blk.cmt[i]] : '';
          const err0 = hasErr && blk.err[i] >= 0 ? st.strTab[blk.err[i]] : null;
          const link0 = hasLink && blk.link[i] >= 0 ? st.strTab[blk.link[i]] : '';
          pushField('f', f0, r);
          pushField('s', s0, r);
          pushField('cmt', cmt0, r);
          pushField('err', err0, r);
          pushField('link', link0, r);
          const allEmpty = (v0 === '' || v0 === null || v0 === undefined) && !f0 && !s0 && !cmt0 && !err0 && !link0;
          if (allEmpty) extras.empty.push([c, r]);
        }
        return true;
      }
      if (li < liveBeyond.length) {
        const r = liveBeyond[li++];
        if (r >= n) return true;
        const live = st.live.get(r * maxc + c);
        if (live === undefined) return true;
        const v0 = live.v;
        pushField('f', live.f || '', r);
        pushField('s', live.s === undefined ? null : live.s, r);
        pushField('cmt', live.cmt || '', r);
        pushField('err', live.err === undefined ? null : live.err, r);
        pushField('link', live.link || '', r);
        const allEmpty = (v0 === '' || v0 === null || v0 === undefined) && !live.f && !live.s && !live.cmt && !live.err && !live.link;
        if (allEmpty) extras.empty.push([c, r]);
        return true;
      }
      return false;
    }
  };
}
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
  /* S6.39：一次扫出 live 中每列的最大行，避免每个列重复全量扫 live */
  const liveMaxRow = new Map();
  st.live.forEach(function (cell, idx) {
    const rr = (idx / st.maxc) | 0, cc = idx - rr * st.maxc;
    const cur = liveMaxRow.get(cc);
    if (cur === undefined || rr > cur) liveMaxRow.set(cc, rr);
  });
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
    /* S6.39：同异步版 —— live 的每列最大行一次扫出，避免每列重复全量扫 live */
    const lm = liveMaxRow.get(c);
    if (lm !== undefined && lm > last) last = lm;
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
  const liveByCol = snapshotV2LiveRows(st);
  for (let ci = 0; ci < colIndex.length; ci++) {
    const c = colIndex[ci], n = colLen[ci];
    const cur = snapshotV2ColumnCursor(st, c, n, liveByCol.get(c), extras, fields);
    while (cur.step()) { /* 排干游标 */ }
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
  /* S6.39：一次扫出 live 中每列的最大行，避免每个列重复全量扫 live */
  const liveMaxRow = new Map();
  st.live.forEach(function (cell, idx) {
    const rr = (idx / st.maxc) | 0, cc = idx - rr * st.maxc;
    const cur = liveMaxRow.get(cc);
    if (cur === undefined || rr > cur) liveMaxRow.set(cc, rr);
  });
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
    /* S6.39：live 的「每列最大行」一次扫出（liveMaxRow），
       原实现在**每个列**都全量扫一遍 live —— 100 列 × 8 万活对象 = 800 万次；
       在真实浏览器里实测多出 151 ms 的独占（本机 Node 的基准因为总先 compact 而没暴露）。 */
    const lm = liveMaxRow.get(c);
    if (lm !== undefined && lm > last) last = lm;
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
  const liveByCol = snapshotV2LiveRows(st);
  for (let ci = 0; ci < colIndex.length; ci++) {
    const c = colIndex[ci], n = colLen[ci];
    const cur = snapshotV2ColumnCursor(st, c, n, liveByCol.get(c), extras, fields);
    let sliceStart = Date.now();
    while (cur.step()) {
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
  /* W6：锁定区域作为顶层键持久化（为空时输出与旧版逐字节一致） */
  const _hasLocks = typeof LOCK_RANGES !== 'undefined' && Array.isArray(LOCK_RANGES) && LOCK_RANGES.length;
  parts.push(_hasLocks ? '],"locks":' + JSON.stringify(LOCK_RANGES) + ',"cur":' + JSON.stringify(cur) + '}' : '],"cur":' + JSON.stringify(cur) + '}');
  return parts.join('');
}
/* S6.12 异步版整簿紧凑快照：输出与 snapshotCompactJSON 逐字节一致，但分片让出主线程。 */
async function snapshotCompactJSONAsync(arr, cur, opts) {
  const parts = ['{"v":2,"sheets":['];
  for (let i = 0; i < arr.length; i++) {
    if (i) parts.push(',');
    await sheetCompactJsonIntoAsync(parts, arr[i], opts);
  }
  /* W6：锁定区域作为顶层键持久化（为空时输出与旧版逐字节一致） */
  const _hasLocks = typeof LOCK_RANGES !== 'undefined' && Array.isArray(LOCK_RANGES) && LOCK_RANGES.length;
  parts.push(_hasLocks ? '],"locks":' + JSON.stringify(LOCK_RANGES) + ',"cur":' + JSON.stringify(cur) + '}' : '],"cur":' + JSON.stringify(cur) + '}');
  return parts.join('');
}
