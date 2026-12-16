#!/usr/bin/env node
/* ===========================================================================
 * test/recorder-truncate.assert.js —— 记录面板「删除某步即截断其后所有步骤」断言
 * ---------------------------------------------------------------------------
 * 场景（用户口径）：共 10 个操作步，删除第 7 步时，第 7 步**及其之后**的步骤全部删除，
 *   表格同步回退到第 7 步执行之前的状态。
 * 覆盖：
 *   A 界面序号口径：点界面上第 7 条的「×」→ 列表只剩 1..6 条、操作步数 5、表格回到该步之前；
 *   B 操作步口径：删除第 7 个操作步（其界面序号为 8，因为「开始记录」也占一个序号）→ 剩 6 个操作步；
 *   C 末步：删除最后一步只删 1 条，前面的步骤与表格改动都保留；
 *   D 撤销可回：删除引起的表格回退本身可被「撤销」恢复，重做又回到删除后的状态。
 * 运行：node test/recorder-truncate.assert.js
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
if (!jsdom) { console.log('记录面板截断删除断言：未安装 jsdom，跳过（不判失败）'); process.exit(0); }
const { JSDOM, VirtualConsole } = jsdom;

const ROOT = path.resolve(__dirname, '..');
const PROJECT = path.join(ROOT, 'index.html');

let pass = 0, fail = 0;
const bad = [];
const ok = n => { pass++; console.log('  \u2713 ' + n); };
const no = (n, d) => { fail++; bad.push(n + (d ? ' → ' + d : '')); console.log('  \u2717 ' + n + (d ? ' → ' + d : '')); };
const eq = (n, got, want) => (got === want ? ok(n + ' = ' + want) : no(n, '实际 ' + JSON.stringify(got) + '，期望 ' + JSON.stringify(want)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 每个场景开始前把工作簿与撤销栈复位，避免上一场景的残留值影响回退判定 */
const RESET = 'sheets=[mkSheet("Sheet1"),mkSheet("Sheet2"),mkSheet("Sheet3")];curSheet=0;' +
  'undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets="";dirtyKeys=null;layout();';

/* 取当前工作表某行 A 列的值（空格子返回空串） */
const cellA = r => '(function(){var x=(CS().cells["' + r + '_0"]||{}).v;return x==null?"":String(x);})()';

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

  console.log('\n[真机] 记录面板：删除某步连同其后所有步骤（截断回退）');
  eq('加载期脚本错误', errs.length, 0);
  if (errs.length) errs.slice(0, 3).forEach(e => console.log('    ! ' + e));
  eq('Recorder 已就绪', ev('typeof Recorder === "object" && typeof Recorder.remove === "function"'), true);

  /* 造「开始记录 + 10 个操作步」：每次输入后让同批合并的缓冲先落定，保证一格一条 */
  async function build10() {
    ev(RESET);
    ev('if (Recorder.on) Recorder.stop(); Recorder.clear(); Recorder.start();');
    for (let i = 1; i <= 10; i++) { ev('setCellInput(' + (i - 1) + ', 0, "v' + i + '")'); await sleep(6); }
    await sleep(40);
  }
  /* 取界面上第 n 条（显示序号）右侧的「×」并真实点击 */
  function clickDel(n) {
    const rows = Array.prototype.slice.call(w.document.querySelectorAll('.rec-item'));
    const row = rows.filter(el => (el.querySelector('.no') || {}).textContent === String(n))[0];
    if (!row) throw new Error('界面上找不到第 ' + n + ' 条');
    row.querySelector('.rec-del').click();
    return row.getAttribute('data-id');
  }
  const seqOf = () => ev('Recorder.items.map(function(x){return x.n;}).join(",")');
  const lenOf = () => ev('Recorder.items.length');
  const toastTxt = () => {
    const ts = Array.prototype.slice.call(w.document.querySelectorAll('.toast'));
    return ts.length ? ts[ts.length - 1].textContent : '';
  };
  const vals = (from, to) => { let a = []; for (let r = from; r <= to; r++) a.push(String(ev(cellA(r)))); return a.join('|'); };

  /* ---------------- A. 界面序号口径：删第 7 条 ---------------- */
  await build10();
  eq('A 操作步 steps()', ev('Recorder.steps()'), 10);
  eq('A 列表条目数（1 条标记 + 10 步）', lenOf(), 11);
  eq('A 条目序号序列', seqOf(), '1,2,3,4,5,6,7,8,9,10,11');
  eq('A 第 7 条对应的操作', ev('(function(){var i=Recorder.items.filter(function(x){return x.n===7;})[0];return i.kind+" "+i.text;})()'), 'input A6 ← v6');
  eq('A 删除前 A1..A10', vals(0, 9), 'v1|v2|v3|v4|v5|v6|v7|v8|v9|v10');
  clickDel(7);
  eq('A 删除后列表条目数', lenOf(), 6);
  eq('A 删除后序号序列（1..6）', seqOf(), '1,2,3,4,5,6');
  eq('A 删除后 steps()', ev('Recorder.steps()'), 5);
  eq('A 表格回退到第 7 步之前：A1..A5', vals(0, 4), 'v1|v2|v3|v4|v5');
  eq('A 被删步骤的效果全部消失：A6..A10', vals(5, 9), '||||');
  eq('A 界面列表同步为 6 条', w.document.querySelectorAll('.rec-item').length, 6);
  eq('A 提示文案写明「及其后 4 步」', /已删除第 7 步及其后 4 步/.test(toastTxt()), true);

  /* ---------------- D. 删除引起的回退可被撤销（误删可 Ctrl+Z 撤回） ---------------- */
  ev('undo()');
  eq('D 撤销后 A6..A10 恢复', vals(5, 9), 'v6|v7|v8|v9|v10');
  eq('D 撤销后 A1..A5 不变', vals(0, 4), 'v1|v2|v3|v4|v5');
  eq('D 撤销未被降级为「无法回退」', /改动过大|无法回退/.test(toastTxt()), false);
  ev('redo()');
  eq('D 重做后 A6..A10 再次消失', vals(5, 9), '||||');
  eq('D 撤销/重做本身各记一条，列表为 原 6 条 + 2 条', lenOf(), 8);
  eq('D 被删掉的第 7、8、9 条没有回到列表', ev('Recorder.items.slice(0,6).map(function(x){return x.n;}).join(",")'), '1,2,3,4,5,6');
  eq('D 新增两条记录分别是撤销与重做', ev('Recorder.items.slice(6).map(function(x){return x.kind;}).join(",")'), 'undo,redo');

  /* ---------------- B. 操作步口径：删第 7 个操作步（界面序号 8） ---------------- */
  await build10(); ev('renderRecordList()');
  const idB = clickDel(8);
  eq('B 第 7 个操作步的界面序号是 8', idB !== null, true);
  eq('B 删除后列表条目数', lenOf(), 7);
  eq('B 删除后序号序列（1..7）', seqOf(), '1,2,3,4,5,6,7');
  eq('B 删除后 steps()', ev('Recorder.steps()'), 6);
  eq('B 表格保留 A1..A6', vals(0, 5), 'v1|v2|v3|v4|v5|v6');
  eq('B A7..A10 已消失', vals(6, 9), '|||');

  /* ---------------- C. 末步：只删 1 条 ---------------- */
  await build10(); ev('renderRecordList()');
  clickDel(11);
  eq('C 删除末步后列表条目数', lenOf(), 10);
  eq('C 删除末步后 steps()', ev('Recorder.steps()'), 9);
  eq('C 表格保留 A1..A9', vals(0, 8), 'v1|v2|v3|v4|v5|v6|v7|v8|v9');
  eq('C A10 已消失', vals(9, 9), '');
  eq('C 提示文案只提一条', /已删除第 11 步，表格已同步回退/.test(toastTxt()), true);

  console.log('\n=== 记录面板截断删除断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (bad.length) console.log('失败项：\n  - ' + bad.join('\n  - '));
  dom.window.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('\n执行异常：' + (e && e.stack ? e.stack : e)); process.exit(2); });
