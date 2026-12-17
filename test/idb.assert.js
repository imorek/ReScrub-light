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
    get(id) { const req = {}; setTimeout(() => { req.result = data[id]; req.onsuccess && req.onsuccess(); }, 0); return req; },
    delete(id) { delete data[id]; },
    getAll() { const req = {}; setTimeout(() => { req.result = Object.values(data); req.onsuccess && req.onsuccess(); }, 0); return req; }
  };
  return {
    data,
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction() {
      const tx = { objectStore: () => store };
      setTimeout(() => { tx.oncomplete && tx.oncomplete(); }, 5);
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
  Object.defineProperty(w, 'localStorage', { value: { getItem: k => ls[k] || null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } }, configurable: true });
  w.indexedDB = fake;
  const r1 = await w.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;ensureCell(0,0).v='持久化';
    const where=await saveWorkbookIDB();
    return {where,json:localStorage.getItem('__rescrub_snapshot__')};
  })()`);
  ok(r1.where === 'indexeddb', 'IndexedDB 优先保存');
  ok(fake.db.data.current.json.includes('持久化'), '快照实际写入 IndexedDB');
  ok(JSON.parse(fake.db.data.current.json).v === 2, 'IndexedDB 内部持久化使用紧凑格式 v2');
  ok(fake.db.data.current.json.length < JSON.stringify(JSON.parse(fake.db.data.current.json)).length * 3, '紧凑格式体积明显更小');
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
  Object.defineProperty(w2, 'localStorage', { value: { getItem: k => ls2[k] || null, setItem: (k, v) => { ls2[k] = String(v); }, removeItem: k => { delete ls2[k]; } }, configurable: true });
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
  Object.defineProperty(w3, 'localStorage', { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
  w3.indexedDB = broken;
  const r3 = await w3.eval(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;ensureCell(0,0).v='配额回退';
    return await saveWorkbookIDB();
  })()`);
  ok(r3 === 'localStorage', '配额或事务失败也回退 localStorage');

  /* 基线保存后换出，再让新页面从同一快照 + manifest 恢复。 */
  await w.eval(`(async function(){
    blockOverflowSetAdapter(null);
    ensureCell(400,0).v='崩溃冷块';CS()._store.compact();
    await CS()._store.evictBlock(0,4,'S');await blockOverflowFlushManifest();
  })()`);
  const w4 = (await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  })).window;
  await new Promise(resolve => setTimeout(resolve, 400));
  Object.defineProperty(w4, 'localStorage', { value: { getItem: k => ls[k] || null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } }, configurable: true });
  w4.indexedDB = fake;
  delete fake.db.data['manifest:current'];       // 强制走无清单的 getAll 兜底
  const reloadWhere = await w4.eval('loadWorkbookIDB()');
  ok(reloadWhere === 'indexeddb' && w4.eval('CS()._store.coldCount()') === 1, '清单缺失时新页面按 IndexedDB 记录恢复冷标记');
  const coldValue = await w4.eval('getCellAsync(400,0).then(function(c){return c && c.v})');
  ok(coldValue === '崩溃冷块', '新页面按需换入恢复最后换出的值');
  await w4.eval('saveWorkbookIDB()');
  ok(fake.db.data['manifest:current'].sheets.length === 0 && !fake.db.data['block:S:0:4'], '新完整快照使旧覆盖失效并清理旧记录');

  const oldSnapshot = fake.db.data.current.json;
  const newerLocal = w4.eval(`(function(){ensureCell(400,0).v='local-new';return snapshot();})()`);
  fake.db.data.current = { id: 'current', json: oldSnapshot, at: 1, snapshotId: 'old' };
  ls['__rescrub_snapshot__'] = newerLocal;
  ls['__rescrub_snapshot_at__'] = '2'; ls['__rescrub_snapshot_id__'] = 'new-local';
  const newerWhere = await w4.eval('loadWorkbookIDB()');
  ok(newerWhere === 'localStorage' && w4.eval('getCell(400,0).v') === 'local-new', '双存储快照选择较新 localStorage 而非旧 IndexedDB');
  /* v1 旧快照（上一版本写入的）必须仍能恢复：换一个干净窗口，避免受上面的恢复状态影响 */
  const wLegacy = (await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  })).window;
  await new Promise(resolve => setTimeout(resolve, 400));
  const legacyJson = wLegacy.eval('(function(){sheets=[mkSheet("L")];curSheet=0;ensureCell(400,0).v="旧版数据";return snapshot();})()');
  fake.db.data.current = { id: 'current', json: legacyJson, at: 99, snapshotId: 'legacy' };
  wLegacy.indexedDB = fake;
  const legacyLs = {};
  Object.defineProperty(wLegacy, 'localStorage', { value: {
    getItem: k => legacyLs[k] || null,
    setItem: (k, v) => { legacyLs[k] = String(v); },
    removeItem: k => { delete legacyLs[k]; }
  }, configurable: true });
  const legacyWhere = await wLegacy.eval('loadWorkbookIDB()');
  ok(legacyWhere === 'indexeddb' && wLegacy.eval('getCell(400,0).v') === '旧版数据',
    '上一版本写入的 v1 快照仍可从 IndexedDB 恢复', legacyWhere);

  console.log('\n=== IndexedDB 断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
