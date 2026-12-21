#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/flow-replay-async.assert.js —— W11 流程回放异步重算断言
 * ---------------------------------------------------------------------------
 * flowReplay / flowLoadToRecorder 的收尾重算从同步 recalcAll 收敛为
 * recalcAllAsync（大流程回放不再独占主线程）。调用方均为 onclick 事件
 * 句柄，async 化无调用方风险。
 * 运行：node test/flow-replay-async.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

const src = fs.readFileSync(path.join(ROOT, 'js/flows.js'), 'utf8');

/* 1. 两个回放入口都 async 化 */
ok(/async function flowReplay\(/.test(src), 'flowReplay async 化');
ok(/async function flowLoadToRecorder\(/.test(src), 'flowLoadToRecorder async 化');

/* 2. 收尾走 recalcAllAsync（两处） */
const n = (src.match(/await recalcAllAsync\(\{\}\)/g) || []).length;
ok(n >= 2, '两处收尾均 await recalcAllAsync', n);

/* 3. 仍有同步兜底（大流程回放在无 async 环境下可用） */
ok(src.includes('else recalcAll();'), '保留同步兜底');

/* 4. 调用方为事件句柄（fire-and-forget 安全） */
ok(/flowReplay\(f\)/.test(src) || /flowReplay\(flow\)/.test(src), '调用方为事件句柄形态');

console.log('\nflow-replay-async: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
