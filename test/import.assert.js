#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/import.assert.js —— P3-S4.3.1「流式导入」专项断言
 * ---------------------------------------------------------------------------
 * 覆盖 csvScanner / sniffDelim / storeWriteRows / resetSheetCells 四条新机制，
 * 刻意设计成「写错就会失败」：
 *   1. 增量 CSV 解析器
 *      · 引号内逗号、双引号转义、引号内换行；
 *      · CRLF / 单独 CR / 跨块残留 CR；
 *      · 首字节 BOM、结尾多余换行不产生假空行；
 *      · 分隔符自动嗅探（逗号 / 制表符 / 分号，忽略引号内的分隔符）；
 *      · 引号未闭合时跨块继续累积，不提前断行。
 *   2. 直写 store
 *      · 文本按原样字符串写（不强行转数字），= 开头写公式 f；
 *      · 行列越界截断；空串不建格；
 *      · opts.dirty 触发撤销脏键登记。
 *   3. 清空工作表：清掉全部格并登记旧格脏键（使整次导入可整体回退）。
 *   4. 端到端等价：同一份 CSV，流式分块导入与「整串解析 + 逐格 setCellInput」
 *      产出的快照逐字节一致（不含空字段时）。
 * 运行：node test/import.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

function context(maxR) {
  const c = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat });
  const model = fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8')
    .replace('const MAXR = 500,', 'const MAXR = ' + (maxR || 500) + ',');
  vm.runInContext(model, c, { filename: 'model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/formula.js'), 'utf8'), c, { filename: 'formula.js' });
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', c);
  return c;
}
const run = (c, src) => vm.runInContext(src, c, { filename: 'assert(vm)' });
const scan = (c, delim) => run(c, 'csvScanner(' + (delim === null || delim === undefined ? 'null' : JSON.stringify(delim)) + ')');
/* 把 VM 里拿到的数组/对象规整成宿主 JSON，便于深比较 */
const plain = x => JSON.parse(JSON.stringify(x));

let pass = 0, fail = 0;
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + JSON.stringify(actual) : '')); }
}

/* --- 1. 分隔符嗅探 -------------------------------------------------------- */
{
  const c = context();
  ok(run(c, "sniffDelim('a,b,c')") === ',', '嗅探：逗号', run(c, "sniffDelim('a,b,c')"));
  ok(run(c, "sniffDelim('a\\tb\\tc')") === '\t', '嗅探：制表符', run(c, "sniffDelim('a\\tb\\tc')"));
  ok(run(c, "sniffDelim('a;b;c')") === ';', '嗅探：分号', run(c, "sniffDelim('a;b;c')"));
  ok(run(c, 'sniffDelim(\'"a,b";c;d\')') === ';', '嗅探：忽略引号内的分隔符', run(c, 'sniffDelim(\'"a,b";c;d\')'));
}

/* --- 2. 增量解析器 -------------------------------------------------------- */
/* 把若干块依次喂进去，返回「全部完成的行」 */
function feedAll(sc, chunks) {
  const rows = [];
  for (const ch of chunks) rows.push.apply(rows, plain(sc.feed(ch)));
  rows.push.apply(rows, plain(sc.end()));
  return rows;
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, null), ['a,b,c\nd,e,f'])) === JSON.stringify([['a', 'b', 'c'], ['d', 'e', 'f']]),
     '自动嗅探分隔符并补处理缓存的首行', feedAll(scan(c, null), ['a,b,c\nd,e,f']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['a,"b,c",d'])) === JSON.stringify([['a', 'b,c', 'd']]),
     '引号内的逗号不当分隔', feedAll(scan(c, ','), ['a,"b,c",d']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['"a""b",c'])) === JSON.stringify([['a"b', 'c']]),
     '双引号转义 "" 还原为一个引号', feedAll(scan(c, ','), ['"a""b",c']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['"a\nb",c'])) === JSON.stringify([['a\nb', 'c']]),
     '引号内的换行属于单元格内容', feedAll(scan(c, ','), ['"a\nb",c']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['a,b\r\nc,d'])) === JSON.stringify([['a', 'b'], ['c', 'd']]),
     'CRLF 视为一次换行', feedAll(scan(c, ','), ['a,b\r\nc,d']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['a,b\rc,d'])) === JSON.stringify([['a', 'b'], ['c', 'd']]),
     '单独 CR 也换行', feedAll(scan(c, ','), ['a,b\rc,d']));
}
{
  const c = context();
  /* \r 落在第一块末尾、\n 落在第二块开头：不能被拆成两行 */
  ok(JSON.stringify(feedAll(scan(c, ','), ['a,b\r', '\nc,d'])) === JSON.stringify([['a', 'b'], ['c', 'd']]),
     'CRLF 跨块（\\r 在块尾、\\n 在块首）只算一次换行', feedAll(scan(c, ','), ['a,b\r', '\nc,d']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['\uFEFFa,b'])) === JSON.stringify([['a', 'b']]),
     '首字节 UTF-8 BOM 被去掉', feedAll(scan(c, ','), ['\uFEFFa,b']));
}
{
  const c = context();
  ok(JSON.stringify(feedAll(scan(c, ','), ['a,b\n'])) === JSON.stringify([['a', 'b']]),
     '结尾换行不产生多余空行', feedAll(scan(c, ','), ['a,b\n']));
}
{
  const c = context();
  /* 引号内内容跨块：第一块结束在引号内，第二块才闭合 */
  ok(JSON.stringify(feedAll(scan(c, ','), ['"a,b', '\nc",d'])) === JSON.stringify([['a,b\nc', 'd']]),
     '引号未闭合时跨块继续累积，不提前断行', feedAll(scan(c, ','), ['"a,b', '\nc",d']));
}
{
  const c = context();
  /* 中文被拆到两个块（相当于 TextDecoder 之前的分块），解析器只认已解码的字符串 */
  ok(JSON.stringify(feedAll(scan(c, ','), ['中文', ',值'])) === JSON.stringify([['中文', '值']]),
     '单元格内容跨块拼接正确', feedAll(scan(c, ','), ['中文', ',值']));
}

/* --- 3. 直写 store -------------------------------------------------------- */
{
  const c = context();
  run(c, 'var W = new SheetStore(10, 3);');
  const n = run(c, 'storeWriteRows(W, 0, 0, [["123","abc","=1+1"]], null)');
  ok(n === 1, 'storeWriteRows 返回写入行数', n);
  ok(run(c, 'typeof W.readV(0,0)') === 'string' && run(c, 'W.readV(0,0)') === '123',
     '文本按原样字符串写入（不强行转数字）', run(c, 'W.readV(0,0)'));
  ok(run(c, 'W.readF(0,2)') === '=1+1', '= 开头写为公式 f', run(c, 'W.readF(0,2)'));
  ok(run(c, 'W.readV(0,1)') === 'abc', '普通文本写入 v', run(c, 'W.readV(0,1)'));
}
{
  const c = context();
  run(c, 'var W2 = new SheetStore(10, 2);');
  run(c, 'storeWriteRows(W2, 0, 0, [["a","b","c"]], null)');
  ok(run(c, 'W2.readV(0,1)') === 'b' && run(c, 'W2.existsRC(0,2)') === false,
     '超出列数上限的部分被截断', run(c, 'W2.maxc'));
}
{
  const c = context();
  run(c, 'var W3 = new SheetStore(2, 2);');
  const wrote = run(c, 'storeWriteRows(W3, 0, 0, [["a","b"],["c","d"],["e","f"]], null)');
  ok(wrote === 2 && run(c, 'W3.readV(1,0)') === 'c' && run(c, 'W3.keys().length') === 4,
     '超出行数上限的部分被截断（只写入 maxr 行）', [wrote, run(c, 'W3.keys()')]);
}
{
  const c = context();
  run(c, 'var W4 = new SheetStore(10, 3);');
  run(c, 'storeWriteRows(W4, 0, 0, [["","x"]], null)');
  ok(run(c, 'W4.existsRC(0,0)') === false && run(c, 'W4.existsRC(0,1)') === true,
     '空字段不建格（整串路径会给空字段建空单元格，流式路径不建）', run(c, 'W4.keys()'));
}
{
  const c = context();
  run(c, 'var W5 = new SheetStore(10, 3); dirtyKeys = new Set();');
  run(c, 'storeWriteRows(W5, 1, 0, [["q","w"]], { dirty: true, sheetName: "S" })');
  const keys = plain(run(c, 'Array.from(dirtyKeys)'));
  ok(keys.length === 2 && keys.indexOf('S\u00011_0') >= 0 && keys.indexOf('S\u00011_1') >= 0,
     'opts.dirty 登记撤销脏键（含工作表名与行列）', keys);
}
{
  const c = context();
  run(c, 'setCellInput(0,0,"");');
  ok(run(c, 'CS()._store.existsRC(0,0)') === true,
     '整串路径：空字段经 setCellInput 会留下一个空单元格（遗留膨胀，流式路径不复现）', run(c, 'CS()._store.keys()'));
}
{
  const c = context();
  run(c, 'var W6 = new SheetStore(10, 3); dirtyKeys = new Set();');
  run(c, 'storeWriteRows(W6, 0, 0, [["a","b"]], null)');
  ok(run(c, 'dirtyKeys.size') === 0, '不带 dirty 时不登记脏键（纯吞吐路径零开销）', run(c, 'dirtyKeys.size'));
}

/* --- 4. 清空工作表 -------------------------------------------------------- */
{
  const c = context();
  run(c, 'setCellInput(0,0,"1");setCellInput(0,1,"=A1+1");setCellInput(2,2,"x");');
  run(c, 'dirtyKeys = new Set();');
  run(c, 'resetSheetCells(CS())');
  ok(run(c, 'CS()._store.keys().length') === 0, 'resetSheetCells 清空全部单元格', run(c, 'CS()._store.keys()'));
  ok(run(c, 'dirtyKeys.size') === 3, 'resetSheetCells 为被清掉的旧格登记脏键', run(c, 'dirtyKeys.size'));
}

/* --- 5. 端到端：分块流式导入 + 统一重算 ---------------------------------- */
const CSV = '\uFEFF序号,名称,数量,单价\r\n' +
  '1,钢笔,3,12.5\r\n' +
  '2,"笔记本,加厚",10,3.2\r\n' +
  '3,橡皮,5,\r\n' +
  '4,修正带,2,7\r\n';
{
  const c = context();
  run(c, 'sheets=[mkSheet("S")];curSheet=0;');
  const sc = scan(c, null);
  /* 故意按 12 字节切块，跨越引号与 CRLF */
  let r0 = 0;
  for (let o = 0; o < CSV.length; o += 12) {
    const rows = plain(sc.feed(CSV.slice(o, o + 12)));
    if (rows.length) r0 += run(c, 'storeWriteRows(CS()._store, ' + r0 + ', 0, ' + JSON.stringify(rows) + ', null)');
  }
  const tail = plain(sc.end());
  if (tail.length) r0 += run(c, 'storeWriteRows(CS()._store, ' + r0 + ', 0, ' + JSON.stringify(tail) + ', null)');
  run(c, 'recalcAll()');
  ok(r0 === 5, '分块喂入得到 5 行（表头 + 4 行数据）', r0);
  ok(run(c, 'CS()._store.readV(1,0)') === '1' && run(c, 'CS()._store.readV(1,1)') === '钢笔',
     '第 1 行数据落位正确（序号、名称）', [run(c, 'CS()._store.readV(1,0)'), run(c, 'CS()._store.readV(1,1)')]);
  ok(run(c, 'CS()._store.readV(2,1)') === '笔记本,加厚',
     '含逗号的引号字段完整还原为一个单元格', run(c, 'CS()._store.readV(2,1)'));
  ok(run(c, 'CS()._store.existsRC(3,3)') === false, '空字段（单价为空）不建格', run(c, 'CS()._store.existsRC(3,3)'));
}
{
  const c = context();
  run(c, 'sheets=[mkSheet("S")];curSheet=0;');
  const sc = scan(c, ',');
  const rows = plain(sc.feed('3,=A1*2\n'));
  run(c, 'storeWriteRows(CS()._store, 0, 0, ' + JSON.stringify(rows) + ', null)');
  run(c, 'recalcAll()');
  ok(run(c, 'CS()._store.readF(0,1)') === '=A1*2' && run(c, 'CS()._store.readV(0,1)') === 6,
     '导入的公式格经统一重算得到数值结果', [run(c, 'CS()._store.readF(0,1)'), run(c, 'CS()._store.readV(0,1)')]);
}

/* --- 6. 与整串路径逐字节等价（不含空字段）------------------------------- */
function beParseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = String(text).replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (q) { if (ch === '"') { if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const EQ_CSV = 'a,b,c\n1,2,3\nx,"y,z",=\n';
{
  const c = context();
  /* 流式路径 */
  run(c, 'sheets=[mkSheet("S")];curSheet=0;');
  const sc = scan(c, ',');
  run(c, 'storeWriteRows(CS()._store, 0, 0, ' + JSON.stringify(plain(sc.feed(EQ_CSV))) + ', null)');
  run(c, 'storeWriteRows(CS()._store, 1, 0, ' + JSON.stringify(plain(sc.end())) + ', null)');
  run(c, 'recalcAll()');
  const sigStream = run(c, 'snapshotJSON(sheets, curSheet)');

  /* 整串路径：复刻「beParseCsv + 逐格 setCellInput」 */
  run(c, 'sheets=[mkSheet("S")];curSheet=0;');
  const rows = beParseCsv(EQ_CSV);
  const calls = [];
  for (let r = 0; r < rows.length; r++) for (let j = 0; j < rows[r].length; j++) {
    if (rows[r][j] === '') continue;
    calls.push('setCellInput(' + r + ',' + j + ',' + JSON.stringify(rows[r][j]) + ');');
  }
  run(c, calls.join(''));
  run(c, 'recalcAll()');
  const sigWhole = run(c, 'snapshotJSON(sheets, curSheet)');
  ok(sigStream === sigWhole, '流式分块导入与整串解析+setCellInput 的快照逐字节一致', [sigStream, sigWhole]);
}

console.log('\n=== 流式导入断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
