#!/usr/bin/env node
'use strict';
/* 独立进程基准：文件适配器模拟外部 Block 存储，避免 memory adapter 继续占用堆。 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout });
for (const f of ['model.js', 'block-overflow.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
function mb(n) { return Math.round(n / 1024 / 1024 * 10) / 10; }
function usage() { if (global.gc) global.gc(); const m = process.memoryUsage(); return { heap: mb(m.heapUsed), arrayBuffer: mb(m.arrayBuffers) }; }
(async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rescrub-block-bench-'));
  const file = id => path.join(dir, encodeURIComponent(id) + '.json');
  ctx.blockOverflowSetAdapter({
    put: async record => { await fsp.writeFile(file(record.id), JSON.stringify(record)); return 'file'; },
    get: async id => JSON.parse(await fsp.readFile(file(id), 'utf8')),
    remove: async id => { await fsp.unlink(file(id)).catch(() => {}); }
  });
  const store = new ctx.SheetStore(500, 100);
  for (let r = 0; r < 500; r++) for (let c = 0; c < 100; c++) store.writeV(r, c, 'r' + r + 'c' + c + '·文本');
  store.compact();
  const before = usage();
  const sheet = { name: 'Bench', _store: store, active: { r: 0, c: 0 } };
  const evicted = await ctx.blockOverflowEvictSheet(sheet, null);
  const after = usage();
  if (store.coldCount() !== 500 || store.strTab.length !== 0) throw new Error('冷块或字符串表状态不符合预期');
  let coldReadProtected = false;
  try { store.readV(499, 99); } catch (e) { coldReadProtected = !!e.coldBlock; }
  await store.loadAll();
  const restored = store.readV(499, 99) === 'r499c99·文本' && store.coldCount() === 0;
  console.log(JSON.stringify({ cells: 50000, evicted, before, after,
    heapReleasedMB: Math.round((before.heap - after.heap) * 10) / 10,
    arrayBufferReleasedMB: Math.round((before.arrayBuffer - after.arrayBuffer) * 10) / 10,
    coldReadProtected, restored }, null, 2));
  await fsp.rm(dir, { recursive: true, force: true });
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
