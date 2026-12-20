#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/recalc-differential.assert.js —— 异步重算与同步重算的随机对拍
 * ---------------------------------------------------------------------------
 * 背景：S6.9 给全量重算加了异步分片版本，但此前只用手挑的几个公式验证过
 *       （B=A*2、C=B+1）。异步路径涉及「窗口号 / 脏键登记 / 循环回退 / 跨表」
 *       等多处状态，手挑用例覆盖不到那些分支。
 * 本测试用**随机工作簿**做差分对拍：
 *       同一份数据 → 同步 recalcAll() 与异步 recalcAllAsync() → 结果逐格必须一致；
 *       随后改一个输入格，比较两边的增量重算结果也必须一致。
 * 运行：node test/recalc-differential.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast() {}, esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'recalc-differential(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

let seed = 20261218;
const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const COL = n => {
  let s = '';
  n = n + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
const ROWS = 40, COLS = 5;

/* 造一份随机工作簿：两张表 + 各种公式形态 */
function build() {
  run(`sheets=[mkSheet("甲"),mkSheet("乙")];curSheet=0;setGridRows(${ROWS + 5});`);
  const sheetF = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const o = ctx.ensureCell(r, c); o.f = ''; o.v = '';
  }
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const k = R();
    const o = ctx.ensureCell(r, c);
    if (k < 0.42) { o.v = String((R() * 1000) | 0); sheetF.push(null); continue; }
    if (k < 0.50) { o.v = '文本' + r + '_' + c; sheetF.push(null); continue; }
    let f = '';
    const kind = (R() * 8) | 0;
    const rr = (R() * ROWS) | 0, cc = (R() * COLS) | 0;
    if (kind === 0) f = '=' + COL(cc) + (rr + 1);
    else if (kind === 1) f = '=SUM(A1:' + COL(cc) + (rr + 1) + ')';
    else if (kind === 2) f = '=AVERAGE(' + COL(cc) + (rr + 1) + ')';
    else if (kind === 3) f = '=IF(' + COL(cc) + (rr + 1) + '>10,1,0)';
    else if (kind === 4) f = '=$' + COL(cc) + '$' + (rr + 1);
    else if (kind === 5) f = '=甲!' + COL(cc) + (rr + 1);
    else if (kind === 6) f = '=MAX(' + COL(cc) + '1:' + COL(cc) + (rr + 1) + ')';
    else f = '=(' + COL(cc) + (rr + 1) + '+1)*2';
    o.f = f; o.v = '';
  }
  run('CS()._store.compact();');
}
/* 抓取整簿每个格的值 + 错误码 */
function capture() {
  const out = [];
  const n = run('sheets.length');
  for (let si = 0; si < n; si++) {
    run('curSheet=' + si + ';');
    const st = ctx.CS()._store;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      out.push(si + ':' + r + '_' + c + '|' + String(st.readV(r, c)) + '|' + String(st.readErr(r, c)));
    }
  }
  return out.join('\n');
}

(async () => {
  /* 多批次：固定种子可复现，但只覆盖一批随机组合；跑多批覆盖更多。 */
  const BATCHES = Number(process.env.RS_DIFF_BATCHES || 30);
  let sameFull = 0;
  for (let bi = 0; bi < BATCHES; bi++) {
    const sd = 20261218 + bi * 7919;
    seed = sd; build();
    run('curSheet=0;');
    ctx.recalcAll();
    const s1 = capture();
    seed = sd; build();
    run('curSheet=0;');
    await ctx.recalcAllAsync({});
    const a1 = capture();
    if (s1 === a1) sameFull++;
  }
  ok(sameFull === BATCHES, '随机工作簿：' + BATCHES + ' 批的全量重算，异步与同步逐格一致', { same: sameFull, batches: BATCHES });

  /* ---- 1. 全量重算：同步 vs 异步，逐格一致 ---- */
  {
    seed = 20261218;
    build();
    run('curSheet=0;');
    ctx.recalcAll();
    const syncState = capture();

    seed = 20261218;
    build();
    run('curSheet=0;');
    await ctx.recalcAllAsync({});
    const asyncState = capture();

    ok(syncState === asyncState, '随机工作簿：异步全量重算与同步逐格一致（含值与错误码）',
      { syncLen: syncState.length, asyncLen: asyncState.length });
    /* 至少要有一些公式真的被算出了非空值，否则对拍没有意义 */
    const nonEmpty = (syncState.match(/\|[^|\s][^|]*\|/g) || []).length;
    ok(nonEmpty > 100, '随机工作簿确实产生了大量计算结果（对拍非空转）', { nonEmpty });
  }

  /* ---- 2. 增量重算：改一个输入格后，两边结果一致 ---- */
  {
    seed = 20261218;
    build();
    run('curSheet=0;');
    ctx.recalcAll();
    const beforeEdit = capture();
    ctx.setCellInput(0, 0, '777');
    const syncState = capture();

    seed = 20261218;
    build();
    run('curSheet=0;');
    await ctx.recalcAllAsync({});
    const beforeEdit2 = capture();
    ctx.setCellInput(0, 0, '777');
    const asyncState = capture();

    ok(syncState === asyncState, '随机工作簿：改输入格后的增量重算结果与同步一致');
    ok(beforeEdit !== syncState && beforeEdit2 !== asyncState, '（自检）增量重算确实改变了某些结果');
  }

  /* ---- 3. 多表逐表重算（recalcWorkbookAll 的异步版） ---- */
  {
    seed = 20261218;
    build();
    await ctx.recalcWorkbookAll();
    const syncState = capture();

    seed = 20261218;
    build();
    await ctx.recalcWorkbookAllAsync({});
    const asyncState = capture();

    ok(syncState === asyncState, '随机工作簿：逐表异步重算与同步逐格一致');
  }

  /* ---- 4. 循环引用：异步路径必须与同步一样回退旧版且结果一致 ---- */
  {
    run('sheets=[mkSheet("环")];curSheet=0;setGridRows(30);');
    run("ensureCell(0,0).f='=B1+1';ensureCell(0,0).v='';ensureCell(0,1).f='=A1+1';ensureCell(0,1).v='';");
    run('CS()._store.compact();');
    ctx.recalcAll();
    const syncState = capture();
    run('sheets=[mkSheet("环")];curSheet=0;setGridRows(30);');
    run("ensureCell(0,0).f='=B1+1';ensureCell(0,0).v='';ensureCell(0,1).f='=A1+1';ensureCell(0,1).v='';");
    run('CS()._store.compact();');
    await ctx.recalcAllAsync({});
    const asyncState = capture();
    ok(syncState === asyncState, '循环引用工作簿：异步路径回退后结果与同步一致',
      { sync: syncState.split('\n')[0], async: asyncState.split('\n')[0] });
  }

  console.log('\n=== 异步/同步重算随机对拍断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
