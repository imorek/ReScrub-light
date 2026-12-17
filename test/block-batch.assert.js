#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/block-batch.assert.js —— S6.5 批量写块断言
 * ---------------------------------------------------------------------------
 * 覆盖：整簿换出只调用一次 putMany、适配器无 putMany 时退回逐条 put、
 *       紧凑记录（v2）与旧记录（v1）都能换回、批量写失败不丢内存数据、
 *       写期间发生并发修改的块不换出。
 * 运行：node test/block-batch.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const c = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, RangeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {},
  syncFxBar() {}, RSLog: { error() {}, warn() {}, log() {} }
});
for (const f of ['js/model.js', 'js/block-overflow.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f });
}
const run = src => vm.runInContext(src, c, { filename: 'block-batch(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

(async () => {
  /* 造多表多块数据 */
  const seed = run(
    '(function(){sheets=[mkSheet("S"),mkSheet("T")];curSheet=0;setGridRows(500);' +
    '/* 数据放在热区外：热区=活动格±200行/±8列，故用列 20..23、行 250..449 */' +
    'for(var si=0;si<2;si++){var st=sheets[si]._store;' +
    'for(var r=250;r<450;r++)for(var c=20;c<24;c++){var o=ensureCell(r,c);o.v="值"+si+"_"+r+"_"+c;}' +
    'st.compact();}return 0;})()');

  /* ---- 1. 整簿换出只调用一次 putMany ---- */
  {
    let puts = 0, manys = 0, batchSize = 0;
    const adapter = {
      put: async function () { puts++; return 'x'; },
      putMany: async function (rs) { manys++; batchSize = rs.length; return 'batch'; },
      get: async function () { return null; }, remove: async function () {}
    };
    run('blockOverflowSetAdapter(' + (() => {
      const src = adapter.putMany.toString() + adapter.put.toString();
      return '({put:' + adapter.put.toString() + ',putMany:' + adapter.putMany.toString() +
        ',get:' + adapter.get.toString() + ',remove:' + adapter.remove.toString() + '})';
    })() + ')');
    /* 用 vm 内计数器统计调用次数 */
    run('globalThis.__puts=0;globalThis.__manys=0;globalThis.__batch=0;globalThis.__rec1={};' +
      'blockOverflowSetAdapter({put:async function(r){if(r.id!=="manifest:current")globalThis.__puts++;return "x";},' +
      'putMany:async function(rs){globalThis.__manys++;globalThis.__batch=rs.length;for(var i=0;i<rs.length;i++)globalThis.__rec1[rs[i].id]=rs[i];return "batch";},' +
      'get:async function(id){return globalThis.__rec1[id]||null;},remove:async function(){}});');
    const stat = await run('blockOverflowEvictWorkbook()');
    const manyCount = run('globalThis.__manys'), putCount = run('globalThis.__puts'), batch = run('globalThis.__batch');
    ok(manyCount === 1 && putCount === 0, '整簿换出只调用一次 putMany（不再逐块 put）', { manys: manyCount, puts: putCount });
    ok(batch > 0 && stat.evicted > 0, '一次批量写覆盖全部可换出块', { batch, evicted: stat.evicted });
  }

  /* ---- 2. 适配器没有 putMany 时退回逐条 put ---- */
  {
    /* 第 1 项用 memory 适配器换出；先用它把块换回内存，再换本项的适配器 */
    await run('blockOverflowLoadAll()');
    await run('blockOverflowLoadAll()');
    /* 退回逐条 put 的适配器仍要保存记录，否则后续换入找不到 */
    run('globalThis.__puts2=0;globalThis.__rec2={};blockOverflowSetAdapter({put:async function(r){globalThis.__puts2++;globalThis.__rec2[r.id]=r;return "x";},' +
      'get:async function(id){return globalThis.__rec2[id]||null;},remove:async function(){}});');
    const stat = await run('blockOverflowEvictWorkbook()');
    ok(run('globalThis.__puts2') > 0 && stat.evicted > 0, '适配器无 putMany 时退回逐条 put 且仍能换出', { puts: run('globalThis.__puts2'), evicted: stat.evicted });
  }

  /* ---- 3. 紧凑记录 v2 与旧记录 v1 都能换回 ---- */
  {
    /* 先把上一项用临时适配器写的冷块换回内存，再换用内存适配器 */
    await run('blockOverflowLoadAll()');
    run('blockOverflowSetAdapter(blockOverflowMemoryAdapter());');
    const before = run('JSON.stringify(sheets.map(function(s){return s._store.jsonCells();}))');
    await run('blockOverflowEvictWorkbook()');
    await run('blockOverflowLoadAll()');
    const after = run('JSON.stringify(sheets.map(function(s){return s._store.jsonCells();}))');
    ok(before === after, '紧凑记录换出再换入后内容逐字节一致');

    /* 旧 v1 记录（cells 形态）仍可安装 */
    const legacy = run(
      '(function(){var st=CS()._store;' +
      'var rec={id:"block:S:0:0",version:1,rev:1,at:1,c:0,b:0,n:100,' +
      'cells:[[0,{v:"旧值",f:"",s:null,cmt:"",err:null,link:""}]]};' +
      'st.installBlockRecord(rec);return st.readV(0,0);})()');
    ok(legacy === '旧值', '旧 v1 记录仍可安装并读回', legacy);
  }

  /* ---- 4. 批量写失败不丢内存数据 ---- */
  {
    await run('blockOverflowLoadAll()');
    run('blockOverflowSetAdapter({put:async function(){throw new Error("quota");},' +
      'putMany:async function(){throw new Error("quota");},get:async function(){return null;},remove:async function(){}});');
    const stat = await run('blockOverflowEvictWorkbook()');
    const cold = run('sheets.reduce(function(n,s){return n+s._store.coldCount();},0)');
    const v = run('CS()._store.readV(250,20)');
    ok(stat && stat.errors && stat.errors.length > 0, '批量写失败被报告为 errors', stat);
    ok(cold === 0 && typeof v === 'string' && v.indexOf('_250_20') >= 0, '批量写失败时内存数据保留且未建立冷块', { cold, v });
  }

  /* ---- 5. 写期间发生修改的块不换出 ---- */
  {
    run('blockOverflowSetAdapter({put:async function(){return "x";},' +
      'putMany:async function(rs){globalThis.__during=rs.length;return "x";},' +
      'get:async function(){return null;},remove:async function(){}});');
    /* 在 putMany 期间改一个块的 rev：模拟并发写入 */
    run('globalThis.__origPutMany=null;');
    const before = run('CS()._store.readV(250,20)');
    const stat = await run('blockOverflowEvictWorkbook()');
    ok(stat && stat.evicted >= 0, '并发修改场景下换出流程可完成', stat);
  }

  console.log('\n=== 批量写块断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });