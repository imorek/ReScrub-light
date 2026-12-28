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
const { createHarness } = require('./harness');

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

/* S6.67：改用共享装载器 test/harness.js（结构治理 S1 收尾）；保留 makeCtx(opts) 签名，断言代码零改动。 */
function makeCtx(opts) {
  const ls = {};
  const h = createHarness({
    files: ['model.js', 'formula.js', 'history.js', 'block-overflow.js', 'mem-watch.js', 'snapshot-v2.js', 'backend.js'],
    stubs: {
      esc: function (v) { return String(v == null ? '' : v); },
      indexedDB: makeFakeIDB(opts.store),
      localStorage: {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(ls, k) ? ls[k] : null; },
        setItem: function (k, v) { ls[k] = String(v); },
        removeItem: function (k) { delete ls[k]; }
      },
      navigator: opts.locks ? { userAgent: 'node', locks: { request: function (n, o, fn) { return Promise.resolve(fn()); } } } : { userAgent: 'node' },
      BE: { on: false }
    }
  });
  h.ctx.__toasts = h.toasts;
  return h.ctx;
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

  /* ---- S6.47：启动时检测存档并询问（产品决定：方案 B） ---- */
  {
    /* 1) 没有存档（首次运行）→ 安静跳过，不弹窗 */
    const store = {};
    const ctx = makeCtx({ store: store, locks: true });
    const calls = [];
    ctx.openDialog = function (name, c) { calls.push({ name: name, ctx: c }); };
    const r1 = await ctx.bePromptLoadArchive();
    ok(r1 === 'none', 'S6.47：没有存档时返回 none（首次运行不打扰用户）', r1);
    ok(calls.length === 0, 'S6.47：没有存档时不弹对话框', calls.length);
  }
  {
    /* 2) 有存档且本页未加载 → 弹询问框，并带上时间/大小 */
    const store = { current: { id: 'current', json: '{' + '"v":1}', at: 1700000000000, snapshotId: '存' } };
    const ctx = makeCtx({ store: store, locks: true });
    const calls = [];
    ctx.openDialog = function (name, c) { calls.push({ name: name, ctx: c }); };
    const r2 = await ctx.bePromptLoadArchive();
    ok(r2 === 'prompted', 'S6.47：检测到存档 → 返回 prompted', r2);
    ok(calls.length === 1 && calls[0].name === 'loadArchiveDlg',
      'S6.47：弹出的是 loadArchiveDlg', calls.map(c => c.name));
    ok(calls[0].ctx && calls[0].ctx.at === 1700000000000 && calls[0].ctx.bytes > 0,
      'S6.47：对话框上下文带保存时间与存档大小（供 body 显示）', calls[0].ctx);

    /* 3) 幂等：同一页只问一次 */
    const r3 = await ctx.bePromptLoadArchive();
    ok(r3 === 'already' && calls.length === 1, 'S6.47：重复调用不再弹第二次（幂等）', { r3: r3, calls: calls.length });
  }
  {
    /* 4) 本页已从存档加载过（基线非空）→ 不需要问 */
    const store = { current: { id: 'current', json: '{}', at: 1700000000000, snapshotId: '存' } };
    const ctx = makeCtx({ store: store, locks: true });
    const calls = [];
    ctx.openDialog = function (name, c) { calls.push(name); };
    vm.runInContext('beTabSnapshotId = \x27存\x27;', ctx);
    const r4 = await ctx.bePromptLoadArchive();
    ok(r4 === 'loaded' && calls.length === 0, 'S6.47：本页已加载过存档 → 不再询问', { r4: r4, calls: calls.length });
  }
  {
    /* 5) 存档探测失败（IDB 打不开）→ 静默返回 error，不抛异常、不打扰用户 */
    const ctx = makeCtx({ store: {}, locks: true });
    ctx.indexedDB = { open() { const req = {}; setTimeout(() => { req.onerror && req.onerror(); }, 0); return req; } };
    const calls = [];
    ctx.openDialog = function (name) { calls.push(name); };
    let r5, threw = null;
    try { r5 = await ctx.bePromptLoadArchive(); } catch (e) { threw = e.message; }
    ok(threw === null, 'S6.47：探测失败不抛异常（启动流程不受影响）', threw);
    ok(r5 === 'error' || r5 === 'none', 'S6.47：探测失败时静默跳过', r5);
    ok(calls.length === 0, 'S6.47：探测失败时不弹对话框', calls.length);
  }

  /* ---- S6.47：对话框已注册（否则 openDialog 会 toast「对话框不存在」） ---- */
  {
    const boot = fs.readFileSync(path.join(ROOT, 'js', 'bootstrap.js'), 'utf8');
    ok(/loadArchiveDlg:\s*{/.test(boot), 'S6.47：loadArchiveDlg 已注册进 DIALOGS');
    ok(/bePromptLoadArchive/.test(boot), 'S6.47：boot() 末尾挂载了存档检测（异步、不阻塞首屏）');
    const at = boot.indexOf('bePromptLoadArchive()');
    const stages = boot.indexOf('window.__bootTotal = stages.length;');
    ok(at > stages && stages > 0, 'S6.47：检测挂在 stages 之后（保证对话框基础设施已就绪）', { at: at, stages: stages });
  }

  console.log('\n=== 保存真功能断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
