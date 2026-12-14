#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/recalc.assert.js —— P3-S4.2「公式热数据视图与批量重算优化」专项断言
 * ---------------------------------------------------------------------------
 * 覆盖本次改动引入的两条新机制，且刻意设计成「写错就会失败」：
 *   1. 求值窗口状态从 idx→{w,d} 的 Map 迁到列块内的 Uint32Array
 *      · 跨 1000 行块边界互不影响；
 *      · 删格后窗口位清零；
 *      · 窗口号单调自增，连续 300 次编辑（超过 Uint8 上限）结果仍正确；
 *      · store 上不再有 win Map。
 *   2. 依赖图 / 求值闭包的键由 "行_列" 字符串改为存储下标 idx
 *      · 跨行块、跨列的依赖传播正确；
 *      · 全量重算与增量重算结果一致；
 *      · 易失函数（TODAY）仍随编辑失效重算。
 *   3. eachFormula 批量遍历
 *      · 活对象与分块缓冲混排时，公式格计数与 each() 一致（不漏）；
 *      · 同一格同时在活对象与缓冲中时只报一次（不重）。
 * 运行：node test/recalc.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

function context(maxR, dateObj) {
  const c = vm.createContext(dateObj ? { console, Date: dateObj } : { console });
  const model = fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8')
    .replace('const MAXR = 500,', 'const MAXR = ' + (maxR || 500) + ',');
  vm.runInContext(model, c);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/formula.js'), 'utf8'), c);
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', c);
  return c;
}
function run(c, src) { return vm.runInContext(src, c); }
function cell(c, r, col) { return run(c, `getCell(${r},${col})`); }

let pass = 0, fail = 0;
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + JSON.stringify(actual) : '')); }
}

/* --- eachFormula：覆盖与去重 --------------------------------------------- */
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(0,1,'=A1*2');setCellInput(1,0,'5');setCellInput(1,1,'x');`);
  run(c, 'CS()._store.compact()');                       /* 以上 4 格落进分块缓冲 */
  run(c, `setCellInput(2,0,'7');setCellInput(2,1,'=A3*3');`);   /* 这 2 格留在活对象侧 */
  const viaFormula = run(c, `(function(){var n=0;CS()._store.eachFormula(function(){n++;});return n;})()`);
  const viaEach = run(c, `(function(){var n=0;CS()._store.each(function(r,cc,o){if(o.f)n++;});return n;})()`);
  ok(viaFormula === 2 && viaEach === 2, 'eachFormula 覆盖与 each 一致（活对象与缓冲混排，不漏）', { viaFormula, viaEach });
}
{
  const c = context();
  run(c, `CS().cells['0_1'] = {v:0,f:'=1+1',s:null,cmt:''};`);   /* putObj：同时写分块缓冲与活对象 */
  const n = run(c, `(function(){var n=0;CS()._store.eachFormula(function(){n++;});return n;})()`);
  ok(n === 1, '同一格同时在活对象与分块缓冲中只报一次（不重）', n);
}
{
  const c = context();
  run(c, `CS().cells['0_0']={v:'',f:'',s:null,cmt:''};CS().cells['0_1']={v:'',f:'',s:null,err:'#DIV/0!',cmt:''};`);
  const plain = run(c, `(function(){var n=0;CS()._store.eachFormula(function(){n++;});return n;})()`);
  const withErr = run(c, `(function(){var n=0;CS()._store.eachFormula(function(){n++;},true);return n;})()`);
  ok(plain === 0 && withErr === 1, 'includeErr 只把带错误码的格并入，普通空值不算公式格', { plain, withErr });
}

/* --- 求值窗口状态：块内类型化数组 ---------------------------------------- */
{
  const c = context(2000);
  run(c, `CS()._store.setWin(99900,7);CS()._store.setDone(99900,7);CS()._store.setWin(100000,3);`);
  const w1 = run(c, 'CS()._store.winOf(99900)'), w2 = run(c, 'CS()._store.winOf(100000)');
  const d1 = run(c, 'CS()._store.doneOf(99900)'), d2 = run(c, 'CS()._store.doneOf(100000)');
  ok(w1 === 7 && w2 === 3 && d1 === 7 && d2 === 0,
     '窗口状态跨 1000 行块边界互不影响', { w1, w2, d1, d2 });
}
{
  const c = context(2000);
  run(c, `CS()._store.setWin(99900,9);CS()._store.setDone(99900,9);CS()._store.remove(99900);`);
  ok(run(c, 'CS()._store.winOf(99900)') === 0 && run(c, 'CS()._store.doneOf(99900)') === 0,
     '删格后窗口位随缓冲一并清零', [run(c, 'CS()._store.winOf(99900)'), run(c, 'CS()._store.doneOf(99900)')]);
}
{
  const c = context();
  ok(run(c, 'CS()._store.win === undefined'), '窗口状态不再是 store 上的 Map');
  ok(run(c, 'CS()._store.winOf(500)') === 0, '未求值过的格窗口号为 0（惰性块不报错）');
}
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(0,1,'=A1+1');`);
  for (let i = 0; i < 300; i++) run(c, `setCellInput(0,0,'${i + 2}')`);
  ok(cell(c, 0, 1).v === 302, '连续 300 次编辑后增量仍正确（窗口号超 Uint8 上限也不回绕）', cell(c, 0, 1));
}

/* --- 依赖图数字键：跨块、跨列传播 ---------------------------------------- */
{
  const c = context(3000);
  run(c, `setCellInput(1500,0,'10');setCellInput(999,0,'=A1501+1');`);
  ok(cell(c, 999, 0).v === 11, '跨行块引用（999 引用 1500）首次求值正确', cell(c, 999, 0));
  run(c, `setCellInput(1500,0,'20');`);
  ok(cell(c, 999, 0).v === 21, '跨行块依赖随编辑增量更新', cell(c, 999, 0));
}
{
  const c = context(3000);
  run(c, `setCellInput(2500,99,'4');setCellInput(0,0,'1');setCellInput(250,0,'=CV2501+A1');`);
  ok(cell(c, 250, 0).v === 5, '跨列（A 列引用同一行的 CV 列与自身列）求和正确', cell(c, 250, 0));
  run(c, `setCellInput(2500,99,'9');`);
  ok(cell(c, 250, 0).v === 10, '跨列依赖随编辑增量更新', cell(c, 250, 0));
}
{
  const c = context(3001);
  run(c, `(function(){for(var r=0;r<3000;r++){CS().cells[r+'_0']={v:r,f:'',s:null,cmt:''};`
    + `CS().cells[r+'_1']={v:0,f:'=A'+(r+1)+'*2',s:null,cmt:''};}})();recalcAll();`);
  const bad = run(c, `(function(){var n=0;var st=CS()._store;for(var r=0;r<3000;r++){if(st.readV(r,1)!==r*2)n++;}return n;})()`);
  run(c, `setCellInput(2999,0,'12345');`);
  const inc = cell(c, 2999, 1).v;
  run(c, 'recalcAll()');
  const full = cell(c, 2999, 1).v;
  ok(bad === 0 && inc === 24690 && full === 24690,
     '3000 行跨 3 个行块：全量结果正确、编辑后增量与全量一致', { bad, inc, full });
}
{
  const c = context();
  run(c, `setCellInput(0,0,'3');setCellInput(0,1,'=A1*2');setCellInput(1,1,'=B1+1');`);
  const a = run(c, 'JSON.stringify([getCell(0,1).v,getCell(1,1).v])');
  run(c, 'recalcAll()');
  const b = run(c, 'JSON.stringify([getCell(0,1).v,getCell(1,1).v])');
  ok(a === b, '连续全量重算结果稳定（窗口号自增不误用上一轮状态）', { a, b });
}
{
  const c = context(2001);
  run(c, `(function(){for(var r=0;r<2000;r++){CS().cells[r+'_0']={v:r,f:'',s:null,cmt:''};`
    + `CS().cells[r+'_1']={v:0,f:'=A'+(r+1)+'+1',s:null,cmt:''};}})();`);
  run(c, 'CS()._store.compact()');
  run(c, 'recalcAll()');
  const bad = run(c, `(function(){var n=0;for(var r=0;r<2000;r++){if(getCell(r,1).v!==r+1)n++;}return n;})()`);
  ok(bad === 0, 'compact 把活对象写回缓冲后，全量重算结果仍正确', bad);
}
{
  let now = 0;
  const c = context(500, { now: () => now });
  run(c, `setCellInput(0,0,'=TODAY()');setCellInput(0,1,'=A1+1');`);
  now += 86400000;
  run(c, `setCellInput(0,2,'x')`);
  ok(cell(c, 0, 0).v === 25570 && cell(c, 0, 1).v === 25571,
     '数字键后易失登记仍生效：TODAY 及其下游随编辑更新', [cell(c, 0, 0), cell(c, 0, 1)]);
}

console.log('\n=== 公式热数据视图与批量重算断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
