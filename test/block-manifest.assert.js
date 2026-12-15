#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
function make() {
  const c = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout });
  for (const f of ['model.js', 'block-overflow.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), c, { filename: f });
  const memory = c.blockOverflowMemoryAdapter(); c.blockOverflowSetAdapter(memory);
  return { c, memory };
}
const run = (c, code) => vm.runInContext(code, c);
(async () => {
  let pass = 0;
  function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }

  const a = make(), c = a.c, memory = a.memory;
  c.blockOverflowSetSnapshotState(123, true);
  run(c, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'cold-value');CS()._store.compact();");
  const original = c.CS()._store;
  await original.evictBlock(0, 1, 'S'); await c.blockOverflowFlushManifest();
  const manifest = memory.data.get('manifest:current');
  ok(manifest && manifest.baseSnapshotId === '123' && manifest.baseLoaded === true && manifest.sheets[0].blocks.length === 1, 'manifest 持久化快照基线和冷块元数据');

  run(c, "sheets=[mkSheet('S')];curSheet=0;"); c.blockOverflowSetSnapshotState(123, true);
  const recovered = await c.blockOverflowRecoverWorkbook();
  ok(recovered.status === 'recovered' && recovered.cold === 1 && c.CS()._store.coldCount() === 1, '同一快照基线下重载只恢复冷标记');
  assert.throws(() => c.CS()._store.readV(100, 0), e => e.coldBlock === true); pass++;
  console.log('  ✓ manifest 恢复不会提前物化全部冷块');
  await c.CS()._store.loadBlock(0, 1);
  ok(c.CS()._store.readV(100, 0) === 'cold-value', '按需换入后恢复原冷块值');
  await c.blockOverflowFlushManifest();
  ok(memory.data.get('manifest:current').sheets[0].blocks.length === 1 && memory.data.has('block:S:0:1'), '非破坏性换入保留 manifest 覆盖项和恢复副本');
  run(c, "sheets=[mkSheet('S')];curSheet=0;"); c.blockOverflowSetSnapshotState(123, true);
  await c.blockOverflowRecoverWorkbook(); await c.CS()._store.loadBlock(0, 1);
  ok(c.CS()._store.readV(100, 0) === 'cold-value', '换入后再次崩溃仍恢复最后换出值而非更旧快照');
  await c.blockOverflowCompleteSnapshot('456');
  ok(memory.data.get('manifest:current').baseSnapshotId === '456' && memory.data.get('manifest:current').sheets.length === 0 && !memory.data.has('block:S:0:1'), '新快照提交后清空覆盖集并按版本清理旧记录');

  /* 基线不同：不得用旧冷块覆盖新快照热块。 */
  const b = make(), cb = b.c;
  cb.blockOverflowSetSnapshotState(123, true);
  run(cb, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'old-cold');CS()._store.compact();");
  await cb.CS()._store.evictBlock(0, 1, 'S'); await cb.blockOverflowFlushManifest();
  run(cb, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'snapshot-new');CS()._store.compact();");
  cb.blockOverflowSetSnapshotState(456, true);
  const stale = await cb.blockOverflowRecoverWorkbook();
  ok(stale.status === 'stale' && cb.CS()._store.coldCount() === 0 && cb.CS()._store.readV(100, 0) === 'snapshot-new', '不同快照基线的 manifest 被隔离且不覆盖新值');

  /* 没有基线快照时不重建只有冷块的残缺工作簿。 */
  const d = make(), cd = d.c;
  cd.blockOverflowSetSnapshotState(0, false);
  run(cd, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'orphan');CS()._store.compact();");
  await cd.CS()._store.evictBlock(0, 1, 'S'); await cd.blockOverflowFlushManifest();
  run(cd, "sheets=[mkSheet('S')];curSheet=0;");
  const noSnapshot = await cd.blockOverflowRecoverWorkbook();
  ok(noSnapshot.status === 'no-snapshot' && cd.CS()._store.coldCount() === 0, '没有快照基线时不做不完整恢复');

  /* 工作表名称不一致与损坏 manifest 均安全拒绝。 */
  const e = make(), ce = e.c;
  ce.blockOverflowSetSnapshotState(123, true);
  run(ce, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'x');CS()._store.compact();");
  await ce.CS()._store.evictBlock(0, 1, 'S'); await ce.blockOverflowFlushManifest();
  run(ce, "sheets=[mkSheet('Other')];curSheet=0;"); ce.blockOverflowSetSnapshotState(123, true);
  const wrongSheet = await ce.blockOverflowRecoverWorkbook();
  ok(wrongSheet.status === 'stale' && ce.CS()._store.coldCount() === 0, 'manifest 工作表与快照不一致时不套用');
  e.memory.data.set('manifest:current', { id: 'manifest:current', version: 99 });
  const invalid = await ce.blockOverflowRecoverWorkbook();
  ok(invalid.status === 'invalid', '未知 manifest 版本明确拒绝');

  /* 整块替换：冷记录中不存在的格不得从基线快照复活。 */
  const f = make(), cf = f.c;
  cf.blockOverflowSetSnapshotState(1, true);
  run(cf, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'keep');CS()._store.writeV(101,0,'deleted');CS()._store.compact();");
  const fst = cf.CS()._store; fst.remove(101 * fst.maxc);
  await fst.evictBlock(0, 1, 'S'); await cf.blockOverflowFlushManifest();
  run(cf, "sheets=[mkSheet('S')];curSheet=0;CS()._store.writeV(100,0,'keep');CS()._store.writeV(101,0,'deleted');CS()._store.compact();");
  cf.blockOverflowSetSnapshotState(1, true);
  await cf.blockOverflowRecoverWorkbook(); await cf.CS()._store.loadBlock(0, 1);
  ok(cf.CS()._store.readV(100, 0) === 'keep' && cf.CS()._store.readV(101, 0) === '', '整块替换不会复活基线中已删除单元格');

  /* 后半段非法时，前半段也不能部分写入。 */
  const badManifest = cf.blockOverflowManifestRecord();
  badManifest.sheets[0].blocks.push({ id: 'block:S:0:999', c: 0, b: 999, n: 100 });
  f.memory.data.set('manifest:current', badManifest);
  run(cf, "sheets=[mkSheet('S')];curSheet=0;"); cf.blockOverflowSetSnapshotState(1, true);
  const partial = await cf.blockOverflowRecoverWorkbook();
  ok(partial.status === 'invalid' && cf.CS()._store.coldCount() === 0, 'manifest 预检失败时不产生半恢复');

  console.log('\n=== Block manifest 恢复断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL 0');
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
