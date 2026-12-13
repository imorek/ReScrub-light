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
JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    const r = w.eval(`(function(){
      sheets=[mkSheet('S')];curSheet=0;STYLE_POOL.clear();STYLE_OBJECTS.length=0;
      for(var i=0;i<100;i++){var ct=ensureCell(i,0);ct.s=i%2?{u:1,b:1,col:'#0563c1'}:{col:'#0563c1',b:1,u:1};ct.link='https://example.test';}
      var a=getCell(0,0),b=getCell(1,0);
      var shared=a.s===b.s && stylePoolStats().styles===1 && Object.isFrozen(a.s);
      CS().sel={r1:0,c1:0,r2:99,c2:0};
      ACTIONS.clearLink();
      var cleared=getCell(0,0).s.col===undefined && getCell(0,0).s.u===undefined && getCell(0,0).link==='';
      var other=ensureCell(2,0);other.s={col:'#0563c1',b:1,u:1};other.link='x';
      var independent=getCell(2,0).s.col==='#0563c1';
      undo();var restored=getCell(0,0).s.col==='#0563c1' && getCell(0,0).s.u===1 && getCell(0,0).link==='https://example.test';
      redo();var redone=getCell(0,0).s.col===undefined && getCell(0,0).link==='';
      var snap=snapshot();var clean=snap.indexOf('STYLE_POOL')<0 && snap.indexOf('STYLE_OBJECTS')<0 && snap.indexOf('#0563c1')>=0;
      return {shared,cleared,independent,restored,redone,clean,pool:stylePoolStats()};
    })()`);
    ok(r.shared, '相同样式只保留一个冻结池对象', JSON.stringify(r.pool));
    ok(r.cleared, 'clearLink 的复制-on-write 可正确清除链接样式');
    ok(r.independent, '清除样式不污染其他单元格');
    ok(r.restored, '撤销可恢复链接与共享前样式');
    ok(r.redone, '重做可再次清除链接与样式');
    ok(r.clean, '样式池内部状态不进入外部快照');
    console.log('\n=== 样式池断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 500);
  if (w.document.readyState === 'complete') run(); else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
