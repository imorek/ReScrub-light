#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/block-evict-heap.bench.js —— S6.6 冷块换出后的真实 heap 降幅基准
 * ---------------------------------------------------------------------------
 * 目的：回答 S6.4 遗留的阻塞问题——「换出到底能不能真的降低 JS heap？」
 *
 * 口径说明（务必如实理解）：
 *   - 本基准用**序列化适配器**（把记录 JSON.stringify 后写入磁盘文件），
 *     模拟 IndexedDB 的关键性质：**数据离开 JS 堆**。
 *   - memory 适配器不是这个性质（记录仍留在同一进程的 Map 里），
 *     用它测出的「heap 反升」是**测量伪影**，不能用来否定换出。
 *   - 本基准**不**给出 IndexedDB 的真实耗时；磁盘写文件的 I/O 特性
 *     与浏览器 IndexedDB 不同，耗时数字只作量级参考。
 *   - 结论只覆盖「堆占用」，不覆盖「换入延迟」「磁盘占用」。
 *
 * 运行：node --expose-gc test/block-evict-heap.bench.js
 * =========================================================================== */
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout
});
for (const f of ['model.js', 'block-overflow.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const ROWS = Number(process.env.RS_BENCH_ROWS || 50000);
const COLS = Number(process.env.RS_BENCH_COLS || 40);
const mb = n => Math.round(n / 1024 / 1024 * 10) / 10;
function usage() { if (global.gc) global.gc(); global.gc(); const m = process.memoryUsage(); return { heap: mb(m.heapUsed), arrayBuffer: mb(m.arrayBuffers) }; }

(async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rescrub-evict-heap-'));
  const txFile = path.join(dir, 'tx-blocks.json');
  /* 序列化适配器：一次「事务」写全部记录，模拟 IndexedDB 把数据移出 JS 堆。 */
  let txCount = 0, putCount = 0;
  const fileOf = id => path.join(dir, encodeURIComponent(id) + '.json');
  /* 关键：序列化后写盘即丢弃，绝不在 JS 堆里保留副本——
     这正是 IndexedDB「结构化克隆存放在 JS 堆之外」的关键性质。 */
  ctx.blockOverflowSetAdapter({
    put: async function (rec) {
      txCount++; putCount++;
      await fsp.writeFile(fileOf(rec.id), JSON.stringify(rec));
      return 'serialized';
    },
    putMany: async function (list) {
      txCount++; putCount += list.length;
      /* 一次「事务」= 一个文件，避免逐文件 I/O 干扰耗时口径 */
      const payload = {};
      for (let i = 0; i < list.length; i++) payload[list[i].id] = list[i];
      await fsp.writeFile(txFile, JSON.stringify(payload));
      /* 逐条落盘，便于后续按需换入单块 */
      for (let i = 0; i < list.length; i++) await fsp.writeFile(fileOf(list[i].id), JSON.stringify(list[i]));
      return 'serialized';
    },
    get: async function (id) {
      try { return JSON.parse(await fsp.readFile(fileOf(id), 'utf8')); } catch (e) { return null; }
    },
    remove: async function (id) { await fsp.unlink(fileOf(id)).catch(() => {}); },
    all: async function () { return []; }
  });

  const store = new ctx.SheetStore(ROWS + 2, COLS);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    store.writeV(r, c, c === 0 ? String(r) : ('文本' + r + '_' + c));
  }
  store.compact();
  const before = usage();
  const strBefore = store.strTab.length;

  const sheet = { name: 'S', _store: store, active: { r: 0, c: 0 } };
  const t0 = Date.now();
  const stat = await ctx.blockOverflowEvictSheet(sheet, null);
  const evictMs = Date.now() - t0;
  const after = usage();
  const strAfter = store.strTab.length;

  /* 换入抽样：验证数据可完整取回 */
  const t1 = Date.now();
  await store.loadBlock(0, 0);
  await store.loadBlock(COLS - 1, Math.floor((ROWS - 1) / 100));
  const loadOneMs = Date.now() - t1;
  const sampleOk = store.readV(0, 0) === '0' && store.readV(ROWS - 1, COLS - 1) === '文本' + (ROWS - 1) + '_' + (COLS - 1);

  const out = {
    workload: { rows: ROWS, cols: COLS, cells: ROWS * COLS },
    evicted: stat && stat.evicted, cold: stat && stat.cold, errors: (stat && stat.errors) || [],
    transactions: txCount, puts: putCount,
    heapBeforeMB: before.heap, heapAfterMB: after.heap,
    heapReleasedMB: Math.round((before.heap - after.heap) * 10) / 10,
    heapReleasedPct: before.heap ? Math.round((before.heap - after.heap) / before.heap * 1000) / 10 : 0,
    arrayBufferReleasedMB: Math.round((before.arrayBuffer - after.arrayBuffer) * 10) / 10,
    strTabBefore: strBefore, strTabAfter: strAfter,
    evictMs, loadOneMs, sampleOk,
    note: '序列化适配器口径：数据离开 JS 堆。耗时不代表真实 IndexedDB 性能。'
  };
  console.log(JSON.stringify(out, null, 2));
  await fsp.rm(dir, { recursive: true, force: true });
  if (!sampleOk || !out.evicted || out.errors.length) process.exit(1);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
