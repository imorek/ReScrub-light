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
function fakeDB() {
  const data = {};
  const store = {
    put(record) { data[record.id] = record; },
    get(id) { const req = {}; setTimeout(() => { req.result = data[id]; req.onsuccess && req.onsuccess(); }, 0); return req; }
  };
  return {
    data,
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction() {
      const tx = { objectStore: () => store };
      setTimeout(() => { tx.oncomplete && tx.oncomplete(); }, 0);
      return tx;
    }
  };
}
function openFake() {
  const db = fakeDB();
  return {
    db,
    open() {
      const req = {};
      setTimeout(() => { req.onsuccess && req.onsuccess({ target: { result: db } }); }, 0);
      return req;
    }
  };
}
(async () => {
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window;
  await new Promise(resolve => {
    if (w.document.readyState === 'complete') setTimeout(resolve, 400);
    else w.addEventListener('load', () => setTimeout(resolve, 400));
  });
  const fake = openFake();
  const ls = {};
  Object.defineProperty(w, 'localStorage', { value: { getItem: k => ls[k] || null, setItem: (k, v) => { ls[k] = String(v); } }, configurable: true });
  w.indexedDB = fake;
  const r1 = await w.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;ensureCell(0,0).v='持久化';
    const where=await saveWorkbookIDB();
    return {where,json:localStorage.getItem('__rescrub_snapshot__')};
  })()`);
  ok(r1.where === 'indexeddb', 'IndexedDB 优先保存');
  ok(fake.db.data.current.json.includes('持久化'), '快照实际写入 IndexedDB');
  await w.eval(`(async function(){ensureCell(0,0).v='已修改';return await loadWorkbookIDB();})()`);
  ok(w.eval('getCell(0,0).v') === '持久化', '从 IndexedDB 恢复快照');
  const coldSave = await w.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;ensureCell(400,0).v='冷块保存';
    const mem=blockOverflowMemoryAdapter();blockOverflowSetAdapter(mem);
    CS()._store.compact();await CS()._store.evictBlock(0,4,'S');
    const before=CS()._store.coldCount();
    const where=await saveWorkbookIDB();
    return {where,before,after:CS()._store.coldCount()};
  })()`);
  ok(coldSave.before === 1 && coldSave.after === 0 && coldSave.where === 'indexeddb', '保存整簿前自动换入冷块');
  ok(fake.db.data.current.json.includes('冷块保存'), '冷块数据实际进入完整持久化快照');

  const w2 = (await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  })).window;
  const ls2 = {};
  Object.defineProperty(w2, 'localStorage', { value: { getItem: k => ls2[k] || null, setItem: (k, v) => { ls2[k] = String(v); } }, configurable: true });
  await new Promise(resolve => setTimeout(resolve, 400));
  const r2 = await w2.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;ensureCell(0,0).v='回退';
    const where=await saveWorkbookIDB();
    return {where,json:localStorage.getItem('__rescrub_snapshot__')};
  })()`);
  ok(r2.where === 'localStorage', '无 IndexedDB 时回退 localStorage');
  ok(r2.json.includes('回退'), '回退快照实际写入 localStorage');
  await w2.eval('loadWorkbookIDB()');
  ok(w2.eval('getCell(0,0).v') === '回退', '从 localStorage 恢复');

  const w3 = (await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  })).window;
  await new Promise(resolve => setTimeout(resolve, 400));
  const broken = openFake();
  broken.db.transaction = function () { throw new Error('QuotaExceededError'); };
  Object.defineProperty(w3, 'localStorage', { value: { getItem: () => null, setItem: () => {} }, configurable: true });
  w3.indexedDB = broken;
  const r3 = await w3.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;ensureCell(0,0).v='配额回退';
    return await saveWorkbookIDB();
  })()`);
  ok(r3 === 'localStorage', '配额或事务失败也回退 localStorage');
  console.log('\n=== IndexedDB 断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
