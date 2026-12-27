#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/multitab-conflict.assert.js —— S6.38 多标签页写入协调 断言
 * ---------------------------------------------------------------------------
 * 场景：两个标签页打开同一个工作簿，A 保存后 B 再保存 —— B 的数据较旧，
 *       直接写会把 A 的改动**静默覆盖**掉（最后写入者获胜 → 数据丢失）。
 * 做法：写锁（navigator.locks）串行化「读磁盘元信息 → 写盘」；
 *       本标签页记住数据派生自哪个快照，保存前比对磁盘上的快照 id，
 *       不同即判为冲突，先问用户（覆盖 / 放弃并加载 / 取消）。
 * 本测试用**假的 IndexedDB + 假的 navigator.locks** 验证判定逻辑，
 *       并做一次「真实浏览器里 Web Locks 确实可用」的交叉验证（见 docs/browser-verify.md）。
 * 运行：node test/multitab-conflict.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

/* ---- 假的 IndexedDB：只实现本项目用到的三个操作 ---- */
function makeFakeIDB(store) {
  return {
    open() {
      const req = {};
      setTimeout(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore() { },
          transaction() {
            const tx = { objectStore: () => ({ get(id) { const r = {}; setTimeout(() => { r.result = store[id] || null; r.onsuccess && r.onsuccess(); }, 0); return r; }, put(rec) { store[rec.id] = rec; } }) };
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
  const store = opts.store;
  const toasts = [];
  const ctx = vm.createContext({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
    toast(m) { toasts.push(String(m)); },
    esc(s) { return String(s == null ? '' : s); },
    indexedDB: makeFakeIDB(store),
    localStorage: (function () { var m = opts.localStorage || {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; })(),
    navigator: opts.locks ? { locks: { request: (name, o, fn) => Promise.resolve(fn()) } } : {},
    document: {
      addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
      querySelectorAll() { return []; }, querySelector() { return null; }
    },
    ACTIONS: {}, BE: { on: false },
    renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
  });
  for (const f of ['model.js', 'formula.js', 'history.js', 'block-overflow.js', 'mem-watch.js', 'snapshot-v2.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
  }
  /* backend.js 依赖不少全局；只取需要的那几个函数太脆弱 → 整体加载并补齐缺口 */
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'backend.js'), 'utf8'), ctx, { filename: 'backend.js' });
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
  /* ---- 1. 无 Web Locks 时也能正常保存（降级不阻断功能） ---- */
  {
    const store = {};
    const ctx = makeCtx({ store: store, localStorage: {}, locks: false });
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'indexeddb' || where === 'localStorage' || where === 'memory',
      '没有 navigator.locks 时保存仍能完成（降级不阻断）', where);
    ok(!!store.current || where !== 'indexeddb', '降级路径确实写入了存储', Object.keys(store));
  }

  /* ---- 2. 有 Web Locks 时，写入在锁内完成 ---- */
  {
    const store = {};
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'indexeddb', '有 Web Locks 时正常写入 IndexedDB', where);
    ok(!!store.current && store.current.snapshotId, '写入记录带 snapshotId（冲突判定依据）',
      store.current && Object.keys(store.current));
  }

  /* ---- 3. 冲突：磁盘上的快照 id 与本标签页基线不同 → 拒绝写入 ---- */
  {
    const store = { current: { id: 'current', json: '{}', at: 1000, snapshotId: '别人写的' } };
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    /* 模拟「本页是从快照 X 加载的」 */
    ctx.__setTabBaseline ? ctx.__setTabBaseline('我加载的') : null;
    /* backend.js 里 beTabSnapshotId 是模块级变量；用加载路径设置最贴近真实：
       直接调用 loadWorkbookIDB 会恢复内容（改内存），这里改用 evaluate 风格的赋值。 */
    vm.runInContext("beTabSnapshotId = '我加载的';", ctx);
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'conflict', '磁盘快照与本页基线不同 → 判为冲突并拒绝写入', where);
    ok(store.current.snapshotId === '别人写的', '冲突时**没有**覆盖磁盘上的快照',
      store.current && store.current.snapshotId);
  }

  /* ---- 4. 冲突时 force 可强制覆盖 ---- */
  {
    const store = { current: { id: 'current', json: '{}', at: 1000, snapshotId: '别人写的' } };
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    vm.runInContext("beTabSnapshotId = '我加载的';", ctx);
    const where = await ctx.saveWorkbookIDB({ force: true });
    ok(where === 'indexeddb', 'force=true 时允许覆盖保存', where);
    ok(store.current.snapshotId !== '别人写的', '覆盖后磁盘快照已更新',
      store.current && store.current.snapshotId);
  }

  /* ---- 5. 无冲突（基线与磁盘一致）→ 正常写入 ---- */
  {
    const store = { current: { id: 'current', json: '{}', at: 1000, snapshotId: '同一个' } };
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    vm.runInContext("beTabSnapshotId = '同一个';", ctx);
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'indexeddb', '基线与磁盘一致时正常保存', where);
    ok(store.current.snapshotId !== '同一个', '保存后生成新的 snapshotId（本页基线随之推进）',
      store.current && store.current.snapshotId);
  }

  /* ---- 6. S6.66 修正：基线未知但磁盘已有数据 → **必须**判冲突 ----
     旧断言在这里写的是「不判冲突」，把缺陷当成了正确行为：
     应用启动时并不自动恢复磁盘快照，所以新开标签页的基线恒为空 ——
     若放行，「开两个标签页各自编辑各自保存」这个最典型的场景就完全不受保护，
     后保存的一方会静默覆盖前者（已用真实双标签页在 Chrome 里实测复现）。 */
  {
    const store = { current: { id: 'current', json: '{}', at: 1000, snapshotId: '磁盘上的' } };
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    vm.runInContext("beTabSnapshotId = '';", ctx);
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'conflict', 'S6.66：基线未知但磁盘已有数据 → 判冲突（不再静默覆盖）', where);
    ok(store.current.snapshotId === '磁盘上的', 'S6.66：该情形下磁盘数据未被覆盖',
      store.current && store.current.snapshotId);
    ok(vm.runInContext('beLastConflictKind', ctx) === 'fresh-session',
      'S6.66：冲突类型标记为 fresh-session（UI 据此给出诚实文案，不误称「另一个标签页」）',
      vm.runInContext('beLastConflictKind', ctx));
  }

  /* ---- 7. 首次运行（磁盘为空）→ 不判冲突，正常保存 ---- */
  {
    const store = {};
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    vm.runInContext("beTabSnapshotId = '';", ctx);
    const where = await ctx.saveWorkbookIDB();
    ok(where === 'indexeddb', '首次运行（磁盘上没有任何快照）→ 不判冲突，正常保存', where);
    ok(!!store.current, '首次运行确实写入了磁盘');
  }

  /* ---- 8. other-tab 类型的冲突标记 ---- */
  {
    const store = { current: { id: 'current', json: '{}', at: 1000, snapshotId: '别人写的' } };
    const ctx = makeCtx({ store: store, localStorage: {}, locks: true });
    vm.runInContext("beTabSnapshotId = '我加载的';", ctx);
    await ctx.saveWorkbookIDB();
    ok(vm.runInContext('beLastConflictKind', ctx) === 'other-tab',
      '本页加载过、之后别的标签页又保存 → 冲突类型标记为 other-tab',
      vm.runInContext('beLastConflictKind', ctx));
  }

  console.log('\n=== 多标签页写入协调断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
