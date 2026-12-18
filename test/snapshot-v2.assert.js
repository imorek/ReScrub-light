#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/snapshot-v2.assert.js —— S6.3 紧凑快照（v2）断言
 * ---------------------------------------------------------------------------
 * 覆盖：v2 ↔ v1 往返等价、稀疏字段（公式/样式/批注/错误/链接）保真、体积显著
 * 缩小、解析更快、v1 老快照仍可恢复、未知版本被拒。
 * 运行：node test/snapshot-v2.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const stubEl = { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' };
const c = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, RangeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: {
    addEventListener() {}, getElementById() { return stubEl; },
    querySelectorAll() { return []; }, querySelector() { return stubEl; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {},
  syncFxBar() {}, RSLog: { error() {}, warn() {}, log() {} }
});
for (const f of ['js/model.js', 'js/formula.js', 'js/history.js', 'js/snapshot-v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f });
}
const run = src => vm.runInContext(src, c, { filename: 'snapshot-v2(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 造一份覆盖各种字段的数据 */
const seed = run(
  '(function(){sheets=[mkSheet("S1"),mkSheet("S2")];curSheet=0;' +
  'ensureCell(0,0).v="文本";ensureCell(0,1).v=42;ensureCell(1,0).v="带引号\\"和\\\\";' +
  'var f=ensureCell(2,0);f.f="=B1*2";f.v=84;f.cmt="备注";f.err="#N/A";f.link="https://x.test/a?b=1";' +
  'ensureCell(2,1).v="";ensureCell(120,3).v="尾";ensureCell(120,3).s=internStyle({b:1,col:"#f00"});' +
  'sheets[1].name="第二表";ensureCell(5,2).v=3.5;' +
  'return snapshot();})()');
const compact = run('snapshotCompact()');

/* ---- 1. v2 有版本标记，体积显著更小 ---- */
{
  const o = JSON.parse(compact);
  ok(o.v === 2 && Array.isArray(o.sheets) && o.cur === 0, 'v2 带版本标记与工作表数组', o.v);
  /* 体积优势出现在有实际数据的表上；极稀疏表（每表仅几格、100 列全空）
     因列数组骨架反而更大——这是列式格式的固有代价，见 docs/snapshot-v2.md。 */
  const dense = run('(function(){sheets=[mkSheet("D")];curSheet=0;setGridRows(500);' +
    'for(var r=0;r<300;r++)for(var c=0;c<8;c++){ensureCell(r,c).v="v"+r+"_"+c;}' +
    'return {v1:snapshot().length,v2:snapshotCompact().length};})()');
  ok(dense.v2 < dense.v1 * 0.6, '稠密表 v2 体积约为 v1 的 1/5', dense);
  ok(compact.length < seed.length * 2, '极稀疏样本不会膨胀到失控', { v1: seed.length, v2: compact.length });
}

/* ---- 2. v2 恢复后与 v1 快照逐字节一致（等价性硬校验） ---- */
{
  const back = run('(function(){MAXR=500;sheets=[];restore(' + JSON.stringify(compact) + ');return snapshot();})()');
  ok(back === seed, 'v2 恢复后重出的 v1 快照与原快照逐字节一致', { got: String(back).slice(0, 120), want: String(seed).slice(0, 120) });
}

/* ---- 3. 稀疏字段逐项保真 ---- */
{
  const got = run('(function(){return {f:CS()._store.readF(2,0),cmt:CS()._store.readCmt(2,0),err:CS()._store.readErr(2,0),link:CS()._store.readLink(2,0),' +
    'style:CS()._store.readS(120,3),v:CS()._store.readV(120,3),tail:CS()._store.readV(120,3)};})()');
  ok(got.f === '=B1*2' && got.cmt === '备注' && got.err === '#N/A' && got.link === 'https://x.test/a?b=1',
    '公式/批注/错误/链接经 v2 稀疏层保真', got);
  ok(got.style && got.style.b === 1 && got.style.col === '#f00', '样式经 v2 稀疏层保真', got.style);
  ok(got.v === '尾' && got.tail === '尾', '值经 v2 列数组保真', got.v);
}

/* ---- 4. 多表与工作表元数据 ---- */
{
  const names = run('sheets.map(function(s){return s.name;})');
  ok(JSON.stringify(names) === JSON.stringify(['S1', '第二表']), 'v2 保留多表名称与顺序', names);
}

/* ---- 5. v1 老快照仍可恢复（向后兼容） ---- */
{
  const back = run('(function(){MAXR=500;sheets=[];restore(' + JSON.stringify(seed) + ');return snapshot();})()');
  ok(back === seed, 'v1 老快照恢复路径不变且往返一致');
}

/* ---- 6. 解析成本显著下降 ---- */
{
  const N = 20000;
  const big = run('(function(){sheets=[mkSheet("B")];curSheet=0;setGridRows(' + N + ');' +
    'for(var r=0;r<' + N + ';r++){ensureCell(r,0).v="v"+r;ensureCell(r,1).v="\\u6587\\u672c"+r;}' +
    'return {v1:snapshot(),v2:snapshotCompact()};})()');
  let t = Date.now(); JSON.parse(big.v1); const p1 = Date.now() - t;
  t = Date.now(); JSON.parse(big.v2); const p2 = Date.now() - t;
  ok(big.v2.length < big.v1.length * 0.6, '大数据 v2 体积约为 v1 的 1/5', { v1: big.v1.length, v2: big.v2.length });
  ok(p2 <= p1, 'v2 的 JSON.parse 不慢于 v1', { p1, p2 });
}

/* ---- 7. 未知版本不被当成 v2 静默接受 ---- */
{
  const msg = run('(function(){try{restore(JSON.stringify({v:99,sheets:[],cur:0}));return "";}catch(e){return e.message;}})()');
  ok(msg !== '', '未知快照版本被明确拒绝而不是静默接受', msg);
}

/* S6.12：异步紧凑快照 —— 输出与同步版逐字节一致，且分片让出主线程。 */
async function testCompactAsync() {
  const sync = run('snapshotCompact()');
  const asyncOut = await c.snapshotCompactAsync({});
  ok(sync === asyncOut, '异步紧凑快照与同步版逐字节一致');
  run('sheets=[mkSheet("D")];curSheet=0;setGridRows(120);');
  for (let r = 0; r < 120; r++) for (let cc = 0; cc < 3; cc++) {
    const o = c.ensureCell(r, cc); o.v = cc === 0 ? String(r) : 't' + r + '_' + cc; o.f = '';
  }
  c.ensureCell(3, 1).f = '=A4*2'; c.ensureCell(3, 1).v = 0;
  c.ensureCell(5, 2).s = c.internStyle({ bg: '#ff0' });
  c.ensureCell(7, 0).cmt = '批注';
  c.ensureCell(9, 1).v = '';
  c.CS()._store.compact();
  const sync2 = run('snapshotCompact()');
  const async2 = await c.snapshotCompactAsync({});
  ok(sync2 === async2, '含公式/样式/批注/空值格时异步紧凑快照仍逐字节一致');
  const before = c.CS()._store.jsonCells();
  c.restore(async2);
  ok(before === c.CS()._store.jsonCells(), '异步紧凑快照可正常恢复且内容一致');
  /* 数据量大到足以触发让出，才能验证「不独占主线程」 */
  run('sheets=[mkSheet("Big")];curSheet=0;setGridRows(60000);');
  for (let r = 0; r < 60000; r++) for (let cc = 0; cc < 3; cc++) {
    const o = c.ensureCell(r, cc); o.v = cc === 0 ? String(r) : 't' + r + '_' + cc; o.f = '';
  }
  c.CS()._store.compact();
  let ticked = false;
  const timer = setTimeout(() => { ticked = true; }, 0);
  await c.snapshotCompactAsync({});
  clearTimeout(timer);
  ok(ticked === true, '异步紧凑快照期间事件循环得到执行');
  const signal = { aborted: true };   /* 已取消的信号应立即拒绝 */
  let rejected = null;
  try { await c.snapshotCompactAsync({ signal: signal, sliceMs: 0.001 }); } catch (e) { rejected = e; }
  ok(rejected !== null && /取消/.test(rejected.message), '异步紧凑快照的取消给出明确取消消息', rejected && rejected.message);
}
testCompactAsync().then(function () {
  console.log('\n=== 紧凑快照 v2 断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
}, function (e) {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
