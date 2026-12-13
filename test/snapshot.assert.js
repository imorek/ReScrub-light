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
      sheets=[mkSheet('S"一'),mkSheet('第二')];curSheet=1;
      var ct=ensureCell(0,0);ct.v='引号"换行\\n反斜杠\\与😀';ct.f='=1+2';ct.s={col:'#c00',u:1};ct.cmt='批注';ct.err='#DIV/0!';ct.link='https://x.test/?a=1&b=2';
      ensureCell(1,0).v=12.5;
      var before=snapshot();
      var expected=(function(){
        var arr=[];
        for(var i=0;i<sheets.length;i++){
          var sh=sheets[i],o={};for(var k in sh)if(k!=='cells'&&k.charAt(0)!=='_')o[k]=sh[k];
          o.cells=sh._store.toPlain();arr.push(o);
        }
        return JSON.stringify({sheets:arr,cur:curSheet});
      })();
      restore(before);var after=snapshot();
      var originalToPlain=SheetStore.prototype.toPlain;
      SheetStore.prototype.toPlain=function(){throw new Error('snapshot 仍调用 toPlain');};
      var streamed=snapshot();
      SheetStore.prototype.toPlain=originalToPlain;
      return {same:before===after,exact:before===expected,streamed:streamed===before,parse:JSON.parse(before).sheets.length};
    })()`);
    ok(r.exact, '流式快照与原生 JSON 序列化逐字节一致');
    ok(r.same, 'snapshot → restore → snapshot 键序与语义完全一致');
    ok(r.streamed, '快照不调用 toPlain，不生成整簿纯对象');
    ok(r.parse === 2, '特殊字符与多工作表 JSON 可正常解析');
    console.log('\n=== 流式快照断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 500);
  if (w.document.readyState === 'complete') run(); else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
