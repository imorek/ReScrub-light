#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/flow-pre-v2.assert.js —— 流程回退快照统一为紧凑 v2（S6.56 / 任务清单 §三 C1）
 * ---------------------------------------------------------------------------
 * 背景：记录器面板（sidepanel.js）拍 pre 早已是紧凑快照 v2，而「把流程回放并重建到
 *   记录器」的 flowLoadToRecorder 仍在拍 v1（30 万行 × 4 列约 980 ms / 60 MB），
 *   两条路径格式不一致，且流程包 init（取自最早一步的 pre）会随来源不同而出现两种格式。
 * 本断言锁定改动后的口径：
 *   A 环境与既有基线：录制路径的 pre 本来就是 v2；
 *   B 载入路径统一：flowLoadToRecorder 每步 pre 为 v2、可被 restore() 接受、体积 < v1 的 1/2；
 *   C 流程包 init：打包出的 init 为 v2，且 restore(init) 能把表格恢复回录制起点；
 *   D 向后兼容：旧 v1 init 的流程包仍可载入，载入后新拍的 pre 仍为 v2；
 *   E 截断回退：v2 pre 下「删除某步连同其后全部」仍把表格退回该步之前；
 *   F 超限跳过：装不下（> REC_PRE_MAX）时不再保留 pre，也不白拍整簿快照。
 * 运行：node test/flow-pre-v2.assert.js
 * 依赖：jsdom（装在同级或 _verify/node_modules 下；不可用时明确跳过，不判失败）
 * =========================================================================== */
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
if (!jsdom) { console.log('流程快照格式断言：未安装 jsdom，跳过（不判失败）'); process.exit(0); }
const { JSDOM, VirtualConsole } = jsdom;

const ROOT = path.resolve(__dirname, '..');
const PROJECT = path.join(ROOT, 'index.html');

let pass = 0, fail = 0;
const bad = [];
const ok = n => { pass++; console.log('  \u2713 ' + n); };
const no = (n, d) => { fail++; bad.push(n + (d ? ' → ' + d : '')); console.log('  \u2717 ' + n + (d ? ' → ' + d : '')); };
const eq = (n, got, want) => (got === want ? ok(n + ' = ' + JSON.stringify(want)) : no(n, '实际 ' + JSON.stringify(got) + '，期望 ' + JSON.stringify(want)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 每个场景开始前把工作簿与撤销栈复位，避免上一场景的残留值影响判定 */
const RESET = 'sheets=[mkSheet("Sheet1"),mkSheet("Sheet2"),mkSheet("Sheet3")];curSheet=0;' +
  'undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets="";dirtyKeys=null;layout();';
/* 取当前工作表某行 A 列的值（空格子返回空串） */
const cellA = r => '(function(){var x=(CS().cells["' + r + '_0"]||{}).v;return x==null?"":String(x);})()';

/* 录制 n 步：每步写 A 列一行，步间留出让同批合并的缓冲先落定 */
async function recordSteps(ev, n) {
  ev('if (Recorder.on) Recorder.stop();');
  ev('Recorder.clear(); Recorder.start();');
  for (let i = 1; i <= n; i++) { ev('setCellInput(' + (i - 1) + ',0,"t' + i + '")'); await sleep(6); }
  await sleep(40);
  ev('Recorder.stop()');
}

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

  console.log('\n[A] 环境与既有基线（录制路径的 pre 本来就是 v2）');
  eq('加载期脚本错误', errs.length, 0);
  if (errs.length) errs.slice(0, 3).forEach(e => console.log('    ! ' + e));
  eq('快照函数齐备（snapshot / snapshotCompact / restore）',
    ev('typeof snapshot==="function" && typeof snapshotCompact==="function" && typeof restore==="function"'), true);
  eq('流程函数齐备（flowLoadToRecorder / flowPackFromRecorder）',
    ev('typeof flowLoadToRecorder==="function" && typeof flowPackFromRecorder==="function"'), true);
  ev(RESET);
  ev('setCellInput(0,0,"base-anchor")');
  await recordSteps(ev, 3);
  const recHead = ev('(function(){var it=Recorder.items,p="";for(var i=0;i<it.length;i++)if(it[i].pre){p=it[i].pre;break;}return p?p.slice(0,7):"";})()');
  eq('录制路径 pre 头为 {"v":2,', recHead, '{"v":2,');

  console.log('\n[B] 载入路径统一为 v2（本次改动）');
  ev('globalThis.__flowA = flowPackFromRecorder("A","self");');
  eq('流程包 init 非空', ev('!!globalThis.__flowA.init'), true);
  eq('流程包 init 头为 {"v":2,', ev('String(globalThis.__flowA.init||"").slice(0,7)'), '{"v":2,');
  eq('flowLoadToRecorder 返回 true', await ev('flowLoadToRecorder(globalThis.__flowA)'), true);
  const loadStat = ev('(function(){var n=0,v=0;Recorder.items.forEach(function(x){if(x.pre){n++;if(x.pre.slice(0,7)===\'{"v":2,\')v++;}});return n+"|"+v;})()');
  const parts = String(loadStat).split('|');
  eq('载入后带 pre 的步骤数', Number(parts[0]), 3);
  eq('其中格式为 v2 的步骤数', Number(parts[1]), 3);
  eq('载入路径的 pre 可被 restore() 接受',
    ev('(function(){var p=null;Recorder.items.forEach(function(x){if(!p&&x.pre)p=x.pre;});if(!p)return "no-pre";try{restore(p);return "ok";}catch(e){return "throw:"+e.message;}})()'), 'ok');
  ev(RESET);
  ev('(function(){var st=CS()._store;st.ensureRows(500);for(var r=0;r<500;r++)for(var c=0;c<4;c++)st.putBulk(r,c,{v:"v"+r+"-"+c});})()');
  const ratio = ev('(function(){var v1=snapshot().length,v2=snapshotCompact().length;return (v2/v1).toFixed(3);})()');
  eq('v2 体积 < v1 的 1/2（2000 格实测比 ' + ratio + '）', Number(ratio) < 0.5, true);

  console.log('\n[C] 流程包 init 为 v2，且能恢复录制起点');
  ev(RESET);
  ev('(function(){var st=CS()._store;st.ensureRows(200);for(var r=0;r<200;r++)for(var c=0;c<4;c++)st.putBulk(r,c,{v:"seed"+r+"-"+c});})()');
  ev('setCellInput(0,0,"anchor")');
  ev('globalThis.__v1AtStart = snapshot();');
  eq('对照 v1 快照不以 v2 标识开头', ev('globalThis.__v1AtStart.slice(0,6)'), '{"shee');
  await recordSteps(ev, 3);
  ev('globalThis.__flowC = flowPackFromRecorder("C","self");');
  eq('打包出的 init 头为 {"v":2,', ev('String(globalThis.__flowC.init||"").slice(0,7)'), '{"v":2,');
  ev('setCellInput(0,0,"zzz")');
  ev('restore(globalThis.__flowC.init)');
  eq('restore(init) 回到录制起点 A1', ev(cellA(0)), 'anchor');
  eq('录制起点的 A2 = seed1-0', ev(cellA(1)), 'seed1-0');
  const initRatio = Number(ev('String(globalThis.__flowC.init).length / globalThis.__v1AtStart.length'));
  eq('init 体积 < 同状态 v1 快照的 1/2（实测比 ' + initRatio.toFixed(3) + '）', initRatio < 0.5, true);

  console.log('\n[D] 向后兼容：旧 v1 init 的流程包仍可载入');
  ev(RESET);
  ev('setCellInput(0,0,"LEGACY")');
  ev('globalThis.__v1Init = snapshot();');
  eq('v1 init 不以 v2 标识开头', ev('globalThis.__v1Init.slice(0,6)'), '{"shee');
  ev('setCellInput(0,0,"changed")');
  ev('globalThis.__legacy = {v:1,sig:FLOW_SIG,id:"flegacy",name:"legacy",author:"legacy",type:"shared",created:"x",init:globalThis.__v1Init,steps:[{n:1,t:"00:00:00",kind:"cmd",text:"写 A2",op:{t:"set",writes:[{r:1,c:0,text:"from-step"}]}}],nodes:null};');
  eq('载入 v1 流程包返回 true', await ev('flowLoadToRecorder(globalThis.__legacy)'), true);
  eq('v1 init 把起点恢复为 LEGACY', ev(cellA(0)), 'LEGACY');
  eq('第 1 步执行后 A2 = from-step', ev(cellA(1)), 'from-step');
  eq('载入 v1 包后新拍的 pre 仍为 v2',
    ev('(function(){var it=Recorder.items;for(var i=0;i<it.length;i++)if(it[i].pre)return it[i].pre.slice(0,7);return "";})()'), '{"v":2,');

  console.log('\n[E] v2 pre 下截断回退仍正确');
  ev(RESET);
  await recordSteps(ev, 3);
  ev('globalThis.__flowE = flowPackFromRecorder("E","self");');
  eq('载入流程返回 true', await ev('flowLoadToRecorder(globalThis.__flowE)'), true);
  /* flow 由「录制」打包而来，steps 里含「开始记录 / 停止记录」两条标记步（无 op），
     载入时一并重建，故条目数 = flow.steps.length */
  eq('载入后条目数 = 流程步数', ev('Recorder.items.length'), Number(ev('globalThis.__flowE.steps.length')));
  eq('其中带 pre 的条目数 = 3', ev('(function(){var n=0;Recorder.items.forEach(function(x){if(x.pre)n++;});return n;})()'), 3);
  /* 删除第 2 个带 pre 的条目（即第二个输入步）→ 连同其后全部截断，回退到该步执行之前（A1=t1） */
  ev('(function(){var seen=0,t=null;for(var i=0;i<Recorder.items.length;i++){if(Recorder.items[i].pre){seen++;if(seen===2){t=Recorder.items[i];break;}}}Recorder.remove(t.id);})()');
  eq('删除第 2 个带 pre 的条目后剩余条目数', ev('Recorder.items.length'), 2);
  eq('截断回退后 A1 = t1', ev(cellA(0)), 't1');
  eq('截断回退后 A2 为空', ev(cellA(1)), '');
  eq('截断回退后 A3 为空', ev(cellA(2)), '');

  console.log('\n[F] 超限（> REC_PRE_MAX）直接跳过，不做无谓整簿快照');
  ev('setGridRows(10000)');
  ev(RESET);
  ev('(function(){var st=CS()._store;st.ensureRows(10000);var v="0123456789ABCDEFGHIJ";for(var r=0;r<10000;r++)for(var c=0;c<4;c++)st.putBulk(r,c,{v:v});})()');
  const bigV2 = Number(ev('snapshotCompact().length'));
  eq('大表 v2 快照长度 > REC_PRE_MAX（实测 ' + bigV2 + '）', bigV2 > 400000, true);
  ev('globalThis.__flowF = {v:1,sig:FLOW_SIG,id:"fF",name:"F",author:"a",type:"self",created:"x",init:null,' +
     'steps:[{n:1,t:"00:00:00",kind:"cmd",text:"s1",op:{t:"set",writes:[{r:0,c:0,text:"a"}]}},' +
     '{n:2,t:"00:00:00",kind:"cmd",text:"s2",op:{t:"set",writes:[{r:1,c:0,text:"b"}]}},' +
     '{n:3,t:"00:00:00",kind:"cmd",text:"s3",op:{t:"set",writes:[{r:2,c:0,text:"c"}]}}],nodes:null};');
  eq('载入大表流程返回 true', await ev('flowLoadToRecorder(globalThis.__flowF)'), true);
  eq('超限后每步 pre 均不保留', ev('Recorder.items.every(function(x){return x.pre===null;})'), true);
  eq('超限后步骤文本仍保留（3 条）', ev('Recorder.items.length'), 3);

  console.log('\n=== 流程回退快照统一 v2 断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：' + bad.join('；'));
  process.exit(fail ? 1 : 0);
})();
