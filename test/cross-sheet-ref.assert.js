#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/cross-sheet-ref.assert.js —— W13 跨 sheet 引用断言
 * ---------------------------------------------------------------------------
 * 此前引擎完全不认 Sheet2!A1（词法直接报错）。W13 支持：
 *   1. 词法：xcell / xrange token；
 *   2. 取值：跨表单格与区间（live 覆盖层同口径）；
 *   3. 依赖图：跨表边记入全局 CROSS_DEP（键=被引用表）；
 *   4. 增量重算：改被引用表某格 → 别的表的公式格经 recalcFrom 更新。
 * 运行：node test/cross-sheet-ref.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(ct, name, detail) {
  if (ct) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级 */
const src = fs.readFileSync(path.join(ROOT, 'js/formula.js'), 'utf8');
ok(src.includes("t.push({ t: 'xcell', sheet: snm"), 'tokenize 支持跨表引用（含引号/中文表名）');
ok(src.includes('function xcellValue('), 'xcellValue 跨表取值');
ok(src.includes('const CROSS_DEP = new Map();'), '跨表依赖图 CROSS_DEP');

/* 2. 运行时 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
run("sheets=[mkSheet('Sheet1'),mkSheet('Sheet2')];curSheet=0;setGridRows(50);");
run('ensureCell(0,1).f="=Sheet2!A1*2";');
run('curSheet=1;ensureCell(0,0).v=21;');
run('curSheet=0;recalcAll();');
ok(run('getCell(0,1) && getCell(0,1).v') === 42, '跨表引用初值 = 42', run('getCell(0,1) && getCell(0,1).v'));

/* 3. 跨表依赖边登记 */
const edge = run('JSON.stringify(CROSS_DEP.get(crossKey(1, 0)))');
ok(edge === '[{"sh":0,"idx":1}]', 'CROSS_DEP 登记跨表边', edge);

/* 4. 增量重算：改 Sheet2!A1 → Sheet1 公式更新（setCellInput 走真实增量路径） */
run('curSheet=1;recalcAll();CS()._store.compact();setCellInput(0,0,50);');
ok(run('curSheet=0;getCell(0,1) && getCell(0,1).v') === 100, '改被引用表后跨表公式更新为 100', run('curSheet=0;getCell(0,1) && getCell(0,1).v'));

/* 5. 区间跨表引用 */
run('curSheet=1;ensureCell(1,0).v=3;');
run('curSheet=0;ensureCell(0,2).f="=SUM(Sheet2!A1:A2)";');
run('recalcAll();');
ok(run('getCell(0,2) && getCell(0,2).v') === 53, '跨表区间 SUM = 53', run('getCell(0,2) && getCell(0,2).v'));

/* 6. 无效表名 → #REF! */
run('ensureCell(0,3).f="=NoSuchSheet!A1";');
run('recalcAll();');
ok(run('getCell(0,3) && getCell(0,3).err') === '#REF!', '无效表名报 #REF!', run('getCell(0,3) && getCell(0,3).err'));

/* 7. 互证吸收（08323c1）：引号表名（含空格）与中文表名 */
run('sheets.push(mkSheet("My Data")); sheets.push(mkSheet("销售表"));');
run('curSheet=2;ensureCell(0,0).v=7;curSheet=3;ensureCell(0,0).v=8;');
run('curSheet=0;ensureCell(0,4).f="=\'My Data\'!A1+10";ensureCell(0,5).f="=销售表!A1*2";recalcAll();');
ok(run('getCell(0,4) && getCell(0,4).v') === 17, '引号表名（含空格）取值 = 17', run('getCell(0,4) && getCell(0,4).v'));
ok(run('getCell(0,5) && getCell(0,5).v') === 16, '中文表名取值 = 16', run('getCell(0,5) && getCell(0,5).v'));
/* 增量传播同样覆盖新词法 */
run('curSheet=3;recalcAll();CS()._store.compact();setCellInput(0,0,10);');
ok(run('curSheet=0;getCell(0,5) && getCell(0,5).v') === 20, '中文表名增量传播 = 20', run('curSheet=0;getCell(0,5) && getCell(0,5).v'));

console.log('\ncross-sheet-ref: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
