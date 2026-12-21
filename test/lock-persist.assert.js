#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/lock-persist.assert.js —— W6 LOCK_RANGES 持久化断言
 * ---------------------------------------------------------------------------
 * 背景：LOCK_RANGES 只活在内存里，保存/恢复工作簿后锁定区域全部丢失。
 * W6 把锁定区域写进快照（v1/v2 双格式，为空时零字节影响——旧快照照常兼容），
 * restore 时还原。本断言验证：
 *   1. 源码级：三处快照出口含 locks 输出、restore 含 locks 读取；
 *   2. 运行时：有锁时快照含 locks；restore 后 LOCK_RANGES 还原；
 *   3. 无锁时快照逐字节保持旧格式（不含 locks 键）。
 * 运行：node test/lock-persist.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级 */
for (const f of ['js/model.js', 'js/snapshot-v2.js', 'js/history.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok(src.includes('LOCK_RANGES'), f + ' 参与 locks 持久化');
}
ok(fs.readFileSync(path.join(ROOT, 'js/history.js'), 'utf8').includes('o.locks'), 'restore 读取 o.locks');

/* 2. 运行时 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
run('ensureCell(1,1).v="x";');

/* 无锁：快照不含 locks 键（旧格式逐字节兼容） */
run('LOCK_RANGES.length = 0;');
const snap0 = run('snapshotCompact()');
ok(snap0.indexOf('locks') < 0, '无锁时快照不含 locks 键（旧快照兼容）');

/* 有锁：快照含 locks 且可还原 */
run('LOCK_RANGES.push({ r1: 2, c1: 2, r2: 5, c2: 5 });');
const snap1 = run('snapshotCompact()');
ok(snap1.indexOf('"locks"') >= 0, '有锁时快照含 locks');
ok(snap1.indexOf('"r1":2') >= 0, 'locks 内容含锁定矩形');

/* v1 快照同样含 locks */
const snapV1 = run('snapshot()');
ok(snapV1.indexOf('"locks"') >= 0, 'v1 快照也含 locks');

/* restore 还原 */
run('LOCK_RANGES.length = 0;');
run('restore(' + JSON.stringify(snap1) + ');');
const locks = run('JSON.stringify(LOCK_RANGES)');
ok(locks === '[{"r1":2,"c1":2,"r2":5,"c2":5}]', 'restore 后 LOCK_RANGES 还原', locks);

/* v1 快照 restore 同样还原 */
run('LOCK_RANGES.length = 0;');
run('restore(' + JSON.stringify(snapV1) + ');');
ok(run('LOCK_RANGES.length') === 1, 'v1 快照 restore 后锁也在');

console.log('\nlock-persist: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
