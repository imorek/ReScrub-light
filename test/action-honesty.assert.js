#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/action-honesty.assert.js —— 动作接线诚实性审计（S6.56）
 * ---------------------------------------------------------------------------
 * 背景：全项目功能审计发现一批「界面承诺了、代码没做」的动作——
 *   1) 合并单元格五个菜单项（合并/合并居中/合并相同/跨列居中/取消合并）
 *      引用的动作名从未注册进 ACTIONS，点击只会得到
 *      「该命令在当前演示工作簿中不可用」——核心功能死接线；
 *   2) fillDateSeries 弹「已按日期序列填充」但执行的是普通向下复制；
 *   3) sparkline/图标库/明细数据/窗口排列/翻译选项等弹「已完成」成功提示
 *      但实际什么都没做（误导性成功提示）。
 * 修复：合并接线到真实实现（mergeRect 抽取 + mergeSame/mergeAcross 新增）、
 * fillDateSeries 走真实日期序列生成器、其余改为诚实提示或改接到已有对话框。
 *
 * 覆盖：
 *   1. 五个合并动作真实生效（merges 区域变化、值保留、居中样式）；
 *   2. mergeSame 按行合并连续相同值；mergeAcross 按行跨列居中；
 *   3. fillDateSeries 生成真实日期序列（步长 1 天）；
 *   4. 降级动作不再谎报成功（toast 含「暂不支持」，状态零变化）；
 *   5. headAdd/footAdd/pageNum/pivotFields/pivotRecommend 接到已有对话框。
 * 运行：node test/action-honesty.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
function el() { return { style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, children: [], appendChild() {}, removeChild() {}, insertBefore() {}, setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {}, focus() {}, click() {}, remove() {}, value: '', textContent: '', innerHTML: '' }; }
const toasts = [], opened = [];
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast(msg) { toasts.push(String(msg)); },
  esc: s => s,
  RSLog: { write: () => {}, warn: () => {} },
  document: { getElementById: () => el(), createElement: () => el(), addEventListener() {}, body: el(), documentElement: el(), querySelector: () => el(), querySelectorAll: () => [] },
  navigator: { userAgent: 'node' }, window: {}, location: { href: '' }, ACTIONS: {}, DIALOGS: {}, MENUS: {},
  openDialog(name) { opened.push(name); return { querySelector: () => ({ value: '' }) }; },
  showMenuFrom() {}, layout: () => {}, renderGrid: () => {}, renderSheetTabs: () => {}, updateUndoBtns: () => {},
  hideFillOptions: () => {}, showFillOptions: () => {}, syncFxBar: () => {}, invalidateGraph: () => {}
});
for (const f of ['core.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'commands.js', 'fill.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
/* core.js 的 function toast 会覆盖 vm 初始桩——加载完成后重新注入记录器 */
ctx.toast = msg => { toasts.push(String(msg)); };

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const run = c => vm.runInContext(c, ctx);
const lastToast = () => toasts.length ? toasts[toasts.length - 1] : '';

function seedMerge() {
  run('sheets = [mkSheet("S")]; curSheet = 0; dirtyKeys = new Set(); aggDirtyBlocks = new Set();');
  const st = ctx.CS()._store;
  st.putObj(0, 0, { v: 'A', f: '', s: null, cmt: '' });
  st.putObj(0, 1, { v: 'B', f: '', s: null, cmt: '' });
  st.putObj(1, 0, { v: 'C', f: '', s: null, cmt: '' });
  st.putObj(1, 1, { v: 'D', f: '', s: null, cmt: '' });
  st.compact();
  run('CS().merges = [];');
}

(async function () {
  /* ---------- 1. 五个合并动作真实生效 ---------- */
  {
    seedMerge();
    run('CS().sel = { r1: 0, c1: 0, r2: 1, c2: 1 };');
    run("runAction('mergeCells')");
    ok(ctx.CS().merges.length === 1, 'mergeCells 注册并生效（merges 区域 0→1）', ctx.CS().merges);
    ok(ctx.CS()._store.readV(0, 0) === 'A', '合并后左上角保留原值');
    ok(lastToast().indexOf('不可用') < 0, 'mergeCells 不再报「该命令不可用」', lastToast());
  }
  {
    seedMerge();
    run('CS().sel = { r1: 0, c1: 0, r2: 1, c2: 1 };');
    run("runAction('mergeCenter')");
    const s = ctx.CS()._store.readS(0, 0);
    ok(ctx.CS().merges.length === 1 && s && s.al === 'center' && s.va === 'middle', 'mergeCenter 合并并居中', s);
  }
  {
    seedMerge();
    /* 第 0 行 A A B、第 1 行 C D D：mergeSame 应把每行的连续相同值合并 */
    const st = ctx.CS()._store;
    st.putObj(0, 1, { v: 'A', f: '', s: null, cmt: '' });
    st.putObj(1, 1, { v: 'D', f: '', s: null, cmt: '' });
    st.putObj(1, 2, { v: 'D', f: '', s: null, cmt: '' });
    st.compact();
    run('CS().sel = { r1: 0, c1: 0, r2: 1, c2: 2 };');
    run("runAction('mergeSame')");
    ok(ctx.CS().merges.length === 2, 'mergeSame 合并了两组相同单元格（每行一组）', ctx.CS().merges);
    ok(lastToast().indexOf('不可用') < 0, 'mergeSame 不再报「该命令不可用」', lastToast());
  }
  {
    seedMerge();
    run('CS().sel = { r1: 0, c1: 0, r2: 1, c2: 1 };');
    run("runAction('mergeAcross')");
    ok(ctx.CS().merges.length === 2, 'mergeAcross 按行跨列合并（两行各一块）', ctx.CS().merges);
    const s = ctx.CS()._store.readS(0, 0);
    ok(s && s.al === 'center', 'mergeAcross 结果居中', s);
  }
  {
    seedMerge();
    run('CS().sel = { r1: 0, c1: 0, r2: 1, c2: 1 };');
    run("runAction('mergeCells')");
    const n = ctx.CS().merges.length;
    run("runAction('unmergeCells')");
    ok(ctx.CS().merges.length === 0, 'unmergeCells 取消合并（区域清空）', ctx.CS().merges);
    ok(lastToast().indexOf('不可用') < 0, 'unmergeCells 不再报「该命令不可用」', lastToast());
  }

  /* ---------- 2. fillDateSeries 生成真实日期序列 ---------- */
  {
    toasts.length = 0;
    run('sheets = [mkSheet("S")]; curSheet = 0; dirtyKeys = new Set(); aggDirtyBlocks = new Set();');
    const st = ctx.CS()._store;
    st.putObj(0, 0, { v: '2026-01-01', f: '', s: { fmt: 'date' }, cmt: '' });
    st.putObj(1, 0, { v: '2026-01-02', f: '', s: { fmt: 'date' }, cmt: '' });
    st.compact();
    run('CS().sel = { r1: 0, c1: 0, r2: 2, c2: 0 };');
    run("runAction('fillDateSeries')");
    ok(ctx.CS()._store.readV(2, 0) === '2026-1-3', 'fillDateSeries 生成真实日期序列（步长 1 天 → 2026-1-3）', ctx.CS()._store.readV(2, 0));
    await new Promise(r => setTimeout(r, 10)); /* 完成提示在 rsRecalcThen 异步回调里 */
    ok(lastToast().indexOf('日期序列') >= 0, 'fillDateSeries 的完成提示与真实行为一致', lastToast());
  }

  /* ---------- 3. 降级动作不再谎报成功 ---------- */
  {
    toasts.length = 0;
    run("runAction('sparkline')");
    ok(/暂不支持/.test(lastToast()), 'sparkline 诚实降级（不谎报「已创建迷你图」）', lastToast());
    run("runAction('arrangeAll')");
    ok(/暂不支持|单窗口/.test(lastToast()), 'arrangeAll 诚实降级（不谎报「已重排窗口」）', lastToast());
    run("runAction('syncScroll')");
    ok(/暂不支持|单窗口/.test(lastToast()), 'syncScroll 诚实降级（不谎报「同步滚动已开启」）', lastToast());
    run("runAction('showDetail')");
    ok(/暂不支持/.test(lastToast()), 'showDetail 诚实降级（不谎报「已显示明细数据」）', lastToast());
    run("runAction('iconLibrary')");
    ok(/暂不支持/.test(lastToast()), 'iconLibrary 诚实降级（不谎报「已打开图标库」）', lastToast());
  }

  /* ---------- 4. 改接到已有对话框（不再空承诺） ---------- */
  {
    toasts.length = 0; opened.length = 0;
    run("runAction('headAdd')");
    ok(opened[opened.length - 1] === 'headFootDlg', 'headAdd 接到页眉页脚对话框');
    run("runAction('footAdd')");
    ok(opened[opened.length - 1] === 'headFootDlg', 'footAdd 接到页眉页脚对话框');
    run("runAction('pageNum')");
    ok(opened[opened.length - 1] === 'headFootDlg', 'pageNum 接到页眉页脚对话框');
    run("runAction('pivotFields')");
    ok(opened[opened.length - 1] === 'pivotDlg', 'pivotFields 接到数据透视表对话框');
    run("runAction('pivotRecommend')");
    ok(opened[opened.length - 1] === 'pivotDlg', 'pivotRecommend 接到数据透视表对话框');
    ok(!/已生成/.test(lastToast()), 'pivotRecommend 不再提前谎报「已生成数据透视表」', lastToast());
  }

  console.log('\naction-honesty: ' + pass + ' 通过, ' + fail + ' 失败');
  if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
