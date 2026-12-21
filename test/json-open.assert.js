#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/json-open.assert.js —— W5 打开 .json 主流程断言
 * ---------------------------------------------------------------------------
 * 背景：打开文件主流程此前只接受 CSV/XLSX，JSON 只能走导入面板。本断言验证：
 *   1. 源码级：accept 含 .json；.json 分流到 importJsonFile；
 *   2. 运行时（FileReader 桩）：二维数组形状 → Sheet1 逐格写入；
 *      应用快照形状 {sheets:[{name,cells:{"r_c":{v,f,s,...}}}]} → 多表写入。
 * 运行：node test/json-open.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级 */
const boot = fs.readFileSync(path.join(ROOT, 'js/bootstrap.js'), 'utf8');
const fio = fs.readFileSync(path.join(ROOT, 'js/file-io.js'), 'utf8');
ok(boot.includes("inp.accept = '.csv,.tsv,.txt,.xlsx,.json,text/csv,application/json'"), 'accept 含 .json');
ok(boot.includes('if (/\\.json$/i.test(name)) { importJsonFile(f); return; }'), '.json 分流到 importJsonFile');
ok(fio.includes('function importJsonFile'), 'importJsonFile 已实现（file-io.js）');

/* 2. 运行时 */
const { createHarness } = require('./harness');
class FR {
  constructor() { this.onload = null; this.onerror = null; this._text = ''; }
  readAsText(f) { this.result = f.__text; if (this.onload) this.onload(); }
}
const h = createHarness({
  files: ['capabilities.js', 'core.js', 'ribbon.js', 'model.js', 'file-io.js', 'file-io-stream.js', 'snapshot-v2.js', 'block-overflow.js', 'mem-watch.js', 'render.js', 'formula.js', 'calc-kernel.js', 'calc-worker.js', 'interaction.js', 'history.js', 'structure.js', 'menu.js', 'actions.js', 'dialogs.js', 'charts.js', 'commands.js', 'sidepanel.js', 'formulahelp.js', 'stream-import.js', 'backend.js', 'fill.js', 'conditional.js', 'flows.js', 'nodecanvas.js', 'tabletools.js', 'errorlog.js'],
  stubs: {
    FileReader: FR,
    window: { addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, location: { href: '' }, navigator: { userAgent: 'vm' } }
  }
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");

/* 二维数组 */
run('importJsonFile({ __text: JSON.stringify([["a",1],["b",2]]), name: "t.json" });');
const arr2 = run('JSON.stringify([CS()._store.readV(0,0), CS()._store.readV(0,1), CS()._store.readV(1,0), CS()._store.readV(1,1)])');
ok(arr2 === '["a","1","b","2"]', '二维数组 JSON → 逐格写入', arr2);

/* 应用快照格式 */
run('importJsonFile({ __text: JSON.stringify({ sheets: [{ name: "T1", cells: { "0_0": { v: "x" }, "1_1": { v: "y", f: "=A1" } } }, { name: "T2", cells: { "0_0": { v: "z" } } }] }), name: "t.json" });');
const names = run('JSON.stringify(sheets.map(s => s.name))');
const t1 = run('JSON.stringify([sheets[0]._store.readV(0,0), sheets[0]._store.readV(1,1), sheets[0]._store.readF(1,1)])');
const t2 = run('sheets[1]._store.readV(0,0)');
ok(names === '["T1","T2"]', '快照格式 → 多工作表写入', names);
ok(t1 === '["x","y","=A1"]', '快照格式 → 单元格字段（v/f）写入', t1);
ok(t2 === 'z', '快照格式 → 第二张表数据可读', t2);

/* 坏 JSON → 诚实报错 */
run('importJsonFile({ __text: "{oops", name: "bad.json" });');
ok(h.toasts.some(t => /JSON 解析失败/.test(t)), '坏 JSON 给出诚实错误提示', h.toasts.slice(-1));

console.log('\njson-open: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
