#!/usr/bin/env node
/* ===========================================================================
 * test/history.assert.js —— 撤销/重做正确性断言（S1 差分撤销）
 * ---------------------------------------------------------------------------
 * 目标：证明「差分撤销」与原先的「整簿 JSON 快照」在语义上逐字段等价，
 *       并覆盖差分方案最容易翻车的几类边界：
 *         · 值与公式的撤销/重做；
 *         · 样式对象「原地改」（如清除超链接 delete ct.s.col）——引用比较会漏判；
 *         · 结构性变更（新增/删除工作表）——表及其内容都要能还原；
 *         · 工作表元数据（列宽、冻结窗格）；
 *         · 未改动的格子必须在撤销后原样保留；
 *         · 撤销层数上限与单层改动闸门。
 * 运行：node test/history.assert.js
 * 依赖：jsdom（装在同级或 _verify/node_modules 下；不可用时明确跳过，不判失败）
 * =========================================================================== */
'use strict';
const path = require('path');

let jsdom = null;
(function resolveJsdom() {
  const cands = [
    'jsdom',
    path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom'),
  ];
  for (const c of cands) { try { jsdom = require(c); return; } catch (e) { /* 继续找 */ } }
})();
if (!jsdom) { console.log('撤销断言：未安装 jsdom，跳过（不判失败）'); process.exit(0); }
const { JSDOM, VirtualConsole } = jsdom;

const ROOT = path.resolve(__dirname, '..');
const PROJECT = path.join(ROOT, 'index.html');

let pass = 0, fail = 0;
const bad = [];
const ok = n => { pass++; console.log('  \u2713 ' + n); };
const no = (n, d) => { fail++; bad.push(n + (d ? ' → ' + d : '')); console.log('  \u2717 ' + n + (d ? ' → ' + d : '')); };
const eq = (n, got, want) => (got === want ? ok(n + ' = ' + want) : no(n, '实际 ' + JSON.stringify(got) + '，期望 ' + JSON.stringify(want)));

/* 规范化整簿状态：递归按键排序、丢掉下划线临时字段，用于逐字段比对两版实现的结果 */
const STATE = '(function(){function canon(v){' +
  'if(v===null||v===undefined)return v;' +
  'if(Array.isArray(v))return v.map(canon);' +
  'if(typeof v==="object"){var o={},k=Object.keys(v).sort();for(var i=0;i<k.length;i++){if(k[i].charAt(0)==="_")continue;o[k[i]]=canon(v[k[i]]);}return o;}' +
  'return v;}return JSON.stringify(canon({sheets:sheets,cur:curSheet}));})()';
const RESET = 'sheets=[mkSheet("Sheet1"),mkSheet("Sheet2"),mkSheet("Sheet3")];curSheet=0;' +
  'undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets="";dirtyKeys=null;layout();';

(async () => {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errs.push('jsdomError: ' + (e && e.message ? e.message : e)));
  vc.on('error', (...a) => errs.push('console.error: ' + a.map(String).join(' ')));

  const dom = await JSDOM.fromFile(PROJECT, {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  });
  const w = dom.window;
  await new Promise(resolve => {
    if (w.document.readyState === 'complete') setTimeout(resolve, 900);
    else w.addEventListener('load', () => setTimeout(resolve, 900));
  });

  const ev = s => {
    try { return w.eval(s); }
    catch (e) { throw new Error('eval 失败：' + s + ' → ' + (e && e.message ? e.message : e)); }
  };

  console.log('\n[工程版] 撤销/重做正确性（S1 差分撤销）');
  eq('加载期脚本错误', errs.length, 0);
  if (errs.length) errs.slice(0, 3).forEach(e => console.log('    ! ' + e));

  /* H1 值与公式：撤销回旧值、重做回新值 */
  ev(RESET);
  ev('pushUndo()'); ev('setCellInput(0,0,"5")');
  ev('pushUndo()'); ev('setCellInput(0,0,"7")');
  ev('undo()');
  eq('H1 撤销后 A1 回到 5', String(ev('(CS().cells["0_0"]||{}).v')), '5');
  ev('redo()');
  eq('H1 重做后 A1 回到 7', String(ev('(CS().cells["0_0"]||{}).v')), '7');

  /* H2 与整簿快照逐字段等价（含新增工作表这类结构变更） */
  const ops = [
    'setCellInput(0,0,"10")',
    'setCellInput(1,1,"hello")',
    'setCellInput(2,2,"=A1")',
    'ensureCell(5,5).s={b:1,col:"#c00"}',
    'sheets.push(mkSheet("Extra"));layout()',
  ];
  ev(RESET);
  const s0 = ev('snapshot()');
  ops.forEach(o => ev(o));
  ev('recalcAll()');
  w.restore(s0);
  const A = ev(STATE);
  ev(RESET);
  ops.forEach(o => { ev('pushUndo()'); ev(o); });
  ev('recalcAll()');
  for (let i = 0; i < ops.length; i++) ev('undo()');
  const B = ev(STATE);
  eq('H2 差分撤销结果与整簿恢复逐字段一致', A === B, true);
  if (A !== B) { console.log('    A=' + A.slice(0, 260)); console.log('    B=' + B.slice(0, 260)); }

  /* H3 删除「含数据」的工作表后可撤销，且内容一并还原 */
  ev(RESET);
  ev('curSheet=1');
  ev('ensureCell(0,0).v="keepme";ensureCell(0,0).f=""');
  ev('pushUndo()');
  ev('sheets.splice(1,1);curSheet=0;layout()');
  ev('undo()');
  eq('H3 删表撤销后工作表数', ev('sheets.length'), 3);
  eq('H3 被删表内容恢复', String(ev('(sheets[1]&&sheets[1].cells["0_0"]?sheets[1].cells["0_0"].v:null)')), 'keepme');

  /* H4 样式对象「原地改」（clearLink 型）必须能撤销——引用比较会漏判，故这里专测 */
  ev(RESET);
  ev('ensureCell(0,0).s={col:"#0563c1",u:1}');
  ev('pushUndo()');
  ev('delete ensureCell(0,0).s.col;delete ensureCell(0,0).s.u');
  ev('undo()');
  eq('H4 原地改样式：颜色恢复', ev('CS().cells["0_0"].s.col'), '#0563c1');
  eq('H4 原地改样式：下划线恢复', ev('CS().cells["0_0"].s.u'), 1);

  /* H5 工作表元数据（列宽、冻结窗格）可撤销 */
  ev(RESET);
  ev('pushUndo()'); ev('CS().cw={0:150};CS().freeze={r:2,c:0}');
  ev('undo()');
  eq('H5 列宽恢复', ev('CS().cw[0]===undefined'), true);
  eq('H5 冻结窗格恢复', ev('CS().freeze.r'), 0);

  /* H6 多层撤销与重做链 */
  ev(RESET);
  for (let i = 0; i < 3; i++) { ev('pushUndo()'); ev('setCellInput(' + i + ',0,"' + (i + 1) + '")'); }
  ev('undo()'); ev('undo()');
  eq('H6 撤两层后第 1 格仍在', String(ev('(CS().cells["0_0"]||{}).v')), '1');
  eq('H6 撤两层后第 3 格已清', ev('CS().cells["2_0"]===undefined'), true);
  eq('H6 撤两层后第 2 格已清', ev('CS().cells["1_0"]===undefined'), true);
  ev('redo()'); ev('redo()');
  eq('H6 重做两层后第 2 格回来', String(ev('(CS().cells["1_0"]||{}).v')), '2');
  eq('H6 重做两层后第 3 格回来', String(ev('(CS().cells["2_0"]||{}).v')), '3');

  /* H7 未改动的格子必须在撤销后原样保留 */
  ev(RESET);
  ev('(function(){for(var r=0;r<20;r++){ensureCell(r,0).v="v"+r;}})()');
  ev('pushUndo()'); ev('setCellInput(3,1,"X")');
  ev('undo()');
  eq('H7 未变化格保留', String(ev('(CS().cells["19_0"]||{}).v')), 'v19');
  eq('H7 变化格已清', ev('CS().cells["3_1"]===undefined'), true);

  /* H8 全表改动（当前上限 500×100=5 万格）仍可撤销，且闸门常量就位 */
  ev(RESET);
  ev('pushUndo()');
  ev('(function(){for(var r=0;r<MAXR;r++)for(var q=0;q<MAXC;q++){ensureCell(r,q).v=r+"x"+q;}})()');
  ev('pushUndo()');
  eq('H8 单层改动闸门常量', ev('UNDO_OPS_MAX'), 80000);
  eq('H8 全表改动层未降级', ev('undoStack[undoStack.length-2].degraded'), false);
  ev('undo()'); ev('undo()');
  eq('H8 全表改动可撤销', ev('Object.keys(CS().cells).length'), 0);

  /* H9 撤销层数上限 */
  ev(RESET);
  for (let i = 0; i < 70; i++) { ev('pushUndo()'); ev('ensureCell(' + (i % 300) + ',0).v="' + i + '"'); }
  eq('H9 撤销层数上限', ev('undoStack.length'), 60);

  console.log('\n=== 汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) { console.log('失败项：'); bad.forEach(b => console.log('  \u00b7 ' + b)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('撤销断言执行异常：' + (e && e.message ? e.message : e)); process.exit(1); });
