#!/usr/bin/env node
'use strict';
/*
 * 运行方式：node test/block-idb-tx.assert.js
 *
 * 本文件用 vm.createContext 加载 model.js / block-overflow.js，并以 makeFakeIDB()
 * 提供一个尽量贴近 IndexedDB 异步事务模型的测试替身，用于验证默认适配器的
 * putMany 确实只开一个 readwrite 事务。
 *
 * fake 与真实 IndexedDB 的差异与局限：
 * - 它不是浏览器实现，不覆盖 IndexedDB 的并发调度、事务隔离、序列化、回滚、
 *   配额、版本变更阻塞、请求错误码等全部语义。
 * - 本 fake 延迟提交事务写入；成功时提交，模拟失败时丢弃本次事务的暂存写入。
 * - open/upgradeneeded/onsuccess 及事务事件只模拟默认适配器实际依赖的顺序。
 * 因此本文件证明的是“默认适配器代码路径在受控替身下的事务次数”，真实浏览器的
 * 行为仍需另行复测。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'js', 'block-overflow.js'), 'utf8');
function sourceConst(name) {
  const match = source.match(new RegExp("const\\s+" + name + "\\s*=\\s*'([^']+)'"));
  assert.ok(match, '无法从 block-overflow.js 读取常量 ' + name);
  return match[1];
}
const STORE_NAME = sourceConst('BLOCK_OVERFLOW_STORE');
const LS_PREFIX = sourceConst('BLOCK_OVERFLOW_LS');

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, condition, detail) {
  try {
    assert.ok(condition, name + (detail ? '：' + detail : ''));
    pass++;
    console.log('  ✓ ' + name + (detail ? '（' + detail + '）' : ''));
  } catch (e) {
    fail++;
    failures.push(name + (detail ? '：' + detail : ''));
    console.error('  ✗ ' + name + (detail ? '：' + detail : '') + ' — ' + e.message);
  }
}

function makeLocalStorage() {
  const data = Object.create(null);
  return {
    data: data,
    getItem: function (key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
    setItem: function (key, value) { data[key] = String(value); },
    removeItem: function (key) { delete data[key]; }
  };
}

/* 忠实模拟默认适配器所依赖的 IndexedDB 子集。统计保存在 fake.stats，db 上也有便捷 getter。 */
function makeFakeIDB() {
  const records = new Map();
  const stats = { transactionCount: 0, putCount: 0, modes: [], transactions: [] };
  let failNextTransaction = false;
  let failNextOpen = false;
  let db = null;

  function makeRequest() {
    return { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
  }

  function createDB() {
    const names = new Set();
    const api = {
      objectStoreNames: {
        contains: function (name) { return names.has(name); }
      },
      createObjectStore: function (name) {
        names.add(name);
        return { name: name };
      },
      transaction: function (storeNames, mode) {
        const wanted = Array.isArray(storeNames) ? storeNames : [storeNames];
        const txMode = mode || 'readonly';
        const tx = {
          error: null, mode: txMode, storeNames: wanted.slice(), puts: [],
          staged: [], completed: false, failed: false, completionScheduled: false,
          objectStore: function (name) {
            if (!names.has(name)) throw new Error('NotFoundError: ' + name);
            return makeStore(tx, name);
          }
        };
        stats.transactionCount++;
        stats.modes.push(txMode);
        stats.transactions.push(tx);
        if (failNextTransaction) {
          failNextTransaction = false;
          tx.failed = true;
          tx.error = new Error('injected transaction failure');
          setTimeout(function () { if (tx.onerror) tx.onerror({ target: tx }); }, 0);
        }
        return tx;
      }
    };
    Object.defineProperty(api, 'transactionCount', { get: function () { return stats.transactionCount; } });
    Object.defineProperty(api, 'putCount', { get: function () { return stats.putCount; } });
    Object.defineProperty(api, 'modes', { get: function () { return stats.modes.slice(); } });
    return api;
  }

  function makeStore(tx, name) {
    function currentValue(id) {
      const value = records.get(id);
      for (let i = 0; i < tx.staged.length; i++) {
        const op = tx.staged[i];
        if (op.type === 'put' && op.record.id === id) value = op.record;
        if (op.type === 'delete' && op.id === id) value = undefined;
      }
      return value;
    }
    function scheduleCompletion() {
      if (tx.completionScheduled || tx.failed) return;
      tx.completionScheduled = true;
      setTimeout(function () {
        if (tx.failed || tx.completed) return;
        for (let i = 0; i < tx.staged.length; i++) {
          const op = tx.staged[i];
          if (op.type === 'put') records.set(op.record.id, op.record);
          else records.delete(op.id);
        }
        tx.completed = true;
        if (tx.oncomplete) tx.oncomplete({ target: tx });
      }, 0);
    }
    return {
      put: function (record) {
        stats.putCount++;
        tx.puts.push(record.id);
        tx.staged.push({ type: 'put', record: record });
        scheduleCompletion();
      },
      get: function (id) {
        const req = makeRequest();
        setTimeout(function () {
          req.result = currentValue(id);
          if (req.onsuccess) req.onsuccess({ target: req });
          scheduleCompletion();
        }, 0);
        return req;
      },
      getAll: function () {
        const req = makeRequest();
        setTimeout(function () {
          const all = Array.from(records.values());
          for (let i = 0; i < tx.staged.length; i++) {
            const op = tx.staged[i];
            if (op.type === 'put') {
              const at = all.findIndex(function (r) { return r.id === op.record.id; });
              if (at >= 0) all[at] = op.record; else all.push(op.record);
            } else {
              const at = all.findIndex(function (r) { return r.id === op.id; });
              if (at >= 0) all.splice(at, 1);
            }
          }
          req.result = all;
          if (req.onsuccess) req.onsuccess({ target: req });
          scheduleCompletion();
        }, 0);
        return req;
      },
      delete: function (id) {
        tx.staged.push({ type: 'delete', id: id });
        scheduleCompletion();
      }
    };
  }

  const indexedDB = {
    open: function (name, version) {
      const req = makeRequest();
      setTimeout(function () {
        if (failNextOpen) {
          failNextOpen = false;
          req.error = new Error('injected open failure');
          if (req.onerror) req.onerror({ target: req });
          return;
        }
        if (!db) db = createDB();
        req.result = db;
        if (req.onupgradeneeded) req.onupgradeneeded({ target: { result: db } });
        setTimeout(function () {
          if (req.onsuccess) req.onsuccess({ target: { result: db } });
        }, 0);
      }, 0);
      return req;
    }
  };
  return {
    indexedDB: indexedDB,
    stats: stats,
    records: records,
    failNextTransaction: function () { failNextTransaction = true; },
    failNextOpen: function () { failNextOpen = true; }
  };
}

function makeContext(fake, withLocalStorage) {
  const sandbox = {
    console: console, Math: Math, Number: Number, String: String, Boolean: Boolean,
    Date: Date, JSON: JSON, Object: Object, Array: Array, Map: Map, Set: Set,
    RegExp: RegExp, Error: Error, TypeError: TypeError, isNaN: isNaN,
    parseInt: parseInt, parseFloat: parseFloat, setTimeout: setTimeout,
    clearTimeout: clearTimeout, indexedDB: fake.indexedDB
  };
  if (withLocalStorage) sandbox.localStorage = withLocalStorage;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'model.js'), 'utf8'), ctx, { filename: 'model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'block-overflow.js'), 'utf8'), ctx, { filename: 'block-overflow.js' });
  vm.runInContext("sheets=[mkSheet('S')];curSheet=0;dirtyKeys=null;", ctx);
  return ctx;
}

function records(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ id: 'block:case:' + i, version: 2, n: 1, at: i + 1, rev: 1 });
  return out;
}

(async function () {
  /* 1. putMany：200 条记录只开一个 readwrite 事务。 */
  {
    const fake = makeFakeIDB();
    const ctx = makeContext(fake, makeLocalStorage());
    const adapter = ctx.blockOverflowDefaultAdapter();
    const where = await adapter.putMany(records(200));
    const tx = fake.stats.transactions[0];
    ok('putMany(200) 只开 1 个事务', fake.stats.transactionCount === 1,
      'transactionCount=' + fake.stats.transactionCount + '，modes=' + JSON.stringify(fake.stats.modes));
    ok('putMany(200) 的 200 次 put 均在同一事务', fake.stats.putCount === 200 && tx && tx.puts.length === 200,
      'putCount=' + fake.stats.putCount + '，事务内 put=' + (tx ? tx.puts.length : '无'));
    ok('putMany(200) 返回 indexeddb', where === 'indexeddb', '实际=' + JSON.stringify(where));
  }

  /* 2. 单条 put 对照组。 */
  {
    const fake = makeFakeIDB();
    const ctx = makeContext(fake, makeLocalStorage());
    const where = await ctx.blockOverflowDefaultAdapter().put(records(1)[0]);
    ok('单条 put 只开 1 个事务', fake.stats.transactionCount === 1 && fake.stats.putCount === 1,
      'transactionCount=' + fake.stats.transactionCount + '，putCount=' + fake.stats.putCount);
    ok('单条 put 返回 indexeddb', where === 'indexeddb', '实际=' + JSON.stringify(where));
  }

  /* 3. 空批不打开数据库、不打开事务。 */
  {
    const fake = makeFakeIDB();
    const ctx = makeContext(fake, makeLocalStorage());
    const where = await ctx.blockOverflowDefaultAdapter().putMany([]);
    ok('putMany(空数组) 不开事务', fake.stats.transactionCount === 0,
      'transactionCount=' + fake.stats.transactionCount);
    ok('putMany(空数组) 直接返回 indexeddb', where === 'indexeddb', '实际=' + JSON.stringify(where));
  }

  /* 4. 事务失败后全部写 localStorage。 */
  {
    const fake = makeFakeIDB();
    const ls = makeLocalStorage();
    const ctx = makeContext(fake, ls);
    fake.failNextTransaction();
    const input = records(12);
    let where = null, thrown = null;
    try { where = await ctx.blockOverflowDefaultAdapter().putMany(input); } catch (e) { thrown = e; }
    const stored = input.filter(function (r) { return ls.getItem(LS_PREFIX + r.id) !== null; });
    ok('事务失败时 putMany 不抛出', thrown === null, thrown ? thrown.message : '无异常');
    ok('事务失败时全部 N 条回退到 localStorage', stored.length === input.length,
      'localStorage 条数=' + stored.length + '/' + input.length + '，前缀=' + LS_PREFIX);
    ok('事务失败时返回 localStorage', where === 'localStorage', '实际=' + JSON.stringify(where));
  }

  /* 5. open 失败后全部写 localStorage。 */
  {
    const fake = makeFakeIDB();
    const ls = makeLocalStorage();
    const ctx = makeContext(fake, ls);
    fake.failNextOpen();
    const input = records(9);
    let where = null, thrown = null;
    try { where = await ctx.blockOverflowDefaultAdapter().putMany(input); } catch (e) { thrown = e; }
    const stored = input.filter(function (r) { return ls.getItem(LS_PREFIX + r.id) !== null; });
    ok('open 失败时 putMany 不抛出', thrown === null, thrown ? thrown.message : '无异常');
    ok('open 失败时全部 N 条回退到 localStorage', stored.length === input.length,
      'localStorage 条数=' + stored.length + '/' + input.length + '，前缀=' + LS_PREFIX);
    ok('open 失败时返回 localStorage', where === 'localStorage', '实际=' + JSON.stringify(where));
  }

  /* 6. IndexedDB 失败且没有 localStorage 时明确报错。 */
  {
    const fake = makeFakeIDB();
    const ctx = makeContext(fake, null);
    fake.failNextTransaction();
    let message = null;
    try { await ctx.blockOverflowDefaultAdapter().putMany(records(2)); } catch (e) { message = e && e.message; }
    ok('无 localStorage 且 IndexedDB 失败时抛出明确错误',
      !!message && message.indexOf('当前环境不支持 Block 持久化') >= 0,
      '实际消息=' + JSON.stringify(message));
  }

  /* 7. 默认适配器实际换出路径。
   * 计数口径：块记录 id 以 "block:" 开头；清单 id 为 "manifest:current"。
   * 整簿块记录应在一个事务中，清单按现有实现另开一个事务。 */
  {
    const fake = makeFakeIDB();
    const ctx = makeContext(fake, makeLocalStorage());
    const adapter = ctx.blockOverflowDefaultAdapter();
    ctx.blockOverflowSetAdapter(adapter);
    ok('blockOverflowSetAdapter 后确认为默认 auto 适配器',
      ctx.blockOverflowGetAdapter() === adapter && adapter.kind === 'auto',
      'kind=' + adapter.kind + '，同一对象=' + (ctx.blockOverflowGetAdapter() === adapter));
    vm.runInContext("CS()._store.writeV(450, 20, 'x');", ctx);
    const stat = await ctx.blockOverflowEvictWorkbook();
    const blockTxs = fake.stats.transactions.filter(function (tx) {
      return tx.puts.some(function (id) { return id.indexOf('block:') === 0; });
    });
    const manifestTxs = fake.stats.transactions.filter(function (tx) {
      return tx.puts.some(function (id) { return id === 'manifest:current'; });
    });
    ok('默认适配器实际整簿换出产生冷块', stat.evicted > 0,
      'evicted=' + stat.evicted + '，cold=' + stat.cold + '，totalTransactions=' + fake.stats.transactionCount);
    ok('默认适配器整簿换出的块记录只开 1 个事务', blockTxs.length === 1,
      '块记录事务=' + blockTxs.length + '，总事务=' + fake.stats.transactionCount + '，modes=' + JSON.stringify(fake.stats.modes));
    ok('默认适配器整簿换出的清单另开 1 个事务', manifestTxs.length === 1,
      '清单事务=' + manifestTxs.length + '，总事务=' + fake.stats.transactionCount);
  }

  console.log('\n=== 默认 IndexedDB 适配器事务断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) {
    failures.forEach(function (name) { console.error('FAIL: ' + name); });
    process.exit(1);
  }
})().catch(function (e) {
  fail++;
  console.error('\n=== 默认 IndexedDB 适配器事务断言汇总 ===');
  console.error('PASS ' + pass + ' / FAIL ' + fail);
  console.error('FAIL: 未预期异常 — ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
