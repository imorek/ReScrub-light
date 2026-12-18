#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/undo-writeback.assert.js —— S6.23 撤销写回 / 填充 直写列块 断言
 * ---------------------------------------------------------------------------
 * 背景：撤销/重做的写回（applyCellOps）原本用 putObj——它虽也写列块，
 *       却会把该格登记进 live；撤销一步涉及上万个格时，那一步就把上万个格塞进 live。
 *       填充（fill.js）同样逐格 ensureCell。
 * 本测试锁定：新旧两种写法的结果**完全一致**，且不再新增 live 活对象。
 * 运行：node test/undo-writeback.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {},
  esc(s) { return String(s == null ? '' : s); },
  navigator: { clipboard: null },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'undo-writeback(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const ROWS = 2000, COLS = 3;
function seed() {
  run('sheets=[mkSheet("S")];curSheet=0;setGridRows(' + (ROWS + 5) + ');');
  for (let r = 0; r < 50; r++) for (let c = 0; c < COLS; c++) {
    const o = ctx.ensureCell(r, c); o.f = '';
    o.v = 'v' + r + '_' + c;
    if (r % 7 === 0) { o.cmt = '注'; }
    if (r % 11 === 0) { o.link = 'https://x.test/'; }
    if (r % 13 === 0) { o.f = '=A' + (r + 1); }
  }
  ctx.CS()._store.compact();
  run('CS().sel = { r1: 0, c1: 0, r2: 20, c2: 2 };');
}
function dump() {
  const st = ctx.CS()._store, out = [];
  for (let r = 0; r < 80; r++) for (let c = 0; c < COLS; c++) {
    const v = st.readV(r, c), s = st.readS(r, c), cm = st.readCmt(r, c),
      f = st.readF(r, c), er = st.readErr(r, c), lk = st.readLink(r, c);
    if (v === '' && !s && !cm && !f && !er && !lk) continue;
    out.push(r + '_' + c + '|' + String(v) + '|' + JSON.stringify(s) + '|' + cm + '|' + f + '|' + er + '|' + lk);
  }
  return out.join('\n');
}
/* 造一次大改动：改 35 行 × 3 列，并新增一批原来不存在的格 */
function makeChange() {
  run(`(function(){
    pushUndo();
    for (var r = 25; r < 60; r++) for (var c = 0; c < ${COLS}; c++) {
      var t = ensureCell(r, c); t.v = 'changed' + r + '_' + c;
    }
  })()`);
}

/* ---- 1. 撤销写回：新旧写法结果完全一致 ---- */
{
  seed(); makeChange();
  run('settleTop();');
  run(`(function(){
    var L = undoStack.pop();
    for (var i = 0; i < L.ops.length; i++) {
      var op = L.ops[i], cut = op.k.indexOf('\\u0001'), nm = op.k.slice(0, cut), key = op.k.slice(cut + 1);
      var t = op.before;
      for (var j = 0; j < sheets.length; j++) {
        var sh = sheets[j];
        if (sh.name !== nm) continue;
        var u = key.indexOf('_');
        if (t === null) sh._store.remove(sh._store.keyToIdx(key));
        else sh._store.putObj(+key.slice(0, u), +key.slice(u + 1), { v: t.v, f: t.f, s: t.s, cmt: t.cmt, err: t.err, link: t.link });
        break;
      }
    }
    rollBase(L.ops, -1);   /* 真实 undo() 也会滚基线；漏了会让后续变体拿到错基线 */
  })()`);
  const oldState = dump();
  const oldLive = ctx.CS()._store.live.size;
  seed(); makeChange();
  ctx.undo();
  const newState = dump();
  const newLive = ctx.CS()._store.live.size;
  ok(oldState === newState, '撤销写回：新旧写法结果完全一致（含新增格被删除、批注/链接保留）',
    { oldLen: oldState.length, newLen: newState.length });
  ok(newLive < oldLive, '撤销写回：live 活对象显著少于旧写法',
    { oldLive, newLive });
}

/* ---- 2. 撤销后仍能重做，且重做结果一致 ---- */
{
  seed(); makeChange();
  const changed = dump();
  ctx.undo();
  const undone = dump();
  ctx.redo();
  const redone = dump();
  ok(changed !== undone && redone === changed, '撤销后重做结果与改动前一致',
    { changedLen: changed.length, undoneLen: undone.length, redoneLen: redone.length });
}

/* ---- 3. 撤销后存储保持列式（live 不残留） ---- */
{
  /* 前两个用例留下了撤销层与基线，本用例要独立测量，先清空 */
  run('undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets="";dirtyKeys=null;');
  seed();
  ctx.CS()._store.compact();   /* 先把 seed 物化的格收回列块，live 从 0 起算 */
  makeChange();
  ctx.undo();
  ok(ctx.CS()._store.live.size === 0, '撤销后 live 活对象为 0（存储保持列式）',
    ctx.CS()._store.live.size);
}

/* ---- 4. putBulkOverride 语义：写值时清掉 live 覆盖，读回是新值 ---- */
{
  seed();
  const st = ctx.CS()._store;
  st.putBulkOverride(3, 0, { v: '新值', f: '', s: null, cmt: '', err: null, link: '' });
  ok(st.readV(3, 0) === '新值', 'putBulkOverride 写入后读回是新值（live 覆盖已清）', st.readV(3, 0));
  const liveObj = st.objRC(3, 0);
  ok(liveObj.v === '新值', 'putBulkOverride 后再取活对象也是新值', liveObj.v);
}

console.log('\n=== 撤销写回 / 填充直写列块断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
