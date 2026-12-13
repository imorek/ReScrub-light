#!/usr/bin/env node
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
function context(maxR, dateObj) {
  const c = vm.createContext(dateObj ? { console, Date: dateObj } : { console });
  const model = fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8').replace('const MAXR = 500,', 'const MAXR = ' + (maxR || 500) + ',');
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
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(0,1,'=A1+1');setCellInput(0,2,'=B1+1');setCellInput(0,3,'=C1+1');setCellInput(0,0,'2');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 3).v === 5, '长链按拓扑顺序传播', cell(c, 0, 3));
}
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(0,1,'=A1+1');setCellInput(0,2,'=A1+2');setCellInput(0,3,'=B1+C1');setCellInput(0,0,'2');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 3).v === 7, '菱形依赖每格只按依赖顺序求值', cell(c, 0, 3));
}
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(1,0,'10');setCellInput(0,1,'=IF(1,A2,A1)');setCellInput(0,0,'2');/* setCellInput 自动增量重算 */`);
  ok(String(cell(c, 0, 1).v) === '10', 'IF 未使用分支变化不错误改值', cell(c, 0, 1));
  run(c, `setCellInput(1,0,'20');/* setCellInput 自动增量重算 */`);
  ok(String(cell(c, 0, 1).v) === '20', 'IF 使用分支依赖仍触发更新', cell(c, 0, 1));
}
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(1,0,'2');setCellInput(2,0,'3');setCellInput(0,1,'=SUM(A1:A3)');setCellInput(1,0,'5');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 1).v === 9, '区域依赖增量更新', cell(c, 0, 1));
}
{
  const c = context();
  run(c, `setCellInput(0,0,'=1/0');setCellInput(0,1,'=A1');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 1).err === '#DIV/0!', '跨格错误沿增量链传播', cell(c, 0, 1));
  run(c, `setCellInput(0,0,'4');/* setCellInput 自动增量重算 */`);
  ok(String(cell(c, 0, 1).v) === '4' && !cell(c, 0, 1).err, '错误恢复后下游值与错误码同步恢复', cell(c, 0, 1));
  run(c, `setCellInput(0,0,'=A600');setCellInput(0,2,'=IFERROR(A1,99)');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 2).v === 99, '#REF! 可被增量 IFERROR 捕获', cell(c, 0, 2));
  run(c, `setCellInput(0,0,'7');/* setCellInput 自动增量重算 */`);
  ok(String(cell(c, 0, 2).v) === '7', '#REF! 恢复后 IFERROR 回正常值', cell(c, 0, 2));
}
{
  const c = context();
  run(c, `setCellInput(0,0,'2');setCellInput(0,1,'=A1+1');setCellInput(0,1,'5');setCellInput(0,0,'9');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 1).v === '5', '公式改普通值后解除下游依赖', cell(c, 0, 1));
  run(c, `setCellInput(0,1,'=A1+1');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 1).v === 10, '普通值改公式后建立新依赖', cell(c, 0, 1));
}
{
  const c = context();
  run(c, `setCellInput(0,0,'=B1');setCellInput(0,1,'=A1');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 0).v === 0 && cell(c, 0, 1).v === 0 && run(c, 'pendingSet===null'), '循环依赖回退全量重算且不死循环', { a: cell(c, 0, 0), b: cell(c, 0, 1), dirty: run(c, 'pendingSet===null') });
}
{
  const c = context();
  run(c, `setCellInput(0,0,'1');setCellInput(1,0,'2');setCellInput(0,1,'=A1+A2');recalcAll();setCellInput(0,0,'4');/* setCellInput 自动增量重算 */`);
  ok(cell(c, 0, 1).v === 6, '全量重算后依赖索引仍有效', cell(c, 0, 1));
  const before = run(c, 'JSON.stringify({v:CS().cells["0_1"].v,e:CS().cells["0_1"].err})');
  run(c, 'recalcAll()');
  const after = run(c, 'JSON.stringify({v:CS().cells["0_1"].v,e:CS().cells["0_1"].err})');
  ok(before === after, '增量结果与全量重算一致', { before, after });
}
{
  const c = context(20001);
  run(c, `(function(){for(var r=0;r<20000;r++){CS().cells[r+'_0']={v:r,f:'',s:null,cmt:''};CS().cells[r+'_1']={v:0,f:'=A'+(r+1)+'*2',s:null,cmt:''};}})()`);
  run(c, 'recalcAll()');
  const t = Date.now();
  run(c, `setCellInput(19999,0,12345);/* setCellInput 自动增量重算 */`);
  const ms = Date.now() - t;
  ok(cell(c, 19999, 1).v === 24690 && ms < 100, '2 万公式格单格增量编辑 <100ms（专项基准目标另测）', { ms, value: cell(c, 19999, 1).v });
}
{
  const c = context();
  run(c, `setCellInput(0,0,'=B1+1');setCellInput(0,1,'=A1');recalcAll();setCellInput(0,0,'=B1+2')`);
  const inc = [cell(c, 0, 0).v, cell(c, 0, 1).v];
  run(c, 'recalcAll()');
  const full = [cell(c, 0, 0).v, cell(c, 0, 1).v];
  ok(inc[0] === 2 && inc[1] === 2 && full[0] === 2 && full[1] === 2, '含常数循环引用的增量与全量结果一致', { inc, full });
}
{
  let now = 0;
  const c = context(500, { now: () => now });
  run(c, `setCellInput(0,0,'=TODAY()');setCellInput(0,1,'=A1+1')`);
  now += 86400000;
  run(c, `setCellInput(0,2,'x')`);
  ok(cell(c, 0, 0).v === 25570 && cell(c, 0, 1).v === 25571, 'TODAY 及其下游均随单格编辑更新', [cell(c, 0, 0), cell(c, 0, 1)]);
}
console.log('\n=== 增量重算断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
