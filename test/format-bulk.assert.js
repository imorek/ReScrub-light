#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/format-bulk.assert.js —— S6.19 选区级格式写入不物化活对象 断言
 * ---------------------------------------------------------------------------
 * 背景：「设置单元格格式」原本逐格 ensureCell + 改样式，会把整个选区物化成
 *       live 活对象（30 万行 × 4 列实测多出 120 万个、堆 +206 MB）。
 *       现改为 setStyleBulk：live 格原地改，其余格直写列块的样式索引。
 * 本测试锁定：结果与旧口径**逐格一致**、live 不膨胀、撤销仍然可用。
 * 运行：node test/format-bulk.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {}, esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'structure.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'format-bulk(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const ROWS = 40, COLS = 4;
/* 把一表的内容与样式dump成可比对的文本 */
function dump() {
  const st = ctx.CS()._store;
  const out = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const v = st.readV(r, c), s = st.readS(r, c), cm = st.readCmt(r, c),
      f = st.readF(r, c), er = st.readErr(r, c), lk = st.readLink(r, c);
    if (v === '' && !s && !cm && !f && !er && !lk) continue;
    out.push(r + '_' + c + '|' + String(v) + '|' + JSON.stringify(s) + '|' + cm + '|' + f + '|' + er + '|' + lk);
  }
  return out.join('\n');
}
function seed(withLive) {
  run('sheets=[mkSheet("S")];curSheet=0;setGridRows(' + (ROWS + 5) + ');');
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if ((r + c) % 5 === 0) continue;                 // 一些空格
    const o = ctx.ensureCell(r, c); o.f = '';
    if ((r + c) % 7 === 0) { o.v = ''; } else { o.v = 'v' + r + '_' + c; }
    if (r % 9 === 0) { o.cmt = '注'; }
    if (r % 13 === 0) { o.f = '=A' + (r + 1); }
    if (r % 6 === 0) { o.s = ctx.internStyle({ i: 1 }); }   // 已有样式
  }
  if (!withLive) ctx.CS()._store.compact();
  run('CS().sel = { r1: 0, c1: 0, r2: ' + (ROWS - 1) + ', c2: ' + (COLS - 1) + ' };');
}

/* ---- 1. 结果与旧口径逐格一致（已 compact 的表） ---- */
{
  seed(false);
  const oldState = (() => {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const ct = ctx.ensureCell(r, c);
      ct.s = ctx.internStyle(Object.assign({}, ct.s || {}, { b: 1 }));
    }
    return dump();
  })();
  seed(false);
  ctx.applyFormat({ b: 1 });
  const newState = dump();
  ok(oldState === newState, '格式套用结果与旧口径（逐格 ensureCell）逐格一致',
    { oldLen: oldState.length, newLen: newState.length });
}

/* ---- 2. live 不膨胀 ---- */
{
  seed(false);
  const liveBefore = ctx.CS()._store.live.size;
  ctx.applyFormat({ b: 1 });
  const liveAfter = ctx.CS()._store.live.size;
  ok(liveAfter === liveBefore, '格式套用不新增 live 活对象（存储保持列式）',
    { before: liveBefore, after: liveAfter });
}

/* ---- 3. 表里有 live 格时结果仍一致，且 live 格的原值不丢 ---- */
{
  seed(true);
  const liveBefore = ctx.CS()._store.live.size;
  const oldState = (() => {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const ct = ctx.ensureCell(r, c);
      ct.s = ctx.internStyle(Object.assign({}, ct.s || {}, { b: 1 }));
    }
    return dump();
  })();
  seed(true);
  ctx.applyFormat({ b: 1 });
  const newState = dump();
  ok(oldState === newState, '表里有 live 格时格式套用结果仍逐格一致',
    { oldLen: oldState.length, newLen: newState.length });
  ok(ctx.CS()._store.live.size <= liveBefore + 1, 'live 格不被额外物化（只原地改）',
    { before: liveBefore, after: ctx.CS()._store.live.size });
}

/* ---- 4. 样式是「合并」而不是「替换」 ---- */
{
  seed(false);
  ctx.applyFormat({ b: 1 });
  const s = ctx.CS()._store.readS(6, 0);   /* 该格原本已有 {i:1} */
  ok(s && s.b === 1 && s.i === 1, '新样式与原样式合并（原字段保留）', s);
  const s2 = ctx.CS()._store.readS(1, 0);  /* 该格原本无样式 */
  ok(s2 && s2.b === 1, '无原样式的格得到新样式', s2);
}

/* ---- 5. 撤销能还原格式 ---- */
{
  seed(false);
  const before = dump();
  ctx.applyFormat({ b: 1 });
  const after = dump();
  ok(before !== after, '格式套用确实改变了内容');
  ctx.undo();
  const restored = dump();
  ok(restored === before, '格式套用可撤销回原样',
    { before: before.slice(0, 60), restored: restored.slice(0, 60) });
}

console.log('\n=== 选区级格式写入断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
