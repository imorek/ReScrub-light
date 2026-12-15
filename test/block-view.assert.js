#!/usr/bin/env node
'use strict';
const assert = require('assert');
const path = require('path');
function resolveJsdom() {
  for (const c of ['jsdom', path.join(__dirname, 'node_modules', 'jsdom'), path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')]) {
    try { return require(c); } catch (e) {}
  }
  throw new Error('需要 jsdom');
}
const { JSDOM, VirtualConsole } = resolveJsdom();
const ROOT = path.resolve(__dirname, '..');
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
  const before = await w.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;layout();
    ensureCell(0,0).v='热区';ensureCell(400,0).v='冷视口';
    const mem=blockOverflowMemoryAdapter();blockOverflowSetAdapter(mem);
    CS()._store.compact();await CS()._store.evictBlock(0,4,'S');
    CS().active={r:400,c:0};CS().sel={r1:400,c1:0,r2:400,c2:0};
    const g=document.getElementById('gscroll');
    Object.defineProperty(g,'clientHeight',{value:220,configurable:true});
    Object.defineProperty(g,'clientWidth',{value:720,configurable:true});
    g.scrollTop=400*22;
    renderGrid();
    syncFxBar();                       /* 预加载期间重复同步公式栏也不得抛 coldBlock */
    return {cold:CS()._store.coldCount()};
  })()`);
  assert.strictEqual(before.cold, 1);
  console.log('  ✓ 滚动目标为冷块时先保留旧帧并启动预加载');
  await new Promise(resolve => setTimeout(resolve, 200));
  const after = w.eval(`({cold:CS()._store.coldCount(),v:getCell(400,0).v,fx:document.getElementById('fxInput').value,html:document.getElementById('gridLayer').textContent})`);
  assert.strictEqual(after.cold, 0);
  assert.strictEqual(after.v, '冷视口');
  assert.ok(after.html.includes('冷视口'));
  console.log('  ✓ 冷块换入后重绘目标单元格，值与画面一致');
  assert.strictEqual(after.fx, '冷视口');
  console.log('  ✓ 公式栏等待同一冷块加载后同步');
  console.log('\n=== Block 视口预加载断言汇总 ===');
  console.log('PASS 3 / FAIL 0');
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
