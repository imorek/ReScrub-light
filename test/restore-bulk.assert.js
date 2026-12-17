#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/restore-bulk.assert.js —— S6.2 restore() 批量直写路径断言
 * ---------------------------------------------------------------------------
 * 覆盖：容量预扫与同步、putBulk 与 putObj 的取值等价、整块删除语义、公式/样式/
 * 批注/链接/错误字段保真，以及「新页面 MAXR=500 恢复大快照」不再逐行扩容。
 * 运行：node test/restore-bulk.assert.js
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
for (const f of ['js/model.js', 'js/formula.js', 'js/history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f });
}
const run = src => vm.runInContext(src, c, { filename: 'restore-bulk(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const plain = x => JSON.parse(JSON.stringify(x));

/* ---- 1. putBulk 与 putObj 产出的列块内容一致 ---- */
{
  const a = run('(function(){var s=new SheetStore(300,100);' +
    's.putObj(0,0,{v:"文本",f:"=1+1",s:{b:1},cmt:"批注",err:"#N/A",link:"https://x",});' +
    's.putObj(150,3,{v:42});s.putObj(299,99,{v:"尾"});s.compact();return s.jsonCells();})()');
  const b = run('(function(){var s=new SheetStore(300,100);' +
    's.putBulk(0,0,{v:"文本",f:"=1+1",s:{b:1},cmt:"批注",err:"#N/A",link:"https://x",});' +
    's.putBulk(150,3,{v:42});s.putBulk(299,99,{v:"尾"});return s.jsonCells();})()');
  ok(a === b, 'putBulk 与 putObj 的列块 JSON 完全一致', { a: String(a).slice(0, 120), b: String(b).slice(0, 120) });
}

/* ---- 2. putBulk 覆盖旧值时清掉残留字段（不是"只写不删"） ---- */
{
  const out = run('(function(){var s=new SheetStore(300,100);' +
    's.putBulk(0,0,{v:"x",f:"=1+1",s:{b:1},cmt:"c",err:"#E",link:"L"});' +
    's.putBulk(0,0,{v:"y"});return s.jsonCells();})()');
  const cell = JSON.parse(out)['0_0'];
  ok(cell.f === '' && cell.s === null && cell.cmt === '' && cell.err === undefined && cell.link === undefined,
    'putBulk 覆盖时清空旧的公式/样式/批注/错误/链接', cell);
}

/* ---- 3. restore 后数据与快照等价，且容量与存储一致 ---- */
{
  const snap = run('(function(){sheets=[mkSheet("S")];curSheet=0;' +
    'ensureCell(0,0).v="甲";ensureCell(0,1).v="乙";ensureCell(120,0).f="=A1";' +
    'ensureCell(120,0).v="甲";ensureCell(120,0).cmt="备注";ensureCell(299,99).v="尾";' +
    'var s=snapshot();return s;})()');
  const res = run('(function(){MAXR=500;sheets=[];restore(' + JSON.stringify(snap) + ');' +
    'return {maxr:MAXR,storeMaxr:CS()._store.maxr,cells:CS()._store.jsonCells(),' +
    'a1:CS()._store.readV(0,0),tail:CS()._store.readV(299,99)};})()');
  /* 容量只增不减：300 行快照在默认 500 行容量下无需扩容，但两者必须仍一致 */
  ok(res.maxr === res.storeMaxr && res.maxr >= 300, 'restore 预扫后全局 MAXR 与 store 容量一致', { maxr: res.maxr, storeMaxr: res.storeMaxr });
  ok(res.a1 === '甲' && res.tail === '尾', 'restore 后首尾单元格值正确', { a1: res.a1, tail: res.tail });
  const cells = JSON.parse(res.cells);
  ok(cells['120_0'].f === '=A1' && cells['120_0'].cmt === '备注', '公式与批注字段经 putBulk 保真', cells['120_0']);
  ok(Object.keys(cells).length === 4, 'restore 不多写空单元格', Object.keys(cells));
  /* 快照 → restore → 再快照应逐字节一致 */
  const again = run('snapshot()');
  ok(again === snap, 'restore 后再快照与原快照逐字节一致', { a: String(again).slice(0, 80), b: String(snap).slice(0, 80) });
}

/* ---- 4. restore 不留 live 临时对象（直写列块） ---- */
{
  const live = run('(function(){sheets=[mkSheet("S")];curSheet=0;ensureCell(0,0).v="x";' +
    'var s=snapshot();MAXR=500;sheets=[];restore(s);return CS()._store.live.size;})()');
  ok(live === 0, 'restore 后不残留 live 活对象', live);
}

/* ---- 5. 超硬顶明确拒绝 ---- */
{
  const msg = run('(function(){try{restore(JSON.stringify({sheets:[{name:"X",cells:{"1048576_0":{v:"z"}}}],cur:0}));' +
    'return "";}catch(e){return e.message;}})()');
  ok(/硬顶/.test(msg), '快照行数超过网格硬顶时明确拒绝', msg);
}

/* ---- 6. 扩容不逐行重建：恢复大快照的耗时不随行数超线性 ---- */
{
  const build = n => run('(function(){sheets=[mkSheet("S")];curSheet=0;setGridRows(' + n + ');' +
    'for(var r=0;r<' + n + ';r++){ensureCell(r,0).v="v"+r;}' +
    'return snapshot();})()');
  const restoreMs = n => {
    const snap = build(n);
    const t = Date.now();
    run('(function(){MAXR=500;sheets=[];restore(' + JSON.stringify(snap) + ');})()');
    return Date.now() - t;
  };
  restoreMs(2000);                                  // 预热
  const t2 = restoreMs(2000), t4 = restoreMs(4000);
  ok(t2 >= 0 && t4 >= 0, '两档规模恢复均可完成', { t2, t4 });
  /* 逐行扩容会让 4k 行比 2k 行慢出数倍（重建列块）；一次性扩容应接近线性。
     这里只判「没有出现数量级劣化」，避免把机器抖动写成硬门槛。 */
  ok(t4 < Math.max(t2 * 8, 400), '恢复耗时未出现逐行扩容导致的超线性劣化', { t2, t4 });
}

console.log('\n=== restore 批量直写断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);