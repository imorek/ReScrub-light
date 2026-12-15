#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout });
for (const f of ['model.js', 'block-overflow.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
const memory = ctx.blockOverflowMemoryAdapter();
ctx.blockOverflowSetAdapter(memory);
const cell = v => ({ v, f: '', s: null, cmt: '', err: null, link: '' });
const blocks = [];
for (let c = 0; c < 100; c++) for (let b = 0; b < 5; b++) {
  const id = 'block:S:' + c + ':' + b;
  const record = { id, version: 1, rev: blocks.length + 1, at: 1000 + blocks.length,
    sheet: 'S', baseSnapshotId: 'bench', baseLoaded: true, c, b, n: 100,
    cells: [[99, cell('v' + c + '_' + b)]] };
  memory.data.set(id, record);
  blocks.push({ id, c, b, n: 100, count: 1, at: record.at, rev: record.rev, where: 'memory' });
}
memory.data.set('manifest:current', { id: 'manifest:current', version: 2, at: 2000, rev: 1,
  baseSnapshotId: 'bench', baseLoaded: true, sheets: [{ name: 'S', blocks }] });
function fresh() {
  vm.runInContext("sheets=[mkSheet('S')];curSheet=0;", ctx);
  ctx.blockOverflowSetSnapshotState('bench', true);
}
async function measure(kind) {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    fresh();
    const start = Date.now();
    const result = kind === 'manifest' ? await ctx.blockOverflowRecoverWorkbook() : await ctx.blockOverflowRecoverUnlisted();
    runs.push(Date.now() - start);
    if (result.cold !== 500) throw new Error(kind + ' 恢复数量错误：' + JSON.stringify(result));
  }
  return runs;
}
(async () => {
  const manifestMs = await measure('manifest');
  memory.data.delete('manifest:current');
  const unlistedMs = await measure('unlisted');
  await ctx.CS()._store.loadBlock(99, 4);
  const sample = ctx.CS()._store.readV(499, 99);
  if (sample !== 'v99_4') throw new Error('恢复内容错误');
  console.log(JSON.stringify({ blocks: 500, manifestMs, unlistedMs, sample }, null, 2));
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
