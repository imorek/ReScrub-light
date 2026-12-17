#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout });
for (const f of ['model.js', 'block-overflow.js', 'formula.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
ctx.window = { RSLog: { error: function () {} } };
let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
function reset(names) {
  vm.runInContext('sheets=[' + (names || ['S']).map(n => 'mkSheet(' + JSON.stringify(n) + ')').join(',') + '];curSheet=0;dirtyKeys=null;', ctx);
}
function fill(store) {
  for (const r of [0, 99, 100, 199, 200, 250, 399, 400, 499]) {
    store.writeV(r, 0, '值' + r);
    store.writeV(r, 1, r);
  }
  const o = ctx.ensureCell(100, 0);
  o.f = '=B101*2'; o.cmt = '批注'; o.err = null; o.link = 'https://example.test';
  o.s = ctx.internStyle({ bg: '#ff0', b: 1 });
  store.compact();
}
function getSheets() { return vm.runInContext('sheets', ctx); }
function jsonStores() { return getSheets().map(s => s._store.jsonCells()); }
function fakeIDB() {
  const records = new Map();
  const store = {
    put(record) { records.set(record.id, record); },
    get(id) { const req = {}; setTimeout(() => { req.result = records.get(id); req.onsuccess && req.onsuccess(); }, 0); return req; },
    delete(id) { records.delete(id); }
  };
  const db = {
    objectStoreNames: { contains: () => true }, createObjectStore() {},
    transaction() { const tx = { objectStore: () => store }; setTimeout(() => tx.oncomplete && tx.oncomplete(), 5); return tx; }
  };
  return { records, open() { const req = {}; setTimeout(() => req.onsuccess && req.onsuccess({ target: { result: db } }), 0); return req; } };
}
(async () => {
  reset(); const store = ctx.CS()._store; fill(store);
  const baseline = store.jsonCells();
  const memory = ctx.blockOverflowMemoryAdapter();
  let gets = 0; const originalGet = memory.get;
  memory.get = async id => { gets++; return originalGet(id); };
  ctx.blockOverflowSetAdapter(memory);

  ok(await store.evictBlock(0, 1, 'S') === true, '非空 Block 可写出生成冷块');
  ok(store.coldCount() === 1 && memory.data.size === 1, '冷块只保留元数据，记录进入外部适配器');
  ok(store.existsRC(100, 0) === true, '冷块仍保留单元格存在性');
  assert.throws(() => store.readV(100, 0), e => e.coldBlock === true); pass++;
  console.log('  ✓ 未加载冷块读取明确报错而不是返回空白');
  ok(store.readV(0, 0) === '值0', '热块读取不受冷块影响');
  await Promise.all([store.loadBlock(0, 1), store.loadBlock(0, 1)]);
  ok(gets === 1, '同一块并发换入只发起一次 IO');
  ok(store.coldCount() === 0 && store.readV(100, 0) === '值100', '换入后恢复值并清除冷状态');
  ok(store.readF(100, 0) === '=B101*2' && store.readCmt(100, 0) === '批注' && store.readS(100, 0).bg === '#ff0', '公式、批注和样式随 Block 完整恢复');
  ok(store.jsonCells() === baseline, '换出再换入后 cells JSON 逐字节一致');
  await store.evictBlock(0, 1, 'S');
  const asyncCell = await ctx.getCellAsync(100, 0), asyncReadOk = asyncCell.v === '值100';
  const asyncEnsure = await ctx.ensureCellAsync(100, 0); asyncEnsure.v = '异步修改';
  ok(asyncReadOk && ctx.getCell(100, 0).v === '异步修改', '单格异步读取/写入先按需换入目标块');
  store.compact();
  await store.evictBlock(0, 1, 'S'); await store.evictBlock(1, 1, 'S');
  await store.loadRange(100, 199, 0, 0);
  ok(!store.coldAt(0, 1) && store.coldAt(1, 1), '范围换入只加载命中的列块');
  await store.loadAll();

  const live = ctx.ensureCell(250, 0); live.v = 'live-change';
  await assert.rejects(() => store.evictBlock(0, 2, 'S'), /compact/); pass++;
  console.log('  ✓ 含 live 活对象的 Block 不允许直接换出');
  store.compact();
  ok(await store.evictBlock(0, 2, 'S') === true, 'compact 后允许换出 live 所在 Block');
  await store.loadBlock(0, 2);
  ok(store.readV(250, 0) === 'live-change', 'compact/live 修改在换出换入后保留');

  const failing = { put: async () => { throw new Error('quota'); }, get: async () => null, remove: async () => {} };
  ctx.blockOverflowSetAdapter(failing);
  await assert.rejects(() => store.evictBlock(0, 3, 'S'), /quota/); pass++;
  console.log('  ✓ 外部写入失败会 reject');
  ok(!store.coldAt(0, 3) && store.readV(399, 0) === '值399', '写入失败不丢失内存块');

  ctx.blockOverflowSetAdapter(memory);
  await store.evictBlock(0, 3, 'S');
  const damagedId = store.cold.get('0_3').id;
  memory.data.set(damagedId, { version: 1, c: 0, b: 3, n: 100, cells: [[999, { v: 'bad' }]] });
  await assert.rejects(() => store.loadBlock(0, 3), /记录无效/); pass++;
  console.log('  ✓ 损坏 Block 记录会被拒绝');
  ok(store.coldAt(0, 3) && store.cols[0][3] === null, '损坏记录不会造成半安装或冷状态丢失');

  ctx.visRows = () => [200, 219]; ctx.visCols = () => [0, 9];
  const hot = ctx.blockOverflowHotRange(ctx.CS());
  ok(hot.r0 === 160 && hot.r1 === 259 && hot.c0 === 0 && hot.c1 === 29, '热区按视口行列向外保留 ±2 屏');
  delete ctx.visRows; delete ctx.visCols;

  ctx.blockOverflowSetAdapter(memory);
  reset(['S', 'T']);
  fill(getSheets()[0]._store); fill(getSheets()[1]._store);
  /* 显式整簿换出：当前表的热区按活动格 ±200 行 / ±8 列，数据列 0/1 在热区内，
     因此先移到热区外的列，确保确实有块可换出。 */
  vm.runInContext("CS()._store.writeV(450,20,'热区外');", ctx);
  const beforeWorkbook = jsonStores();
  const stat = await ctx.blockOverflowEvictWorkbook();
  ok(stat.evicted > 0 && stat.cold > 0, '整簿显式换出产生真实冷块');
  assert.throws(() => getSheets()[0]._store.jsonCells(), e => e.coldBlock === true); pass++;
  console.log('  ✓ 含冷块时禁止生成不完整快照');
  await ctx.blockOverflowLoadAll();
  ok(JSON.stringify(jsonStores()) === JSON.stringify(beforeWorkbook), '全量换入后整簿 cells 内容完全恢复');

  reset(); const pruneStore = ctx.CS()._store; fill(pruneStore);
  const pruneBaseline = pruneStore.jsonCells();
  await ctx.blockOverflowEvictSheet(ctx.CS(), null);
  ok(pruneStore.coldCount() > 0 && pruneStore.strTab.length === 0, '全部文本块换出后释放表级字符串表');
  await pruneStore.loadAll();
  ok(pruneStore.jsonCells() === pruneBaseline, '字符串表重建后仍能完整恢复文本与公式');

  vm.runInContext('MAXR=550', ctx); reset(); const growStore = ctx.CS()._store;
  growStore.writeV(549, 0, '旧尾块'); growStore.compact();
  await growStore.evictBlock(0, 5, 'S');
  ok(growStore.cold.get('0_5').n === 50, '非整块容量的冷尾块记录为 50 槽');
  ctx.setGridRows(600);
  ok(growStore.cold.get('0_5').n === 100, '扩容同步更新冷块覆盖范围');
  const grownCell = await ctx.ensureCellAsync(550, 0); grownCell.v = '扩容后写入';
  ok(growStore.cols[0][5].n === 100 && growStore.readV(549, 0) === '旧尾块' && growStore.readV(550, 0) === '扩容后写入', '旧冷尾块换入后补足槽位且不丢新旧数据');
  const liveBeforeGrow = ctx.getCell(550, 0); ctx.setGridRows(700);
  ok(ctx.getCell(550, 0) === liveBeforeGrow && liveBeforeGrow.v === '扩容后写入', '扩容不改变 live 对象 idx 与身份');
  vm.runInContext('MAXR=500', ctx);

  reset(); const formulaStore = ctx.CS()._store;
  formulaStore.writeV(400, 0, 7); formulaStore.writeF(0, 0, '=A401'); formulaStore.compact();
  ctx.blockOverflowSetAdapter(memory);
  await formulaStore.evictBlock(0, 4, 'S');
  const recalcPromise = ctx.recalcAll();
  ok(recalcPromise && typeof recalcPromise.then === 'function', '冷块全量重算返回可等待的预加载 Promise');
  await recalcPromise;
  ok(ctx.getCell(0, 0).v === 7 && formulaStore.coldCount() === 0, '重算前自动换入依赖冷块并得到正确结果');

  reset(); const idbStore = ctx.CS()._store; fill(idbStore);
  const fake = fakeIDB(); ctx.indexedDB = fake;
  ctx.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  ctx.blockOverflowSetAdapter(null);
  await idbStore.evictBlock(0, 1, 'S');
  ok(fake.records.size === 1 && idbStore.cold.get('0_1').where === 'indexeddb', '默认适配器优先写 IndexedDB Block');
  await idbStore.loadBlock(0, 1);
  ok(fake.records.has('block:S:0:1') && idbStore.readV(100, 0) === '值100', 'IndexedDB Block 非破坏性换入后保留恢复副本');

  reset(); const lsStore = ctx.CS()._store; fill(lsStore);
  const ls = new Map(); ctx.indexedDB = undefined;
  ctx.localStorage = { getItem: k => ls.get(k) || null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
  ctx.blockOverflowSetAdapter(null);
  await lsStore.evictBlock(0, 1, 'S');
  ok(lsStore.cold.get('0_1').where === 'localStorage' && ls.size === 1, 'IndexedDB 不可用时按 Block 回退 localStorage');
  await lsStore.loadBlock(0, 1);
  ok(lsStore.readV(100, 0) === '值100' && ls.has('__rescrub_block__block:S:0:1'), 'localStorage 回退记录可换入且保留恢复副本');

  console.log('\n=== S4.3.3 Block 溢出断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL 0');
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
