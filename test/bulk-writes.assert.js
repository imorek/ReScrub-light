#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/bulk-writes.assert.js —— S6.20 选区级写操作不物化活对象 断言
 * ---------------------------------------------------------------------------
 * 背景：清除内容/格式、简繁转换、填充（copyCell）原本逐格 getCell / ensureCell，
 *       会把整个选区物化成 live 活对象（30 万行 × 4 列实测多出 120 万个、堆 +206 MB）。
 *       现改为不物化的矩形遍历 + 存储层写入。
 * 本测试锁定：新旧两种写法的**最终内容完全一致**，且新写法不新增 live 活对象。
 * 运行：node test/bulk-writes.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {},
  esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'bulk-writes(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const ROWS = 200, COLS = 4;
function seed() {
  run('sheets=[mkSheet("S")];curSheet=0;setGridRows(' + (ROWS + 5) + ');');
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if ((r + c) % 5 === 0) continue;                 // 一些空格
    const o = ctx.ensureCell(r, c); o.f = '';
    if ((r + c) % 7 === 0) { o.v = ''; } else { o.v = '值' + r + '_' + c; }
    if (r % 9 === 0) { o.cmt = '注'; }
    if (r % 13 === 0) { o.f = '=A' + (r + 1); }
    if (r % 17 === 0) { o.s = ctx.internStyle({ i: 1 }); }
    if (r % 19 === 0) { o.link = 'https://x.test/'; }
  }
  ctx.CS()._store.compact();
  run('CS().sel = { r1: 0, c1: 0, r2: ' + (ROWS - 1) + ', c2: ' + (COLS - 1) + ' };');
}
function dump() {
  const st = ctx.CS()._store, out = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const v = st.readV(r, c), s = st.readS(r, c), cm = st.readCmt(r, c),
      f = st.readF(r, c), er = st.readErr(r, c), lk = st.readLink(r, c);
    if (v === '' && !s && !cm && !f && !er && !lk) continue;
    out.push(r + '_' + c + '|' + String(v) + '|' + JSON.stringify(s) + '|' + cm + '|' + f + '|' + er + '|' + lk);
  }
  return out.join('\n');
}

/* ---- 1. clearSel 三种模式：新旧结果一致，且不新增 live ---- */
/* S6.33：clearSel 的全量重算改异步并返回 Promise —— 旧写法同步重算，
   新写法要 await 之后才有「重算后的值」，因此把新写法的结果收集起来，最后统一比对。 */
/* S6.33：clearSel 的全量重算改异步并返回 Promise —— 旧写法同步重算，
   新写法要 await 之后才有「重算后的值」，因此把新写法的结果收集起来，最后统一比对。
   整个测试体放进 async IIFE（顶层 await 会让 Node 把文件当 ESM）。 */
(async () => {
for (const mode of ['content', 'format', 'all']) {
  seed();
  run(`(function(){
    var ns = normSel();
    for (var r = ns.r1; r <= ns.r2; r++) for (var c = ns.c1; c <= ns.c2; c++) {
      var ct = getCell(r, c);
      if (!ct) continue;
      if ('${mode}' === 'content' || '${mode}' === 'all') { ct.v = ''; ct.f = ''; ct.err = null; }
      if ('${mode}' === 'format' || '${mode}' === 'all') ct.s = null;
      if ('${mode}' === 'comment' || '${mode}' === 'all') ct.cmt = '';
      if (!ct.v && !ct.f && !ct.s && !ct.cmt) delete CS().cells[r + '_' + c];
    }
    recalcAll();
  })()`);
  const oldState = dump();
  seed();
  /* S6.33：新写法的全量重算是异步的，必须 await 之后才有「重算后的值」 */
  await ctx.clearSel(mode);
  const newState = dump();
  ok(oldState === newState, 'clearSel(' + mode + ')：新旧写法结果完全一致',
    { oldLen: oldState.length, newLen: newState.length });
  ok(ctx.CS()._store.live.size === 0, 'clearSel(' + mode + ')：不新增 live 活对象',
    { live: ctx.CS()._store.live.size });
}

/* ---- 2. 简繁转换：同样两种写法的结果一致 ---- */
{
  const MAP = { '发': '發', '对': '對', '应': '應', '个': '個' };
  const MAP2 = {}; Object.keys(MAP).forEach(k => { MAP2[MAP[k]] = k; });
  seed();
  run(`(function(){
    var map = ${JSON.stringify(MAP)};
    var ns = normSel();
    for (var r = ns.r1; r <= ns.r2; r++) for (var c = ns.c1; c <= ns.c2; c++) {
      var ct = getCell(r, c);
      if (!ct || typeof ct.v !== 'string' || !ct.v) continue;
      var nv = ct.v.replace(/[\\u4e00-\\u9fa5]/g, function (ch) { return map[ch] || ch; });
      if (nv !== ct.v) { ct.v = nv; }
    }
  })()`);
  const oldState = dump();
  seed();
  run(`(function(){
    var map = ${JSON.stringify(MAP)};
    var ns = normSel(), st = CS()._store;
    var targets = [];
    st.eachInRange(ns.r1, ns.c1, ns.r2, ns.c2, function (r, c, ct) {
      if (typeof ct.v !== 'string' || !ct.v) return;
      var nv = ct.v.replace(/[\\u4e00-\\u9fa5]/g, function (ch) { return map[ch] || ch; });
      if (nv !== ct.v) targets.push([r, c, nv]);
    });
    for (var i = 0; i < targets.length; i++) st.writeV(targets[i][0], targets[i][1], targets[i][2]);
  })()`);
  const newState = dump();
  ok(oldState === newState, '简繁转换：新旧写法结果完全一致', { oldLen: oldState.length, newLen: newState.length });
}

/* ---- 3. copyCell（填充）：两种写法的目标格状态一致 ---- */
{
  seed();
  run(`(function(){
    for (var r = 1; r <= 20; r++) for (var c = 0; c < ${COLS}; c++) {
      var src = getCell(0, c);
      var t = ensureCell(r, c);
      if (!src) { t.v = ''; t.f = ''; t.s = null; continue; }
      t.v = src.v; t.f = src.f; t.s = internStyle(src.s);
    }
  })()`);
  const oldState = dump();
  seed();
  run(`(function(){
    var st = CS()._store;
    for (var r = 1; r <= 20; r++) for (var c = 0; c < ${COLS}; c++) {
      var src = getCell(0, c);
      if (!src) {
        st.putBulkOverride(r, c, { v: '', f: '', s: null, cmt: st.readCmt(r, c), err: st.readErr(r, c), link: st.readLink(r, c) });
        continue;
      }
      st.putBulkOverride(r, c, {
        v: src.v, f: src.f, s: internStyle(src.s),
        cmt: st.readCmt(r, c), err: st.readErr(r, c), link: st.readLink(r, c)
      });
    }
  })()`);
  const newState = dump();
  ok(oldState === newState, 'copyCell（填充）：新旧写法结果完全一致',
    { oldLen: oldState.length, newLen: newState.length });
}

console.log('\n=== 选区级写操作断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e && e.stack ? e.stack : e); process.exit(1); });
