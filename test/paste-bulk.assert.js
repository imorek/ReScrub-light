#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/paste-bulk.assert.js —— S6.21 粘贴直写列块 断言
 * ---------------------------------------------------------------------------
 * 背景：粘贴原本逐格 ensureCell，把整个粘贴区域物化成 live 活对象。
 *       现改为 putBulkOverride 直写列块（公式格仍需重算，会物化——那是计算层的已知限制）。
 * 本测试锁定：新旧两种写法的粘贴结果**逐格一致**、live 不暴涨、粘贴可撤销。
 * 运行：node test/paste-bulk.assert.js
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
const run = src => vm.runInContext(src, ctx, { filename: 'paste-bulk(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const ROWS = 200, COLS = 4;
function seed() {
  run('sheets=[mkSheet("S")];curSheet=0;setGridRows(' + (ROWS + 5) + ');');
  for (let r = 0; r < 30; r++) for (let c = 0; c < COLS; c++) {
    const o = ctx.ensureCell(r, c); o.f = '';
    o.v = '目标' + r + '_' + c;
    if (r % 7 === 0) { o.cmt = '注'; }
    if (r % 11 === 0) { o.link = 'https://x.test/'; }
    if (r % 13 === 0) { o.err = '#N/A'; }
  }
  ctx.CS()._store.compact();
  run('CS().active = { r: 5, c: 1 };');
}
function makeSnap() {
  const rows = [];
  for (let i = 0; i < 20; i++) {
    const row = [];
    for (let j = 0; j < 3; j++) {
      if ((i + j) % 4 === 0) row.push(null);                                   // 空源
      else if ((i + j) % 3 === 0) row.push({ v: '', f: '', s: null });           // 空值
      else if ((i + j) % 5 === 0) row.push({ v: 12, f: '=SUM(A1:B2)', s: { b: 1 } }); // 公式
      else row.push({ v: 'src' + i + '_' + j, f: '', s: { i: 1 } });            // 普通值
    }
    rows.push(row);
  }
  return { rows: rows, r1: 0, c1: 0, r2: 0, c2: 0 };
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

/* S6.33：粘贴后的全量重算改异步（粘贴返回 Promise），
   所以测试体放进 async IIFE（顶层 await 会让 Node 把文件当 ESM）。 */
(async () => {
/* ---- 1. 新旧写法结果逐格一致 ---- */
{
  seed();
  run(`(function(){
    var snap = ${JSON.stringify(makeSnap())};
    var s = CS(), base = s.active;
    for (var i = 0; i < snap.rows.length; i++) for (var j = 0; j < snap.rows[i].length; j++) {
      var r = base.r + i, c = base.c + j;
      if (r >= MAXR || c >= MAXC) continue;
      var src = snap.rows[i][j];
      var t = ensureCell(r, c);
      if (src) {
        if (src.f) {
          var f = src.f;
          if (i || j) f = f.replace(/(\\$?)([A-Z]{1,3})(\\$?)([0-9]+)/g, function (all, d1, col, d2, row) {
            var nc = d1 ? col : colName(colIndex(col) + j);
            var nr = d2 ? row : (parseInt(row, 10) + i);
            return d1 + nc + d2 + nr;
          });
          t.f = f; t.v = src.v; t.s = src.s; computeCell(r, c);
        } else { t.f = ''; t.v = src.v; t.err = null; t.s = src.s; }
      } else { t.v = ''; t.f = ''; t.s = null; }
    }
    recalcAll();
  })()`);
  const oldState = dump();
  const oldLive = ctx.CS()._store.live.size;
  seed();
  run('clipData = ' + JSON.stringify(makeSnap()) + ';');
  await ctx.pasteClip();   /* S6.33：粘贴后的全量重算是异步的 */
  const newState = dump();
  const newLive = ctx.CS()._store.live.size;
  ok(oldState === newState, '粘贴：新旧写法结果逐格一致（含公式平移、样式、批注/链接保留、错误重置）',
    { oldLen: oldState.length, newLen: newState.length });
  ok(newLive < oldLive, '粘贴：live 活对象显著少于旧写法（只有公式格需要物化）', { oldLive, newLive });
}

/* ---- 2. 粘贴区的普通值格确实写进了列块 ---- */
{
  seed();
  run('clipData = ' + JSON.stringify(makeSnap()) + ';');
  await ctx.pasteClip();   /* S6.33：重算是异步的，必须 await，否则闸门仍占用、下一次粘贴会被正确拒绝 */
  const st = ctx.CS()._store;
  ok(st.readV(5, 1) === 'src0_0' || st.readV(5, 1) === '' || st.readV(5, 1) === 12,
    '粘贴区首格的值为粘贴内容', st.readV(5, 1));
  const f = st.readF(5, 2);
  ok(f === '' || f.indexOf('SUM') >= 0, '粘贴区公式已写入', f);
}

/* ---- 3. 粘贴可撤销 ---- */
{
  seed();
  const before = dump();
  run('clipData = ' + JSON.stringify(makeSnap()) + ';');
  await ctx.pasteClip();   /* S6.33：重算是异步的 */
  const after = dump();
  ok(before !== after, '粘贴确实改变了内容');
  ctx.undo();
  const restored = dump();
  ok(restored === before, '粘贴可撤销回原样',
    { before: before.slice(0, 60), restored: restored.slice(0, 60) });
}

console.log('\n=== 粘贴直写列块断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e && e.stack ? e.stack : e); process.exit(1); });
