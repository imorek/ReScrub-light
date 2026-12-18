#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/live-bloat-guard.assert.js —— S6.39 / S6.40「不得物化 live」回归门禁
 * ---------------------------------------------------------------------------
 * 背景：S6.39/S6.40 之前有两处**把整片格物化进 live 活对象**的写法，
 *       而且 Node 侧的基准一直看不出来（因为基准总先 compact，把 live 清空）：
 *
 *   ① 紧凑快照 v2：列长度循环里**每个列**都全量扫一遍 live
 *      → 100 列 × 8 万活对象 = 800 万次 → 真实浏览器实测多出 151 ms 的独占。
 *   ② 排序写回：逐格 ensureCell → 整个排序范围变成 live
 *      → 8 万格实测 live=80000 → 随后的快照慢 20 倍（175 ms vs 8 ms）。
 *
 * 本测试**不靠计时**（计时会抖），而是数「live 被访问了多少次」与「live 里剩多少格」，
 *       判定口径确定、可重复。
 * 运行：node test/live-bloat-guard.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
  toast() {},
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'charts.js', 'snapshot-v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'live-bloat-guard(vm)' });

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const ROWS = 2000, COLS = 4;

function seed() {
  run('sheets=[mkSheet("S")];curSheet=0;');
  ctx.setGridRows(ROWS + 2);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const o = ctx.ensureCell(r, c);
      o.v = c === 0 ? String((ROWS - r) * 3 % 97) : ('v' + r + '_' + c);
      o.f = '';
    }
  }
  ctx.CS()._store.compact();
}

/* 把 live 的 forEach 包一层计数器（快照内部对 live 的遍历都会经过它） */
function countLiveVisits(fn) {
  const st = ctx.CS()._store;
  const orig = st.live.forEach.bind(st.live);
  let visits = 0;
  st.live.forEach = function (cb, thisArg) {
    return orig(function (v, k) { visits++; return cb.call(thisArg, v, k); }, thisArg);
  };
  try { fn(); } finally { st.live.forEach = orig; }
  return visits;
}

(async () => {
  /* ============ ① 排序写回不得物化 live（S6.40） ============ */
  {
    seed();
    ctx.CS().sel = { r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 };
    await ctx.rsSortAsync(0, false, false, ctx.CS().sel, {});
    const live = ctx.CS()._store.live.size;
    ok(live <= 4, '排序写回后 live 里几乎不剩活对象（直写列块）', { live });
    ok(live * 10 < ROWS * COLS, '排序写回后 live 规模远小于排序范围（不成平方级）',
      { live, cells: ROWS * COLS });
  }

  /* ============ ② 同步排序同样不得物化 live ============ */
  {
    seed();
    ctx.CS().sel = { r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 };
    run('doSort(0, false, false, CS().sel)');
    const live = ctx.CS()._store.live.size;
    ok(live <= 4, '同步排序写回后 live 里几乎不剩活对象', { live });
  }

  /* ============ ③ 排序结果必须仍然正确（不能为了不物化而丢数据） ============ */
  {
    seed();
    ctx.CS().sel = { r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 };
    await ctx.rsSortAsync(0, false, false, ctx.CS().sel, {});
    /* 第一列升序（排序键取自 (ROWS-r)*3%97，值本身就非严格递增，改用读回校验） */
    const vals = [];
    for (let r = 0; r < ROWS; r++) vals.push(ctx.getCell(r, 0).v);
    const sorted = vals.slice().sort((a, b) => (Number(a) - Number(b)));
    ok(JSON.stringify(vals) === JSON.stringify(sorted), '排序后第一列确实升序（数据没丢、没乱）',
      { head: vals.slice(0, 5) });
    /* 第二列是行标识，排序后应当是一个**排列**（每个原值恰好出现一次） */
    const ids = [];
    for (let r = 0; r < ROWS; r++) ids.push(ctx.getCell(r, 1).v);
    ok(new Set(ids).size === ROWS, '第二列排序后仍是一个完整排列（没有覆盖/丢失行）',
      { uniq: new Set(ids).size, rows: ROWS });
  }

  /* ============ ④ v2 快照对 live 的遍历次数必须是线性（S6.39） ============ */
  {
    seed();
    /* 制造一批 live 活对象（模拟交互期未 compact 的状态） */
    for (let i = 0; i < 3000; i++) {
      const o = ctx.ensureCell(i, 1);
      o.v = 'live' + i; o.f = '';
    }
    const liveSize = ctx.CS()._store.live.size;
    ok(liveSize >= 3000, '前置条件：live 里有足够的活对象', { liveSize });
    const visits = countLiveVisits(() => { run('snapshotCompact()'); });
    ok(visits <= liveSize * 3 + 50,
      'v2 快照对 live 的遍历次数是线性的（不是「每列扫一遍」的平方级）',
      { visits, liveSize, cols: COLS });
    /* 换算成列数维度：旧实现是 visits ≈ liveSize × 列数 */
    ok(visits < liveSize * COLS,
      '旧实现会访问 liveSize × 列数次；现实现明显更少',
      { visits, oldEstimate: liveSize * COLS });
  }

  /* ============ ⑤ 异步 v2 快照同样不得物化 live ============ */
  {
    seed();
    const before = ctx.CS()._store.live.size;
    await ctx.snapshotCompactAsync({});
    const after = ctx.CS()._store.live.size;
    ok(after <= before, '异步 v2 快照不会新增 live 活对象', { before, after });
  }

  /* ============ ⑥ 快照结果与不物化前的实现逐字节一致（回归自检） ============ */
  {
    seed();
    const a = run('snapshotCompact()');
    /* 造 live 后再拍一次：内容必须完全一致 */
    /* 用**相同的值**在 live 里重建同样的格：快照结果必须逐字节一致 */
    for (let i = 0; i < 500; i++) { const o = ctx.ensureCell(i, 1); o.v = 'v' + i + '_1'; o.f = ''; }
    const b = run('snapshotCompact()');
    ok(a === b, 'live 与非 live 两种状态下，v2 快照逐字节一致', { aLen: a.length, bLen: b.length });
  }

  console.log('\n=== live 膨胀门禁断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
