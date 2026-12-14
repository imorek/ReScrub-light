#!/usr/bin/env node
'use strict';
const path = require('path');
function resolveJsdom() {
  for (const c of ['jsdom', path.join(__dirname, 'node_modules', 'jsdom'), path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')]) {
    try { return require(c); } catch (e) {}
  }
  console.error('× 需要 jsdom'); process.exit(2);
}
const { JSDOM, VirtualConsole } = resolveJsdom();
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(good, name, detail) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
(async () => {
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window;
  await new Promise(resolve => {
    const done = () => setTimeout(resolve, 200);
    if (w.document.readyState === 'complete') done();
    else w.addEventListener('load', done);
  });

  const calls = [];
  await w.eval(`(async function(){
    window.__summaryCalls = [];
    beSummaryCall = async function(p){
      __summaryCalls.push(p.phase);
      if(p.phase==='start') return {ok:true,id:'s1'};
      if(p.phase==='append') return {ok:true,id:'s1'};
      if(p.phase==='finish') return {ok:true,rows:3,cols:2,preview:[],encoding:'utf-8',delimiter:',',chunks:2,bytes:16};
      return {};
    };
  })()`);
  const file = { size: 20 * 1024 * 1024 };
  file.slice = (a,b) => ({ text: () => Promise.resolve('a,b\n1,"x,y"\n2,z\n') });
  w.file = file;
  w.beFileChunks = function(){ throw new Error('摘要路径不得先收集全部分块'); };
  w.dlg = w.document.createElement('div');
  w.dlg.appendChild(w.document.createElement('div')).className = 'be-out';
  const result = await w.eval('beUploadSummary(file, dlg)');
  calls.push(...w.__summaryCalls);
  ok(result === true, '超限文件成功下沉到摘要接口');
  const expected = ['start'].concat(Array(39).fill('append'), ['finish']);
  ok(calls.join(',') === expected.join(','), '20MB 文件按 512KB 分 40 块完成摘要', calls);

  const estimateFile = { size: 8192 };
  estimateFile.slice = (a,b) => ({text:()=>Promise.resolve('a,b,c\n')});
  w.estimateFile = estimateFile;
  const estimate = await w.eval('beEstimateCells(estimateFile)');
  ok(estimate === 6, '估算单元格按文件大小与列数计算', estimate);

  await w.eval(`(async function(){
    beSummaryCall = async function(){ throw new Error('offline'); };
  })()`);
  const fallback = await w.eval('beUploadSummary(file, dlg)');
  ok(fallback === false, '摘要接口失败时允许回退到本地流式导入');

  w.bigFile = {size:20*1024*1024, name:'big.csv'};
  w.bigFile.slice = (a,b) => ({text:()=>Promise.resolve('a,b\n')});
  const routedSize = await w.eval(`(async function(){
    BE.on = true;
    beCheck = function(){};
    window.__largeSize = 0;
    beUploadSummary = async function(f){ __largeSize = f.size; return true; };
    openDataBoostDlg();
    const input = document.querySelector('#beFile');
    Object.defineProperty(input, 'files', {value:[bigFile]});
    input.dispatchEvent(new Event('change', {bubbles:true}));
    await new Promise(resolve=>setTimeout(resolve, 80));
    return __largeSize;
  })()`);
  ok(routedSize === 20 * 1024 * 1024, '文件选择事件在线超限优先摘要且不整文件解析', routedSize);
  console.log('\n=== 超限下沉客户端断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
