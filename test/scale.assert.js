#!/usr/bin/env node
'use strict';
const path = require('path');
const assert = require('assert');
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
JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    const result = w.eval(`(function(){
      const s = CS(), g = document.getElementById('gscroll');
      Object.defineProperty(g, 'clientWidth', { value: 333, configurable: true });
      Object.defineProperty(g, 'clientHeight', { value: 177, configurable: true });
      viewScale = 1; s.cw = {0:50,3:100}; s.rh = {0:30,4:40}; layout();
      function linearRows(st,h){
        let r0=0,r1=MAXR-1;
        for(let r=0;r<MAXR;r++){if(s._ry[r]+rh(r)>st){r0=r;break;}}
        for(let r=r0;r<MAXR;r++){if(s._ry[r]>st+h){r1=r-1;break;}}
        return [Math.max(0,r0-1),Math.min(MAXR-1,r1+1)];
      }
      function linearCols(sl,w){
        let c0=0,c1=MAXC-1;
        for(let c=0;c<MAXC;c++){if(s._cx[c]+cw(c)>sl){c0=c;break;}}
        for(let c=c0;c<MAXC;c++){if(s._cx[c]>sl+w){c1=c-1;break;}}
        return [Math.max(0,c0-1),Math.min(MAXC-1,c1+1)];
      }
      let rowMismatch='',colMismatch='',hitMismatch='';
      const points=[-1,0,1,21,22,29,30,49,50,72,100,177,333,500,1000,s._th-1,s._th,s._th+1,s._tw,s._tw+1];
      points.forEach(function(p){
        g.scrollTop=p;g.scrollLeft=p;
        if(JSON.stringify(visRows())!==JSON.stringify(linearRows(p,g.clientHeight))) rowMismatch+=p+';';
        if(JSON.stringify(visCols())!==JSON.stringify(linearCols(p,g.clientWidth))) colMismatch+=p+';';
        function oldIdx(arr,pos,sizeFn,n){for(let i=0;i<n;i++)if(pos<arr[i]+sizeFn(i))return i;return n-1;}
        if(idxAt(s._ry,p,rh,MAXR)!==oldIdx(s._ry,p,rh,MAXR)) hitMismatch+='r'+p+';';
        if(idxAt(s._cx,p,cw,MAXC)!==oldIdx(s._cx,p,cw,MAXC)) hitMismatch+='c'+p+';';
      });
      const before=s._cx; layout(); const cacheSame=before===s._cx;
      s.cw[0]=60;layout(); const changed=before!==s._cx && s._cx[1]===60;
      const after=s._cx;layout();const cacheAfterChange=after===s._cx;
      s.cw={};s.rh={};viewScale=1.25;layout();
      const defaults=s._cx[1]===COL_W*1.25 && s._ry[1]===ROW_H*1.25 && s._tw===MAXC*COL_W*1.25 && s._th===MAXR*ROW_H*1.25;
      /* 整簿撤销链：公开 snapshot() 作为语义对照，不比较属性顺序。 */
      sheets=[mkSheet('S1')];curSheet=0;layout();undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets='';dirtyKeys=null;
      const states=[];
      function snap(){return JSON.parse(snapshot());}
      function step(fn){pushUndo();const before=snap();fn();states.push({before:before,after:snap()});}
      step(function(){setCellInput(0,0,'1');});
      step(function(){setCellInput(0,0,'2');});
      step(function(){ensureCell(0,0).s={col:'red',b:1,u:1};});
      step(function(){const ct=ensureCell(0,0);delete ct.s.col;ct.link='https://example.test';});
      step(function(){s.cw[0]=88;s.rh[0]=44;});
      step(function(){s.merges.push({r1:0,c1:0,r2:1,c2:1});s.filters={col:0,op:'x',val:'y'};s.dv['0_0']='list';s.conds=[{type:'x'}];s.freeze={r:1,c:1};s.names={N:'A1'};});
      step(function(){sheets.push(mkSheet('S2'));curSheet=1;setCellInput(2,1,'second');});
      step(function(){ensureCell(0,0).v='firstChanged';ensureCell(2,1).v='secondChanged';});
      step(function(){sheets.splice(1,1);curSheet=0;});
      step(function(){setCellInput(0,0,'final');});
      for(let i=0;i<30;i++) step(function(){setCellInput(10,i%5,String(i));});
      const undoStates=[];
      for(let i=states.length-1;i>=0;i--){undo();undoStates.push({i:i,got:snap()});}
      const redoStates=[];
      for(let i=0;i<states.length;i++){redo();redoStates.push({i:i,got:snap(),uc:undoStack.length,rc:redoStack.length});}
      const finalUndoCount=undoStack.length, finalRedoCount=redoStack.length;
      const external=snapshot(), externalIsString=typeof external==='string';
      restore(external); const externalSame=JSON.stringify(snap())===external;
      for(let i=0;i<65;i++)pushUndo();
      const stackLimit=undoStack.length===60;
      for(let i=0;i<7;i++){pushUndo();sheets.push(mkSheet('F'+i));curSheet=sheets.length-1;}
      const dirtyGate=UNDO_OPS_MAX===80000 && undoStack.length<=60;
      return {rowMismatch,colMismatch,hitMismatch,cacheSame,changed,cacheAfterChange,defaults,states,undoStates,redoStates,undoCount:finalUndoCount,redoCount:finalRedoCount,externalIsString,externalSame,stackLimit,dirtyGate};
    })()`);
    ok(!result.rowMismatch, 'visRows 与线性实现逐点等价', result.rowMismatch);
    ok(!result.colMismatch, 'visCols 与线性实现逐点等价', result.colMismatch);
    ok(!result.hitMismatch, 'idxAt 与线性命中测试逐点等价', result.hitMismatch);
    ok(result.cacheSame, 'layout 未变化时复用缓存');
    ok(result.changed, '列宽原地变化会使缓存失效并重建');
    ok(result.cacheAfterChange, '变化后再次 layout 可复用缓存');
    ok(result.defaults, '默认尺寸与缩放快路径结果正确');
    let undoBad = '', redoBad = '';
    result.undoStates.forEach(x => {
      try { assert.deepStrictEqual(x.got, result.states[x.i].before); }
      catch (e) { undoBad += x.i + ';'; }
    });
    result.redoStates.forEach(x => {
      try { assert.deepStrictEqual(x.got, result.states[x.i].after); }
      catch (e) { redoBad += x.i + ';'; }
    });
    ok(!undoBad, '40 步整簿状态均可正确撤销', undoBad);
    ok(!redoBad, '40 步整簿状态均可正确重做', redoBad);
    ok(result.undoCount === result.states.length && result.redoCount === 0, '撤销/重做栈最终状态正确', 'undo=' + result.undoCount + '，redo=' + result.redoCount + '，states=' + result.states.length + '，轨迹=' + result.redoStates.map(x => x.uc + '/' + x.rc).join(','));
    ok(result.externalIsString && result.externalSame, '外部 snapshot/restore JSON 格式与语义保持兼容');
    ok(result.stackLimit, '普通撤销栈最多保留 60 层');
    ok(result.dirtyGate, '记脏差分容量闸门与 60 层上限有效');
    console.log('\n=== 规模优化断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 500);
  if (w.document.readyState === 'complete') run(); else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
