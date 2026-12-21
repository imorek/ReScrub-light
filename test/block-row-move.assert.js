#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/block-row-move.assert.js —— B6 行插入/删除「按块内存搬移」断言
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   · 块级搬移结果与逐格 relayoutCells 逐格一致（插入/删除 × 对齐/非对齐 × 含 live）
 *   · 全字段保真（值 / 公式 / 样式 / 批注 / 链接 / 错误 / 「存在但全空」）
 *   · 对齐情形确实零拷贝（源块对象被新表直接复用）
 *   · 越界丢弃、冷块未加载时明确报错
 *   · 撤销 / 重做往返、存储保持列式、异步与同步一致且确实让出
 * 运行：node test/block-row-move.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
  toast() {}, esc(s) { return String(s == null ? '' : s); },
  RSLog: { error() {}, warn() {}, log() {}, info() {}, debug() {} },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'structure.js', 'block-overflow.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'block-row-move(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail).slice(0, 240) : '')); }
}
const ROWS = 130, COLS = 5;
let seedv = 1;
const R = () => { seedv = (seedv * 1103515245 + 12345) & 0x7fffffff; return seedv / 0x7fffffff; };
function resetUndo() { run('undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets="";dirtyKeys=null;'); }

/* 造随机工作簿：useLive 为真时不做 compact（数据停在 live 活对象里） */
function build(useLive) {
  /* 换表前清掉上一轮遗留的撤销层：否则 pushUndo 会去结算一张已经被换掉的表 */
  resetUndo();
  run(`sheets=[mkSheet("S")];curSheet=0;`);
  ctx.setGridRows(ROWS + 512);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const k = R();
    if (k < 0.18) continue;
    const o = ctx.ensureCell(r, c); o.f = '';
    o.v = (R() < 0.4) ? String((R() * 1000) | 0) : ('t' + r + '_' + c);
    if (R() < 0.2) o.f = '=SUM(A1:B' + (r + 1) + ')';
    if (R() < 0.2) o.s = ctx.internStyle({ b: 1, bg: '#ff0' });
    if (R() < 0.15) o.cmt = 'n' + r;
    if (R() < 0.12) o.link = 'https://x/' + r;
    if (R() < 0.1) o.err = '#VALUE!';
  }
  if (!useLive) ctx.CS()._store.compact();
}
/* 逐格导出全部非空格（含全字段），按坐标排序——结构操作会改表尺寸，只能按坐标比 */
function dump() {
  const st = ctx.CS()._store, out = [];
  st.each(function (r, c, o) {
    out.push(r + '_' + c + '|' + String(st.readV(r, c)) + '|' + String(st.readF(r, c)) +
      '|' + JSON.stringify(st.readS(r, c)) + '|' + st.readCmt(r, c) + '|' + st.readLink(r, c) +
      '|' + String(st.readErr(r, c)));
  });
  out.sort();
  return out.join('\n');
}
function liveCount() { return ctx.CS()._store.live.size; }
/* 逐格 oracle：复刻 insertRows / deleteRows 但走 relayoutCells（旧实现） */
run(`
function _insLegacy(at,n){ pushUndo(); const s=CS(); relayoutCells((r,c)=>[r>=at?r+n:r,c]);
  const nh={}; Object.keys(s.rh).forEach(k=>{const r=+k; nh[r>=at?r+n:r]=s.rh[k];}); s.rh=nh;
  s.merges.forEach(m=>{ if(m.r1>=at){m.r1+=n;m.r2+=n;} else if(m.r2>=at)m.r2+=n; }); }
function _delLegacy(at,n){ pushUndo(); const s=CS(); relayoutCells((r,c)=>r>=at+n?[r-n,c]:(r>=at?null:[r,c]));
  const nh={}; Object.keys(s.rh).forEach(k=>{const r=+k; if(r>=at&&r<at+n)return; nh[r>=at+n?r-n:r]=s.rh[k];}); s.rh=nh;
  s.merges=s.merges.filter(m=>!(m.r1>=at&&m.r2<at+n)); s.merges.forEach(m=>{ if(m.r1>=at+n){m.r1-=n;m.r2-=n;} else if(m.r2>=at+n)m.r2-=n; }); }
`);

(async () => {
  /* ---- 1. 块级 vs 逐格（对齐 / 非对齐 × 含 live） ---- */
  const cases = [[0, 1], [100, 100], [100, 1], [13, 7], [49, 204], [7, 293], [129, 5], [0, 100]];
  for (const useLive of [false, true]) {
    let same = 0, total = 0;
    for (const [at, n] of cases) {
      const SD = 33000 + at * 31 + n * 7 + (useLive ? 3 : 0);
      seedv = SD; build(useLive); run(`_insLegacy(${at},${n})`); const s1 = dump();
      seedv = SD; build(useLive); ctx.insertRows(at, n); const b1 = dump();
      seedv = SD; build(useLive); run(`_delLegacy(${at},${n})`); const s2 = dump();
      seedv = SD; build(useLive); ctx.deleteRows(at, n); const b2 = dump();
      total += 2; if (s1 === b1) same++; if (s2 === b2) same++;
    }
    ok(same === total, `插入/删除 × ${cases.length} 组（live=${useLive ? 1 : 0}）与逐格实现逐格一致`, { same: same, total: total });
  }

  /* ---- 2. 全字段保真：值 / 样式 / 批注 / 链接 / 公式 / 错误 / 存在但全空 逐项随行平移 ---- */
  {
    resetUndo();
    run(`sheets=[mkSheet("S")];curSheet=0;`);
    ctx.setGridRows(600);
    const st = ctx.CS()._store;
    st.putBulk(0, 0, { v: '文本A', s: ctx.internStyle({ b: 1 }) });   // 值 + 样式
    st.putBulk(1, 2, { cmt: '批注X' });                                // 批注
    st.putBulk(2, 0, { link: 'https://a/b' });                         // 链接
    st.putBulk(2, 3, { f: '=A1+1' });                                  // 公式
    st.putBulk(3, 4, { err: '#DIV/0!' });                              // 错误
    st.putBulk(4, 1, {});                                              // 存在但各字段全空
    ctx.insertRows(1, 100);                                            // 行 1 起插入 100 行
    const st3 = ctx.CS()._store;
    ok(String(st3.readV(0, 0)) === '文本A', '值随行平移（行 0 不动）');
    ok(JSON.stringify(st3.readS(0, 0)) === JSON.stringify(ctx.internStyle({ b: 1 })), '样式随行平移（行 0 不动）');
    ok(st3.readCmt(101, 2) === '批注X', '批注随行平移（行 1 → 行 101）', { got: st3.readCmt(101, 2) });
    ok(st3.readLink(102, 0) === 'https://a/b', '链接随行平移（行 2 → 行 102）', { got: st3.readLink(102, 0) });
    ok(String(st3.readF(102, 3)) === '=A1+1', '公式随行平移（行 2 → 行 102）', { got: String(st3.readF(102, 3)) });
    ok(st3.readErr(103, 4) === '#DIV/0!', '错误值随行平移（行 3 → 行 103）', { got: st3.readErr(103, 4) });
    ok(ctx.CS().cells['104_1'] !== undefined, '「存在但各字段全空」的格也随行平移（行 4 → 行 104）');
    ok(ctx.CS().cells['1_0'] === undefined, '插入区域为空（行 1 未被写入）');
  }

  /* ---- 3. 对齐情形零拷贝：源块对象被新表直接复用 ---- */
  {
    resetUndo();
    run(`sheets=[mkSheet("S")];curSheet=0;`);
    ctx.setGridRows(1000);
    const big = ctx.CS()._store;
    for (let r = 0; r < 400; r++) big.putBulk(r, 0, { v: 'v' + r, f: '' });   // 覆盖块 0..3
    const ref2 = big.cols[0][2], ref3 = big.cols[0][3];
    ok(!!ref2 && !!ref3, '（前置）块 2 / 块 3 都非空');
    ctx.insertRows(200, 100);                       // 对齐：块 2 → 块 3，块 3 → 块 4
    const ns = ctx.CS()._store;
    ok(ns.cols[0][3] === ref2, '对齐插入：源块 2 被新表直接复用（零拷贝）');
    ok(ns.cols[0][4] === ref3, '对齐插入：源块 3 被新表直接复用（零拷贝）');
    resetUndo();
    run(`sheets=[mkSheet("S")];curSheet=0;`);
    ctx.setGridRows(1000);
    const big2 = ctx.CS()._store;
    for (let r = 0; r < 400; r++) big2.putBulk(r, 0, { v: 'v' + r, f: '' });
    const rr2 = big2.cols[0][2];
    ctx.insertRows(200, 37);                        // 非对齐：块被拆成两段重写
    const ns2 = ctx.CS()._store;
    ok(ns2.cols[0][3] !== rr2, '非对齐插入：边界块被拆分重写（不复用旧块对象）');
    ok(String(ns2.readV(200, 0)) === '', '插入区域为空（对齐插入区 200..299）', { got: String(ns2.readV(200, 0)) });
    ok(String(ns2.readV(299, 0)) === 'v262', '非对齐插入后行号平移正确（行 299 = 原行 262）', { got: String(ns2.readV(299, 0)) });
  }

  /* ---- 4. 越界丢弃：插入超过容量时尾部格被丢弃且不越界写 ---- */
  {
    run(`sheets=[mkSheet("S")];curSheet=0;`);
    ctx.setGridRows(600);
    for (let r = 0; r < 130; r++) ctx.CS()._store.putBulk(r, 0, { v: 'v' + r, f: '' });
    const cap = ctx.CS()._store.maxr;
    let threw = null;
    try { ctx.insertRows(100, cap + 50); } catch (e) { threw = e; }
    const st = ctx.CS()._store;
    ok(!threw, '插入行数超过容量不抛错（与原实现一致：越界格被丢弃）', threw && String(threw.message));
    ok(st.readV(99, 0) === 'v99', '容量内未移动的行保持原值', { got: st.readV(99, 0) });
    ok(st.readV(cap - 1, 0) === '', '越界区域为空（没有越界写入）', { got: st.readV(cap - 1, 0) });
  }

  /* ---- 5. 撤销 / 重做往返 ---- */
  {
    for (const [at, n] of [[100, 100], [13, 7]]) {
      seedv = 8080 + at; build(true); const before = dump();
      ctx.insertRows(at, n); const mid = dump();
      ctx.undo(); const back = dump();
      ctx.redo(); const again = dump();
      ok(back === before, `插入(${at},${n})撤销回到操作前`);
      ok(again === mid, `插入(${at},${n})重做回到操作后`);
    }
    for (const [at, n] of [[100, 100], [13, 7]]) {
      seedv = 9090 + at; build(true); const before = dump();
      ctx.deleteRows(at, n); const mid = dump();
      ctx.undo(); const back = dump();
      ctx.redo(); const again = dump();
      ok(back === before, `删除(${at},${n})撤销回到操作前`);
      ok(again === mid, `删除(${at},${n})重做回到操作后`);
    }
  }

  /* ---- 6. 存储保持列式 + 异步一致 + 让出 ---- */
  {
    seedv = 6060; build(true);
    ok(liveCount() > 0, '（前置）造出的表确实含 live 活对象', { live: liveCount() });
    ctx.insertRows(50, 100);
    ok(liveCount() === 0, '块级搬移后 live 活对象归零（存储保持列式）', { live: liveCount() });

    seedv = 6161; build(true); ctx.insertRows(100, 100); const a = dump();
    seedv = 6161; build(true); await ctx.insertRowsAsync(100, 100, {}); const b = dump();
    ok(a === b, '异步插入行与同步逐格一致');

    /* 让出探针：小表搬移太快不会让出，改用 2 万行 × 8 列并压紧时间预算 */
    resetUndo();
    run(`sheets=[mkSheet("S")];curSheet=0;`);
    ctx.setGridRows(20000 + 512);
    { const big = ctx.CS()._store; for (let r = 0; r < 20000; r++) for (let c = 0; c < 8; c++) big.putBulk(r, c, { v: 'v' + r + '_' + c, f: '' }); }
    let beats = 0;
    const hb = setInterval(() => { beats++; }, 1);
    await ctx.insertRowsAsync(0, 300, { sliceMs: 1 });
    clearInterval(hb);
    ok(beats > 0, '异步结构操作期间事件循环得到执行', { beats: beats });
  }

  /* ---- 7. 冷块：真实换出后搬移要明确报错；全部换入后搬移结果与从未换出一致 ---- */
  {
    /* 数据放在块 2..4（列 0..3），冷块换出后它们不在内存里 */
    async function buildCold(evict) {
      resetUndo();
      run(`sheets=[mkSheet("S")];curSheet=0;`);
      ctx.setGridRows(600);
      const st = ctx.CS()._store;
      for (let r = 200; r < 400; r++) for (let c = 0; c < 4; c++) st.putBulk(r, c, { v: '值' + r + '_' + c, f: '' });
      st.compact();
      if (evict) {
        run('blockOverflowSetAdapter(blockOverflowMemoryAdapter());');
        await ctx.blockOverflowEvictSheet(ctx.CS(), null);
      }
      return ctx.CS()._store;
    }
    /* (a) 有未加载冷块 → 搬移明确报错（不静默算错） */
    await buildCold(true);
    ok(ctx.CS()._store.cold.size > 0, '（前置）冷块确实存在于 IndexedDB 侧', { cold: ctx.CS()._store.cold.size });
    let e = null;
    try { ctx.insertRows(0, 10); } catch (err) { e = err; }
    ok(!!e && e.coldBlock === true, '存在未加载冷块时插入行抛出明确的冷块错误', e && String(e.message));
    resetUndo();
    /* (b) 全部换入后搬移 == 从未换出的搬移 */
    await buildCold(true);
    await ctx.CS()._store.loadAll();
    ctx.insertRows(0, 10); const a = dump();
    await buildCold(false);
    ctx.insertRows(0, 10); const b = dump();
    ok(a === b, '冷块全部换入后插入行与「从未换出」逐格一致', { a: a.slice(0, 80), b: b.slice(0, 80) });
    /* (c) 换出 → 换入 → 删除行同样一致 */
    await buildCold(true);
    await ctx.CS()._store.loadAll();
    ctx.deleteRows(210, 30); const c1 = dump();
    await buildCold(false);
    ctx.deleteRows(210, 30); const c2 = dump();
    ok(c1 === c2, '冷块全部换入后删除行与「从未换出」逐格一致', { a: c1.slice(0, 80), b: c2.slice(0, 80) });
  }

  console.log('\n=== B6 块级行搬移断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
