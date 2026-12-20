#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/block-shared-str.assert.js —— B1 跨块共享字符串（块记录 v3 + strtab 分片）断言
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   · v3 往返：blockRecord → installBlockRecord 与 v2 逐格对拍（v/f/s/cmt/err/link）；
 *   · 高重复率构造：v3 记录 + strtab 片总体积对照 v2（JSON.stringify 口径）；
 *   · 同一字符串跨块只存一份（全局 id 共享）；
 *   · 旧 v1/v2 记录仍可安装；
 *   · manifest 崩溃恢复不回归：清单在、块记录缺失时按既有口径恢复冷标记；
 *   · strtab 片 rev 校验：篡改 rev 的片被拒；
 *   · 旧工作簿首次换出整体迁移 v3（写新片 + v3 记录，成功后同 id 覆盖删旧）；
 *   · 新页面（新 vm 上下文）按清单 strtab 段重建字符串表并换入。
 * 运行：node test/block-shared-str.assert.js（CI 串联执行）
 * =========================================================================== */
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
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
/* 把 v3 记录的字符串 id还原为字面量，得到等价 v2 记录（用于对拍）。 */
function v2Of(c, v3) {
  const table = run(c, 'blockOverflowStrTab');
  return run(c, '(function(rec){' +
    'var t=blockOverflowStrTab;' +
    'return {id:rec.id,version:2,rev:rec.rev,at:rec.at,sheet:rec.sheet,' +
    'baseSnapshotId:rec.baseSnapshotId,baseLoaded:rec.baseLoaded,' +
    'c:rec.c,b:rec.b,n:rec.n,pos:rec.pos,' +
    'vals:rec.vals.map(function(v){return v&&typeof v==="object"?t[v.str]:v;}),' +
    'extras:{f:rec.extras.f.map(function(e){return [e[0],t[e[1]]];}),' +
    's:rec.extras.s,cmt:rec.extras.cmt.map(function(e){return [e[0],t[e[1]]];}),' +
    'err:rec.extras.err.map(function(e){return [e[0],t[e[1]]];}),' +
    'link:rec.extras.link.map(function(e){return [e[0],t[e[1]]];})}};})(' + JSON.stringify(v3) + ')');
}
function fillMixed(c) {
  run(c, 'sheets=[mkSheet("S")];curSheet=0;');
  const st = c.CS()._store;
  st.writeV(0, 0, '文本值A');
  st.writeV(1, 0, 3.25);
  st.writeV(2, 0, '文本值B');
  st.writeF(3, 0, '=SUM(D1:D4)');
  st.writeS(4, 0, { bg: '#ff0', b: 1 });
  st.writeErr(5, 0, 'Err:42');
  st.putObj(6, 0, { v: '带批注', cmt: '批注内容', link: 'https://example.test' });
  st.putObj(7, 0, { v: '', f: '', s: null, cmt: '', err: null, link: '' });   /* 空值但存在的格 */
  st.compact();
  return st;
}
(async () => {
  /* ---------- 1. v3 往返与 v2 逐格对拍 ---------- */
  {
    const a = make(), c = a.c;
    fillMixed(c);
    const v3 = c.CS()._store.blockRecord(0, 0, 'S');
    ok(v3 && v3.version === 3, 'blockRecord 产出 v3 记录');
    ok(v3.vals[0].str !== undefined && v3.vals[0].str === 0, '文本格存字符串表 id（数字）');
    ok(v3.vals[1] === 3.25, '数值槽位不变');
    const table = run(c, 'blockOverflowStrTab');
    ok(table[v3.extras.f[0][1]] === '=SUM(D1:D4)' && table[v3.extras.cmt[0][1]] === '批注内容' &&
      table[v3.extras.link[0][1]] === 'https://example.test' && table[v3.extras.err[0][1]] === 'Err:42',
      'extras 的 f/cmt/err/link 字符串值存 id（可还原为字面量）');
    const idxs = v3.strs.map(s => table.indexOf(s));
    ok(v3.strs.every(s => typeof s === 'string') && idxs.every(i => i >= 0) &&
      idxs.every((i, i2) => i2 === 0 || i >= idxs[i2 - 1]),
      'strs 为本块新增字符串字面量（按 id 升序）');
    /* v3 安装 */
    const got3 = JSON.stringify(c.CS()._store.jsonCells());
    c.CS()._store.installBlockRecord(v3, run(c, 'blockOverflowStrTab'));
    const cells3 = JSON.stringify(c.CS()._store.jsonCells());
    ok(cells3 === got3, 'v3 安装后 cells 与安装前一致（记录本身无损）');
    /* 与 v2 逐格对拍 */
    run(c, 'sheets=[mkSheet("S2")];curSheet=0;');
    const v2 = v2Of(c, v3);
    ok(v2.version === 2 && v2.vals[0] === '文本值A' && v2.extras.cmt[0][1] === '批注内容', 'v3 → v2 等价记录生成正确');
    c.CS()._store.installBlockRecord(v2);
    const cells2 = JSON.stringify(c.CS()._store.jsonCells());
    ok(cells2 === got3, 'v3 与 v2 安装后 cells JSON 逐字节一致（v/f/s/cmt/err/link 全对拍）');
    ok(c.CS()._store.readV(0, 0) === '文本值A' && c.CS()._store.readV(1, 0) === 3.25 &&
      c.CS()._store.readF(3, 0) === '=SUM(D1:D4)' && c.CS()._store.readCmt(6, 0) === '批注内容' &&
      c.CS()._store.readLink(6, 0) === 'https://example.test' && c.CS()._store.readErr(5, 0) === 'Err:42',
      '关键字段读回一致（值/公式/批注/链接/错误）');
    /* 越界 id 被拒 */
    const bad = JSON.parse(JSON.stringify(v3)); bad.vals[0] = { str: 999 };
    assert.throws(() => c.CS()._store.installBlockRecord(bad, run(c, 'blockOverflowStrTab')), /越界/); pass++;
    console.log('  ✓ v3 记录引用越界字符串 id 时被拒绝');
    assert.throws(() => c.CS()._store.installBlockRecord(JSON.parse(JSON.stringify(v3))), /字符串表/); pass++;
    console.log('  ✓ v3 记录缺少字符串表参数时被拒绝');
  }

  /* ---------- 2. 高重复率：v3 体积对照 v2 ---------- */
  {
    const a = make(), c = a.c;
    run(c, 'sheets=[mkSheet("S")];curSheet=0;setGridRows(2200);');
    const st = c.CS()._store;
    const distinct = ['共享字符串甲 padded-payload-0001', '共享字符串乙 padded-payload-0002',
      '共享字符串丙 padded-payload-0003', '共享字符串丁 padded-payload-0004'];
    for (let r = 0; r < 2000; r++) {
      st.writeV(r, 0, distinct[r % 4]);
      st.writeV(r, 1, distinct[(r + 1) % 4]);
      st.writeV(r, 2, distinct[(r + 2) % 4]);
      st.writeV(r, 3, r);
    }
    st.compact();
    let v2Bytes = 0, v3Bytes = 0, blocks = 0;
    for (let b = 0; b < 22; b++) {
      const v3 = st.blockRecord(0, b, 'S');
      if (!v3) continue;
      blocks++;
      v3Bytes += JSON.stringify(v3).length;
      v2Bytes += JSON.stringify(v2Of(c, v3)).length;
    }
    const shardBytes = JSON.stringify(run(c, 'blockOverflowStrShardRecords()')).length;
    ok(blocks === 20, '构造 20 个可换出块（2000 行 × 4 列）', { blocks });
    ok(v3Bytes + shardBytes < v2Bytes * 0.5,
      '高重复率下 v3 记录 + strtab 总体积 < v2 的 50%', { v2: v2Bytes, v3: v3Bytes, shard: shardBytes });
    console.log('    v2=' + v2Bytes + 'B  v3=' + v3Bytes + 'B  strtab片=' + shardBytes + 'B  压缩比=' +
      (v2Bytes / (v3Bytes + shardBytes)).toFixed(1) + 'x');
    /* 同一字符串跨块只存一份：四个块引用同一字面量 → 同一 id */
    const ids = new Set();
    for (let b = 0; b < 22; b++) {
      const rec = st.blockRecord(0, b, 'S');
      if (rec) rec.vals.forEach(v => { if (v && typeof v === 'object') ids.add(v.str); });
    }
    ok(ids.size === 4, '跨块共享后全局字符串表只有 4 个 distinct 字面量（实际 ' + ids.size + '）');
    ok(run(c, 'blockOverflowStrTab.length') === 4, 'strtab 长度 = distinct 数（含空串）');
  }

  /* ---------- 3. 旧 v1/v2 记录仍可安装 ---------- */
  {
    const a = make(), c = a.c;
    fillMixed(c);
    const v2rec = { id: 'block:S:0:0', version: 2, rev: 1, at: 1, sheet: 'S', c: 0, b: 0, n: 100,
      pos: [0, 1, 3], vals: ['文本值A', 3.25, '=SUM(D1:D4)'],
      extras: { f: [[3, '=SUM(D1:D4)']], s: [], cmt: [], err: [], link: [] } };
    c.CS()._store.installBlockRecord(v2rec);
    ok(c.CS()._store.readV(0, 0) === '文本值A' && c.CS()._store.readF(3, 0) === '=SUM(D1:D4)',
      '旧 v2 内联字面量记录仍可安装');
    const v1rec = { id: 'block:S:0:1', version: 1, rev: 1, at: 1, sheet: 'S', c: 0, b: 1, n: 100,
      cells: [[0, { v: '旧值', f: '', s: null, cmt: '', err: null, link: '' }]] };
    c.CS()._store.installBlockRecord(v1rec);
    ok(c.CS()._store.readV(100, 0) === '旧值', '旧 v1 cells 形态记录仍可安装');
  }

  /* ---------- 4. manifest 崩溃恢复口径不回归 ---------- */
  {
    const a = make(), c = a.c;
    c.blockOverflowSetSnapshotState('snap1', true);
    fillMixed(c);
    await c.CS()._store.evictBlock(0, 0, 'S');
    await c.blockOverflowFlushManifest();
    const manifest = a.memory.data.get('manifest:current');
    ok(manifest && manifest.sheets[0].blocks.length === 1, '清单记录冷块元数据');
    ok(manifest.strtab && Array.isArray(manifest.strtab.shards) && manifest.strtab.shards.length >= 1,
      '清单带 strtab 段（钉住已落盘片 id + rev）');
    /* 清单在、块记录缺失：既有口径 = 恢复冷标记，换入时报记录不存在 */
    a.memory.data.delete('block:S:0:0');
    run(c, 'sheets=[mkSheet("S")];curSheet=0;'); c.blockOverflowSetSnapshotState('snap1', true);
    const rec = await c.blockOverflowRecoverWorkbook();
    ok(rec.status === 'recovered' && rec.cold === 1 && c.CS()._store.coldCount() === 1,
      '清单在但块记录缺失时仍按既有口径恢复冷标记', rec);
    await assert.rejects(() => c.CS()._store.loadBlock(0, 0), /不存在/); pass++;
    console.log('  ✓ 缺失记录在换入时明确报错而不是静默空白');
  }

  /* ---------- 5. strtab 片 rev 校验：篡改 rev 被拒 ---------- */
  {
    const a = make(), c = a.c;
    run(c, 'sheets=[mkSheet("S")];curSheet=0;setGridRows(750);');
    const st = c.CS()._store;
    for (let r = 0; r < 740; r++) for (let col = 0; col < 100; col++) st.writeV(r, col, 'S' + r + '_' + col);
    st.compact();
    c.blockOverflowSetSnapshotState('snap2', true);
    const stat = await c.blockOverflowEvictWorkbook();
    ok(stat.evicted > 700, '740 行 × 100 列整簿换出', { evicted: stat.evicted });
    ok(run(c, 'blockOverflowStrTab.length') > 65536, 'distinct 字符串超过一片容量', { strs: run(c, 'blockOverflowStrTab.length') });
    const shard = a.memory.data.get('strtab:0001');
    ok(shard && shard.from === 0 && shard.strs.length === 65536, '满 65536 条落成 strtab:0001 片', {
      from: shard && shard.from, n: shard && shard.strs.length });
    const manifest = a.memory.data.get('manifest:current');
    ok(manifest.strtab.shards[0].rev === shard.rev, '清单钉住的片 rev 与记录一致');
    /* 篡改片 rev → 新页面装载时被拒（干净副本留给未篡改对照） */
    const clean = c.blockOverflowMemoryAdapter();
    for (const [k, v] of a.memory.data) clean.data.set(k, JSON.parse(JSON.stringify(v)));
    shard.rev = shard.rev + 100;
    const b = make(); b.c.adapter = a.memory; run(b.c, 'blockOverflowSetAdapter(adapter);');
    run(b.c, 'sheets=[mkSheet("S")];curSheet=0;setGridRows(750);'); b.c.blockOverflowSetSnapshotState('snap2', true);
    await b.c.blockOverflowRecoverWorkbook();
    await assert.rejects(() => b.c.CS()._store.loadBlock(0, 5), /strtab/); pass++;
    console.log('  ✓ 篡改 rev 的 strtab 片在换入时被拒绝');
    /* 未篡改对照：同口径可正常换入 */
    const a2 = make(); a2.c.adapter = clean; run(a2.c, 'blockOverflowSetAdapter(adapter);');
    run(a2.c, 'sheets=[mkSheet("S")];curSheet=0;setGridRows(750);'); a2.c.blockOverflowSetSnapshotState('snap2', true);
    await a2.c.blockOverflowRecoverWorkbook();
    await a2.c.CS()._store.loadBlock(0, 5);
    ok(a2.c.CS()._store.readV(550, 0) === 'S550_0', '未篡改片可正常重建表并换入');
  }

  /* ---------- 6. 旧工作簿首次换出整体迁移 v3 ---------- */
  {
    const a = make(), c = a.c;
    c.blockOverflowSetSnapshotState('snap3', true);
    run(c, 'sheets=[mkSheet("S")];curSheet=0;CS()._store.writeV(100,0,"迁移前");CS()._store.writeF(101,0,"=A102");CS()._store.compact();');
    /* 手工放入旧 v2 记录（同快照基线，模拟旧工作簿落盘产物；块 (0,2) 与本次换出的 (0,1) 不同 id） */
    const old = { id: 'block:S:0:2', version: 2, rev: 5, at: 2, sheet: 'S', baseSnapshotId: 'snap3',
      baseLoaded: true, c: 0, b: 2, n: 100, pos: [0, 1], vals: ['迁移前', 2.5],
      extras: { f: [[1, '=A102']], s: [], cmt: [], err: [], link: [] } };
    a.memory.data.set(old.id, old);
    /* 旧工作簿里该块本就在覆盖清单中（先前换出过）——手工补齐清单口径 */
    run(c, 'blockOverflowNoteBlock("S", ' + JSON.stringify(old) + ');');
    run(c, 'CS()._store.writeV(150,0,"本次换出");CS()._store.compact();');
    await c.CS()._store.evictBlock(0, 1, 'S');       /* 触发迁移：同基线的 v2 记录统一升级 */
    await c.blockOverflowFlushManifest();              /* 单块路径：片与清单在 manifest 刷新时落盘 */
    const after = a.memory.data.get(old.id);
    ok(after && after.version === 3, '旧 v2 记录被整体升级为 v3', { found: after && after.version });
    const table3 = run(c, 'blockOverflowStrTab');
    ok(after.vals[0].str !== undefined && table3[after.extras.f[0][1]] === '=A102',
      '迁移后字符串槽位 id 化（可还原为字面量）');
    ok(after.rev === old.rev && after.at === old.at, '迁移保留原 id/rev/at（冷块元数据连续）', { rev: after && after.rev, at: after && after.at });
    const fresh = make(); fresh.c.adapter = a.memory; run(fresh.c, 'blockOverflowSetAdapter(adapter);');
    run(fresh.c, 'sheets=[mkSheet("S")];curSheet=0;'); fresh.c.blockOverflowSetSnapshotState('snap3', true);
    await fresh.c.blockOverflowRecoverWorkbook();
    await fresh.c.CS()._store.loadBlock(0, 2);
    ok(fresh.c.CS()._store.readV(200, 0) === '迁移前' && fresh.c.CS()._store.readF(201, 0) === '=A102',
      '迁移后的 v3 记录在新页面按 strtab 片完整换入');
    ok(a.memory.data.get('manifest:current').strtab && a.memory.data.get('manifest:current').strtab.shards.length >= 1,
      '迁移完成后的清单带 strtab 段');
  }

  /* ---------- 7. 新页面按清单重建字符串表并换入 ---------- */
  {
    const a = make(), c = a.c;
    c.blockOverflowSetSnapshotState('snap4', true);
    fillMixed(c);
    await c.CS()._store.evictBlock(0, 0, 'S');
    await c.blockOverflowFlushManifest();
    ok(a.memory.data.has('strtab:0001'), 'strtab 片已落盘');
    const b = make(); b.c.adapter = a.memory; run(b.c, 'blockOverflowSetAdapter(adapter);');
    run(b.c, 'sheets=[mkSheet("S")];curSheet=0;'); b.c.blockOverflowSetSnapshotState('snap4', true);
    const rec = await b.c.blockOverflowRecoverWorkbook();
    ok(rec.status === 'recovered', '新页面按清单恢复冷标记');
    await b.c.CS()._store.loadBlock(0, 0);
    ok(b.c.CS()._store.readV(0, 0) === '文本值A' && b.c.CS()._store.readCmt(6, 0) === '批注内容' &&
      b.c.CS()._store.readErr(5, 0) === 'Err:42', '新页面从 strtab 片重建字符串表并完整换入');
    /* 清单丢失时按全量 strtab:* 记录兜底重建 */
    a.memory.data.delete('manifest:current');
    const d = make(); d.c.adapter = a.memory; run(d.c, 'blockOverflowSetAdapter(adapter);');
    run(d.c, 'sheets=[mkSheet("S")];curSheet=0;'); d.c.blockOverflowSetSnapshotState('snap4', true);
    const rec2 = await d.c.blockOverflowRecoverWorkbook();
    ok(rec2.status === 'recovered', '清单丢失时按记录兜底恢复');
    await d.c.CS()._store.loadBlock(0, 0);
    ok(d.c.CS()._store.readV(0, 0) === '文本值A', '清单丢失时按 strtab 记录兜底重建字符串表并换入');
  }

  console.log('\n=== B1 跨块共享字符串断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
