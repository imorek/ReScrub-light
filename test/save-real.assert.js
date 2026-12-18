#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/save-real.assert.js —— S6.42「保存 / 另存为 / 自动保存 / 最近文件」断言
 * ---------------------------------------------------------------------------
 * 背景：这几个入口原先是**假功能**：
 *   · 文件菜单「保存」只 toast「工作簿已保存」——实际什么都没存；
 *   · 「另存为」只 toast「已另存为新工作簿」；
 *   · 「最近使用」硬编码三条假文件名；
 *   · SYS_CFG.autoSave 只被存下来，从不生效；
 *   · 备份中心里的「备份路径 C:\Users\WPS\Backup」浏览器根本写不了。
 * 本测试用**假的 IndexedDB**验证它们现在真的落盘 / 真的列真实数据。
 * 运行：node test/save-real.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

/* ---- 假的 IndexedDB：实现 open / transaction / get / put / getAll ---- */
function makeFakeIDB(store) {
  return {
    open() {
      const req = {};
      setTimeout(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore() { },
          transaction() {
            const tx = {
              objectStore: () => ({
                get(id) {
                  const r = {};
                  setTimeout(() => { r.result = store[id] || null; r.onsuccess && r.onsuccess(); }, 0);
                  return r;
                },
                put(rec) { store[rec.id] = rec; },
                getAll() {
                  const r = {};
                  setTimeout(() => { r.result = Object.keys(store).map(k => store[k]); r.onsuccess && r.onsuccess(); }, 0);
                  return r;
                }
              })
            };
            setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
            return tx;
          }
        };
        req.onsuccess && req.onsuccess({ target: { result: req.result } });
      }, 0);
      return req;
    }
  };
}

function makeCtx(opts) {
  const toasts = [];
  const ls = {};
  const ctx = vm.createContext({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
    Promise,
    toast(m) { toasts.push(String(m)); },
    esc(s) { return String(s == null ? '' : s); },
    indexedDB: makeFakeIDB(opts.store),
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(ls, k) ? ls[k] : null; },
      setItem(k, v) { ls[k] = String(v); },
      removeItem(k) { delete ls[k]; }
    },
    navigator: opts.locks ? { locks: { request: (name, o, fn) => Promise.resolve(fn()) } } : {},
    document: {
      addEventListener() { },
      getElementById() { return { addEventListener() { }, classList: { toggle() { } }, style: {}, value: '', innerHTML: '' }; },
      querySelectorAll() { return []; }, querySelector() { return null; }
    },
    ACTIONS: {}, BE: { on: false },
    renderGrid() { }, renderSheetTabs() { }, updateUndoBtns() { }, layout() { }, invalidateGraph() { }, syncFxBar() { }
  });
  for (const f of ['model.js', 'formula.js', 'history.js', 'block-overflow.js', 'mem-watch.js', 'snapshot-v2.js', 'backend.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
  }
  ctx.__toasts = toasts;
  return ctx;
}

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

(async () => {
  /* ============ ① 命名快照（另存为）真的写进存储 ============ */
  {
    const store = {};
    const ctx = makeCtx({ store: store, locks: true });
    const where = await ctx.saveWorkbookNamed('8月报表');
    ok(where === 'indexeddb', '另存为写入了 IndexedDB', where);
    ok(!!store['named:8月报表'], '命名快照记录确实落库（键 named:8月报表）', Object.keys(store));
    ok(typeof store['named:8月报表'].json === 'string' && store['named:8月报表'].json.length > 0,
      '命名快照带有工作簿内容');
    ok(!store.current, '另存为**不会**覆盖 current（自动保存版本不受影响）', Object.keys(store));
  }

  /* ============ ② 另存为的空名被拒 ============ */
  {
    const store = {};
    const ctx = makeCtx({ store: store, locks: true });
    const where = await ctx.saveWorkbookNamed('   ');
    ok(where === 'empty-name', '空名称被拒绝（不写库）', where);
    ok(Object.keys(store).length === 0, '空名称时没有产生任何记录', Object.keys(store));
  }

  /* ============ ③ 快照列表列出真实存在的记录 ============ */
  {
    const store = {
      current: { id: 'current', json: '{}', at: 100, snapshotId: 'a' },
      'named:X': { id: 'named:X', json: '{}', at: 200, snapshotId: 'b' }
    };
    const ctx = makeCtx({ store: store, locks: true });
    const rows = await ctx.beListSnapshots();
    ok(rows.length === 2, '快照列表包含全部真实记录', rows);
    ok(rows[0].id === 'named:X', '按时间倒序（最新的在前）', rows.map(r => r.id));
    ok(rows.find(r => r.id === 'named:X').name === 'X', '命名快照的显示名去掉了前缀', rows);
    ok(rows.find(r => r.id === 'current').name === '当前工作簿', 'current 有可读显示名', rows);
  }

  /* ============ ④ 空列表时如实返回空（不编造） ============ */
  {
    const ctx = makeCtx({ store: {}, locks: true });
    const rows = await ctx.beListSnapshots();
    ok(Array.isArray(rows) && rows.length === 0, '没有保存过任何工作簿时返回空数组（不编造假数据）', rows);
  }

  /* ============ ⑤ 自动保存：开启后真的会定时保存 ============ */
  {
    const store = {};
    const ctx = makeCtx({ store: store, locks: true });
    vm.runInContext('SYS_CFG = { autoSave: true, autoSaveMin: 0.01 };', ctx);   /* 0.01 分钟 = 600 ms */
    vm.runInContext('beAutoSaveMarkDirty();', ctx);
    await new Promise(r => setTimeout(r, 1400));
    ok(!!store.current, '自动保存到期后真的写入了 current', Object.keys(store));
    ok(store.current && typeof store.current.json === 'string' && store.current.json.length > 0,
      '自动保存写入的是完整工作簿内容');
  }

  /* ============ ⑥ 自动保存关闭时不会写 ============ */
  {
    const store = {};
    const ctx = makeCtx({ store: store, locks: true });
    vm.runInContext('SYS_CFG = { autoSave: false, autoSaveMin: 0.01 };', ctx);
    vm.runInContext('beAutoSaveMarkDirty();', ctx);
    await new Promise(r => setTimeout(r, 1400));
    ok(!store.current, '自动保存关闭时不会写盘', Object.keys(store));
  }

  /* ============ ⑦ 文件菜单「保存」真的落盘（不是只弹提示） ============ */
  {
    const store = {};
    const ctx = makeCtx({ store: store, locks: true });
    /* ACTIONS 是在 bootstrap.js 里定义的，这里直接测 backend 的统一出口 */
    const where = await ctx.beSaveWorkbookUI();
    ok(where === 'indexeddb', '保存统一出口返回 indexeddb', where);
    ok(!!store.current, '「保存」真的写入了 current（不再是假功能）', Object.keys(store));
    ok(ctx.__toasts.some(t => /已保存/.test(t)), '保存后有明确的成功提示', ctx.__toasts);
  }

  /* ============ ⑧ 没有 IndexedDB 时回退 localStorage（不是「保存成功」却没存） ============ */
  {
    const store = {};
    const ctx = makeCtx({ store: store, locks: false });
    /* 制造 IndexedDB 打开失败 */
    ctx.indexedDB = { open() { const req = {}; setTimeout(() => { req.onerror && req.onerror(); }, 0); return req; } };
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'localStorage' || where === 'failed', 'IndexedDB 不可用时有明确回退结果', where);
    ok(where !== 'indexeddb', '不会谎报「已保存到 IndexedDB」', where);
  }

  console.log('\n=== 保存真功能断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
