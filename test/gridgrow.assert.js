#!/usr/bin/env node
'use strict';
/* 对照树 gridgrow 语义矩阵，适配当前 STORE_BLK=100 与冷块实现。 */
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
    if (w.document.readyState === 'complete') done(); else w.addEventListener('load', done);
  });
  const raw = w.eval(`(function(){
    var out=[];
    function rec(name,good,detail){out.push({name:name,good:!!good,detail:detail||''});}
    rec('默认行上限仍是 500',MAXR===500,'实际 '+MAXR);
    rec('默认 store.maxr = 500',CS()._store.maxr===500);
    rec('默认块数随 STORE_BLK 计算',CS()._store.nblk===Math.ceil(500/STORE_BLK),'实际 '+CS()._store.nblk);
    var old=setGridRows(300000);
    rec('setGridRows 返回旧值 500',old===500,'实际 '+old);
    rec('MAXR 抬到 300000',MAXR===300000,'实际 '+MAXR);
    rec('全部工作表 store.maxr 同步抬升',sheets.every(function(s){return s._store.maxr===300000;}));
    rec('块数按 100 行块扩容',CS()._store.nblk===Math.ceil(300000/STORE_BLK),'实际 '+CS()._store.nblk);
    layout();
    rec('行前缀和重建为 300000 长',CS()._ry.length===300000,'实际 '+CS()._ry.length);
    rec('列前缀和仍为 100 长',CS()._cx.length===100);
    CS()._store.writeV(600,0,'r600');CS()._store.writeV(1000,0,'r1000');
    CS()._store.writeV(1500,0,'r1500');CS()._store.writeV(299999,3,'last');
    rec('第 600 行跨旧容量可读可写',CS()._store.readV(600,0)==='r600','读到 '+JSON.stringify(CS()._store.readV(600,0)));
    rec('第 1000 行可读可写',CS()._store.readV(1000,0)==='r1000');
    rec('第 1500 行可读可写',CS()._store.readV(1500,0)==='r1500');
    rec('最后一行可读可写',CS()._store.readV(299999,3)==='last');
    rec('299999 行判为存在',CS()._store.existsRC(299999,3)===true);
    rec('300000 行判为不存在',CS()._store.existsRC(300000,3)===false);
    rec('setGridRows(100) 不缩容',setGridRows(100)===300000);
    var m0=memEstimate();CS()._store.writeV(200000,1,'big');
    rec('内存估算为正',m0>0);
    rec('写入后内存估算不减少',memEstimate()>=m0);
    var snap=snapshot();restore(snap);
    rec('快照往返后最后一行仍在',!!(getCell(299999,3)&&getCell(299999,3).v==='last'));
    rec('快照往返后行上限保持 300000',MAXR===300000);
    MAXR=500;sheets=[mkSheet('Cold')];curSheet=0;restore(snap);
    rec('模拟冷启动恢复后最后一行仍在',!!(getCell(299999,3)&&getCell(299999,3).v==='last'));
    rec('冷启动恢复前按最高单元格行扩容',MAXR>=300000,'实际 '+MAXR);
    var goodGrow=SheetStore.prototype.growRows;
    SheetStore.prototype.growRows=function(newMaxr){
      if(!(newMaxr>this.maxr))return false;
      var nblk=Math.ceil(newMaxr/STORE_BLK);
      for(var c=0;c<this.maxc;c++){var col=this.cols[c];while(col.length<nblk)col.push(null);}
      this.maxr=newMaxr;this.nblk=nblk;return true;
    };
    MAXR=550;sheets=[mkSheet('T')];curSheet=0;
    CS()._store.writeV(549,0,'pre');setGridRows(300000);CS()._store.writeV(550,0,'after');
    var badRead=CS()._store.readV(550,0);
    SheetStore.prototype.growRows=goodGrow;
    rec('故障注入：坏扩容确实丢掉旧尾块后的第 550 行',badRead!=='after','坏版本读到 '+JSON.stringify(badRead));
    memDiagDlg();
    var dlgTxt=(document.querySelector('.mask .dlg')||{textContent:''}).textContent;
    rec('内存诊断对话框可打开',dlgTxt.indexOf('内存诊断')>=0);
    rec('内存诊断显示当前容量与格数硬顶',dlgTxt.indexOf('当前容量')>=0&&dlgTxt.indexOf('格数硬顶')>=0);
    var reclaimed=memReclaim(),maskEl=document.querySelector('.mask');if(maskEl)maskEl.remove();
    rec('主动回收可执行且旧数据仍可读',reclaimed>=0&&getCell(549,0).v==='pre');
    MAXR=500;sheets=[mkSheet('H')];curSheet=0;
    var hard=setGridRows(99999999);
    rec('超出硬顶被夹到 GRID_ROW_HARD',hard===500&&MAXR===GRID_ROW_HARD,'MAXR='+MAXR+' HARD='+GRID_ROW_HARD);
    return JSON.stringify(out);
  })()`);
  for (const r of JSON.parse(raw)) ok(r.good, r.name, r.detail);
  console.log('\n=== 容量扩容断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
