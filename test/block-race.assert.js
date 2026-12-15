#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
function makeContext() {
  const c = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout });
  for (const f of ['model.js', 'block-overflow.js', 'formula.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), c, { filename: f });
  c.window = { RSLog: { error() {} } };
  return c;
}
const run = (c, code) => vm.runInContext(code, c);
const cell = v => ({ v, f: '', s: null, cmt: '', err: null, link: '' });
function deferredAdapter(records) {
  const state = { release: null, records: records || new Map() };
  state.adapter = {
    put: async record => { state.records.set(record.id, record); await new Promise(resolve => { state.release = resolve; }); return 'memory'; },
    get: async id => { await new Promise(resolve => { state.release = resolve; }); return state.records.get(id); },
    remove: async id => { state.records.delete(id); }
  };
  return state;
}
function fakeIDB() {
  const records = new Map(), store = {
    put(r) { records.set(r.id, r); },
    get(id) { const req = {}; setTimeout(() => { req.result = records.get(id); req.onsuccess && req.onsuccess(); }, 0); return req; },
    delete(id) { records.delete(id); }
  };
  const db = { objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
    const tx = { objectStore: () => store }; setTimeout(() => tx.oncomplete && tx.oncomplete(), 5); return tx;
  } };
  return { records, open() { const req = {}; setTimeout(() => req.onsuccess && req.onsuccess({ target: { result: db } }), 0); return req; } };
}
(async () => {
  let pass = 0;
  function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }

  /* 1. put 未完成时写同一块：旧序列化不得换出新值。 */
  {
    const c = makeContext(); run(c, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'old');CS()._store.compact();");
    const st = c.CS()._store, io = deferredAdapter(); c.blockOverflowSetAdapter(io.adapter);
    const pending = st.evictBlock(0, 1, 'S');
    st.writeV(100, 0, 'new'); io.release();
    ok(await pending === false && !st.coldAt(0, 1) && st.readV(100, 0) === 'new' && io.records.size === 0, '换出等待期间写入使旧记录失效并保留新值');
    st.compact();
    const livePending = st.evictBlock(0, 1, 'S');
    c.getCell(100, 0); io.release();
    ok(await livePending === false && !st.coldAt(0, 1), '换出等待期间出现 live 也取消换出');
    st.compact();
    const p1 = st.evictBlock(0, 1, 'S'), p2 = st.evictBlock(0, 1, 'S'), shared = p1 === p2;
    io.release(); const both = await Promise.all([p1, p2]);
    ok(shared && both[0] === true && both[1] === true && io.records.size === 1, '同一块并发换出去重且不会误删有效记录');
    const loading = st.loadBlock(0, 1); io.release(); await loading;
  }

  /* 2. IDB 旧记录与 localStorage 新记录并存时按时间/序列选新。 */
  {
    const c = makeContext(), fake = fakeIDB(), id = 'block:S:0:1', ls = new Map();
    c.indexedDB = fake;
    c.localStorage = { getItem: k => ls.get(k) || null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
    fake.records.set(id, { id, at: 100, rev: 99, cells: [], version: 1, c: 0, b: 1, n: 100 });
    ls.set('__rescrub_block__' + id, JSON.stringify({ id, at: 200, rev: 1, cells: [], version: 1, c: 0, b: 1, n: 100 }));
    const record = await c.blockOverflowDefaultAdapter().get(id);
    ok(record && record.at === 200 && record.rev === 1, '双存储并存选择较新的 localStorage 记录而非旧 IDB');
    const memory = c.blockOverflowMemoryAdapter(), oldRec = { at: 100, rev: 1 }, newRec = { at: 200, rev: 2 };
    memory.data.set(id, newRec); await memory.remove(id, oldRec);
    ok(memory.data.get(id) === newRec, '旧版本条件清理不会删除较新的外部记录');
  }

  /* 3. await 后仍写调用时的原工作表。 */
  {
    const c = makeContext(); run(c, "sheets=[mkSheet('S'),mkSheet('T')];curSheet=0;CS()._store.writeV(100,0,'S-old');CS()._store.compact();");
    const st = c.CS()._store, memory = c.blockOverflowMemoryAdapter(); c.blockOverflowSetAdapter(memory);
    await st.evictBlock(0, 1, 'S');
    const record = memory.data.get('block:S:0:1'), io = deferredAdapter(new Map([[record.id, record]]));
    c.blockOverflowSetAdapter(io.adapter);
    const pending = c.ensureCellAsync(100, 0); run(c, 'curSheet=1'); io.release();
    const target = await pending; target.v = 'S-new';
    const sValue = run(c, "sheets[0]._store.readV(100,0)"), tHas = run(c, "sheets[1]._store.existsRC(100,0)");
    ok(sValue === 'S-new' && !tHas, '异步换入期间切表不会跨表误写');
  }

  /* 4. 复合撤销在第一个热格写入前预检所有冷目标。 */
  {
    const c = makeContext(); run(c, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(0,0,'hot-old');CS()._store.writeV(100,0,'cold-old');CS()._store.compact();");
    const st = c.CS()._store, memory = c.blockOverflowMemoryAdapter(); c.blockOverflowSetAdapter(memory);
    await st.evictBlock(0, 1, 'S');
    const ops = [
      { k: 'S\u00010_0', before: cell('hot-old'), after: cell('hot-new') },
      { k: 'S\u0001100_0', before: cell('cold-old'), after: cell('cold-new') }
    ];
    assert.throws(() => c.applyCellOps(ops, 1), e => e.coldBlock === true);
    ok(st.readV(0, 0) === 'hot-old', '撤销冷块预检失败时热格也保持原值');
  }

  /* 5. 冷块重算等待期间切表，不对新表误跑全量重算。 */
  {
    const c = makeContext(); run(c, "sheets=[mkSheet('S'),mkSheet('T')];curSheet=0;CS()._store.writeV(400,0,7);CS()._store.writeF(0,0,'=A401');CS()._store.compact();");
    const st = c.CS()._store, memory = c.blockOverflowMemoryAdapter(); c.blockOverflowSetAdapter(memory);
    await st.evictBlock(0, 4, 'S');
    const record = memory.data.get('block:S:0:4'), io = deferredAdapter(new Map([[record.id, record]]));
    c.blockOverflowSetAdapter(io.adapter);
    const original = c.recalcGraphAll, calls = [];
    c.recalcGraphAll = function () { calls.push(c.CS().name); return original(); };
    const pending = c.recalcAll(); run(c, 'curSheet=1'); io.release(); await pending;
    ok(calls.indexOf('T') < 0 && run(c, 'sheets[0]._recalcPending') === true, '重算预加载完成后切表不误算新表并登记原表待重算');
    run(c, 'curSheet=0'); c.recalcPendingIfNeeded();
    ok(run(c, 'sheets[0]._store.readV(0,0)') === 7, '返回原工作表后自动补跑待重算');
  }

  /* 6. 快照提交期间重新换出的块不属于旧覆盖清理集。 */
  {
    const c = makeContext(); c.blockOverflowSetSnapshotState('old', true);
    run(c, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'new-cold');CS()._store.compact();");
    const memory = c.blockOverflowMemoryAdapter(); c.blockOverflowSetAdapter(memory);
    const token = c.blockOverflowCaptureSnapshot();       // 相当于 JSON 已生成、提交尚未完成
    const st = c.CS()._store;
    await st.evictBlock(0, 1, 'S');
    await c.blockOverflowCompleteSnapshot('new', token);
    ok(st.coldCount() === 1 && memory.data.has('block:S:0:1'), '提交期间新增冷块不会被旧覆盖清理删除');
    await st.loadBlock(0, 1);
    ok(st.readV(100, 0) === 'new-cold', '提交竞态后仍能换入新增冷块值');
  }

  console.log('\n=== Block 竞态与原子性断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL 0');
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
