#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/fileio.assert.js —— 「打开文件」编码探测与 .xlsx 解析断言
 * ---------------------------------------------------------------------------
 * 覆盖两件事，都是「写错就会失败」的判定：
 *   A. 数据层（vm 内直接加载 js/model.js，不经页面）
 *      · 编码探测：UTF-8（有无 BOM）、GBK 中文、UTF-16LE、纯 ASCII、空输入；
 *      · 解码器回退：非法编码名不得抛错；
 *      · XML 实体还原：&amp;lt; 只能还原成 &lt;，不能二次解码成 <；
 *      · 列标换算、跨表引用识别；
 *      · book.xlsx（手工构造）：共享串空项不得让索引整体错位、内联字符串、
 *        行号跳跃、布尔、同表公式保留、跨表公式取缓存值；
 *      · real.xlsx（openpyxl 生成）：中文表名、空工作表、多工作表顺序；
 *      · 损坏字节必须抛出可读错误，而不是静默返回空表。
 *   B. 端到端（jsdom 真机加载 index.html）
 *      · 文件框 accept 含 .xlsx；
 *      · GBK 的 CSV 自动探测后中文正确；强制 UTF-8 会乱码（对照）；
 *      · .xlsx 按「每张工作表各建一个工作表」导入；
 *      · 一次 Ctrl+Z 能整体回退这次打开；
 *      · 全过程无脚本错误。
 * 样本由 test/fixtures/make-io-fixtures.py 生成，已随工程入库。
 * 运行：node test/fileio.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'io');

let pass = 0, fail = 0;
const failed = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else {
    fail++; failed.push(name);
    console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + JSON.stringify(actual) : ''));
  }
}
function read(name) { return new Uint8Array(fs.readFileSync(path.join(FIX, name))); }
function waitFor(cond, ms) {
  return new Promise(function (resolve, reject) {
    const t0 = Date.now();
    (function tick() {
      let v = false;
      try { v = cond(); } catch (e) {}
      if (v) return resolve(v);
      if (Date.now() - t0 > ms) return reject(new Error('等待超时'));
      setTimeout(tick, 50);
    })();
  });
}
function context() {
  const c = vm.createContext({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, isNaN, parseInt, parseFloat, Uint8Array, DataView,
    TextDecoder, TextEncoder, DecompressionStream, Blob, Response, Promise, setTimeout
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8'), c, { filename: 'model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io.js'), 'utf8'), c, { filename: 'file-io.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io-stream.js'), 'utf8'), c, { filename: 'file-io-stream.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/formula.js'), 'utf8'), c, { filename: 'formula.js' });
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', c);
  return c;
}
const run = (c, src) => vm.runInContext(src, c, { filename: 'assert(vm)' });
const plain = x => JSON.parse(JSON.stringify(x));

(async function () {
  /* ================= A. 数据层 ================= */
  const c = context();

  console.log('\n[A1] 文本编码探测');
  ok(run(c, 'detectTextEncoding')(read('utf8.csv')) === 'utf-8', 'UTF-8（无 BOM）→ utf-8');
  ok(run(c, 'detectTextEncoding')(read('utf8bom.csv')) === 'utf-8', 'UTF-8（带 BOM）→ utf-8');
  ok(run(c, 'detectTextEncoding')(read('gbk.csv')) === 'gb18030', 'GBK 中文 → gb18030');
  ok(run(c, 'detectTextEncoding')(new Uint8Array([0xFF, 0xFE, 0x41, 0x00])) === 'utf-16le', 'UTF-16LE BOM → utf-16le');
  ok(run(c, 'detectTextEncoding')(new Uint8Array([0x61, 0x2C, 0x62])) === 'utf-8', '纯 ASCII → utf-8');
  ok(run(c, 'detectTextEncoding')(new Uint8Array(0)) === 'utf-8', '空输入 → utf-8');

  console.log('\n[A2] 解码器与实体还原');
  const gbkText = run(c, 'makeTextDecoder')('gb18030').decode(read('gbk.csv').subarray(0, 8));
  ok(gbkText.indexOf('姓名') === 0, 'gb18030 解码 GBK 字节得到中文', gbkText);
  ok(run(c, 'makeTextDecoder')('not-an-encoding').decode(new Uint8Array([0x41])) === 'A', '非法编码名回退 UTF-8 且不抛错');
  ok(run(c, 'xlsxXmlDec')('&amp;lt;') === '&lt;', '&amp;lt; 只还原成 &lt;（不二次解码）', run(c, 'xlsxXmlDec')('&amp;lt;'));
  ok(run(c, 'xlsxXmlDec')('&#65;&#x42;') === 'AB', '十进制与十六进制数值实体');

  console.log('\n[A3] 列标与跨表引用');
  ok(run(c, 'xlsxColIndex')('A') === 0 && run(c, 'xlsxColIndex')('Z') === 25, 'A→0 / Z→25');
  ok(run(c, 'xlsxColIndex')('AA') === 26 && run(c, 'xlsxColIndex')('AB') === 27, 'AA→26 / AB→27');
  ok(run(c, 'xlsxColIndex')('') === -1 && run(c, 'xlsxColIndex')('1') === -1, '非字母开头 → -1');
  ok(run(c, 'xlsxHasSheetRef')('SUM(销售数据!B2:B2)') === true, '识别跨表引用');
  ok(run(c, 'xlsxHasSheetRef')('"hi!"&A1') === false && run(c, 'xlsxHasSheetRef')('A1<>2') === false, '字符串里的 ! 与 <> 不算跨表');

  console.log('\n[A4] book.xlsx（手工构造：共享串空项 / 行号跳跃 / 公式）');
  const book = plain(await c.xlsxReadWorkbook(read('book.xlsx')));
  ok(book.length === 2, '解析出 2 张工作表', book.length);
  ok(book[0].name === '销售数据' && book[1].name === '汇总 & 备注', '表名与 workbook.xml 一致（含 &amp; 还原）',
    book.map(s => s.name).join(' | '));
  /* 共享串索引 1 是空串：若解析漏掉它，A2 会取到「金额」而不是「张三」 */
  ok(book[0].rows[1][0] === '张三', '共享串索引未被空项挤偏', book[0].rows[1]);
  ok(book[0].rows[1][2] === '富文本', '富文本多个 <t> 拼接', book[0].rows[1][2]);
  ok(book[0].rows[0][2] === '备注', '内联字符串（inlineStr）', book[0].rows[0][2]);
  ok(book[0].rows.length === 4 && book[0].rows[3][0] === '跳行', '行号跳跃按 r 定位，不整体前移', book[0].rows.length);
  ok(book[0].rows[3][1] === 'TRUE', '布尔单元格 t="b"', book[0].rows[3][1]);
  ok(book[0].rows[2][1] === '=B2*2', '同表公式按 = 表达式保留', book[0].rows[2][1]);
  ok(book[1].rows[1][1] === '1200', '跨表公式取缓存值（本引擎不支持跨表引用）', book[1].rows[1][1]);

  console.log('\n[A5] real.xlsx（openpyxl 生成：中文表名 / 空工作表）');
  const real = plain(await c.xlsxReadWorkbook(read('real.xlsx')));
  ok(real.length === 3, '解析出 3 张工作表', real.length);
  ok(real[0].name === '销售数据' && real[1].name === '汇总 & 备注' && real[2].name === '空表',
    '三张表名称与顺序正确', real.map(s => s.name).join(' | '));
  ok(real[0].rows[1][1] === '销售部' && real[0].rows[1][2] === '1200', '文本与数字取值正确', real[0].rows[1]);
  ok(real[0].rows[4][0] === '王五' && real[0].rows[4][2] === '1500', '第 5 行（中间有空行）取值正确', real[0].rows[4]);
  ok(real[2].rows.length === 0, '空工作表返回 0 行', real[2].rows.length);

  console.log('\n[A8] 流式读取与整读一致');
  const realBytes = read('real.xlsx');
  const streamBook = { names: [], rows: [] };
  await c.xlsxReadSheets(realBytes, {
    onSheets: function (names) { streamBook.names = names; },
    onRows: function (r, i) { (streamBook.rows[i] = streamBook.rows[i] || []).push.apply(streamBook.rows[i], r); }
  });
  ok(JSON.stringify(streamBook.names) === JSON.stringify(real.map(s => s.name)), '流式工作表名与整读一致', streamBook.names);
  ok(streamBook.rows.every((r, i) => r && JSON.stringify(r) === JSON.stringify(real[i].rows)),
    '流式每行内容与整读逐字节一致');
  const blobSource = { size: realBytes.length, slice: function (a, b) { const s = realBytes.subarray(a, b); return { arrayBuffer: function () { return Promise.resolve(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)); } }; } };
  const blobBook = [];
  await c.xlsxReadSheets(blobSource, { onRows: function (r, i) { (blobBook[i] = blobBook[i] || []).push.apply(blobBook[i], r); } });
  ok(JSON.stringify(blobBook) === JSON.stringify(streamBook.rows), 'Blob 分段源与 Uint8Array 源结果一致');

  console.log('\n[A9] 流式只做区间读取，不做整文件访问');
  const guardBytes = read('real.xlsx');
  const maxSpan = { span: 0, calls: 0 };
  const guarded = {
    size: guardBytes.length,
    slice: function (a, b) {
      maxSpan.calls++;
      maxSpan.span = Math.max(maxSpan.span, b - a);
      if (b - a > 1024 * 1024) throw new Error('流式路径不应一次性读取超过 1 MiB 的区间');
      const s = guardBytes.subarray(a, b);
      return { arrayBuffer: function () { return Promise.resolve(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)); } };
    }
  };
  await c.xlsxReadSheets(guarded, { onRows: function () {} });
  ok(maxSpan.calls > 3 && maxSpan.span <= 1024 * 1024, '流式路径全部通过分区 slice 读取且单次不超过 1 MiB',
    { calls: maxSpan.calls, span: maxSpan.span });
  const hugeStream = { size: 513 * 1024 * 1024, slice: function () { throw new Error('不应读取任何区间'); } };
  let streamCapMsg = '';
  try { await c.xlsxReadSheets(hugeStream, {}); } catch (e) { streamCapMsg = e.message || ''; }
  ok(/512 MiB/.test(streamCapMsg), '流式路径按 512 MiB 文件口径拒绝，且拒绝前不读数据', streamCapMsg);
  let bufferCapMsg = '';
  try { await c.xlsxReadWorkbook(new Uint8Array(65 * 1024 * 1024)); } catch (e) { bufferCapMsg = e.message || ''; }
  ok(/64 MiB/.test(bufferCapMsg), '整读路径仍按 64 MiB 内存口径拒绝', bufferCapMsg);

  console.log('\n[A9] 增量行扫描保留行号与列宽');
  const jumpXml = '<row r="1"><c r="A1" t="inlineStr"><is><t>一</t></is></c></row>' +
    '<row r="5"><c r="A5" t="inlineStr"><is><t>五</t></is></c></row>';
  const jumped = [];
  {
    const sink = c.xlsxRowSink([]);
    const dec = new TextDecoder();
    for (let i = 0; i < jumpXml.length; i += 5) sink.feed(jumpXml.slice(i, i + 5));
    sink.feed('');
    while (sink.pending()) jumped.push.apply(jumped, sink.rows());
  }
  ok(jumped.length === 5 && jumped[0][0] === '一' && jumped[4][0] === '五' && jumped[1].length === 0,
    '跳行在 5 字节分块下仍按行号定位', jumped.map(r => r[0] || ''));
  const width = [];
  {
    const sink = c.xlsxRowSink([]);
    const xml = '<row><c r="A1" t="inlineStr"><is><t>甲</t></is></c><c r="C1" t="inlineStr"><is><t>丙</t></is></c></row>';
    for (let i = 0; i < xml.length; i += 3) sink.feed(xml.slice(i, i + 3));
    while (sink.pending()) width.push.apply(width, sink.rows());
  }
  ok(width.length === 1 && width[0].length === 3 && width[0][1] === '' && width[0][2] === '丙',
    '稀疏列补齐空串且落在正确列号', width[0]);
  let elemMsg = '';
  try {
    const sink = c.xlsxRowSink([]);
    sink.feed('<row>' + '<c r="A1" t="inlineStr"><is><t>' + 'x'.repeat(17 * 1024 * 1024) + '</t></is></c></row>');
  } catch (e) { elemMsg = e.message || ''; }
  ok(/单个 <row> 超过安全上限/.test(elemMsg), '单个 <row> 超过 16 MiB 时明确拒绝', elemMsg);
  /* 流式与整读的行号语义必须一致：近亲标签、空行占位、行号倒退 */
  const rowCases = {
    rowBreaks: '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>一</t></is></c></row>' +
      '<rowBreaks count="1" manualBreakCount="1"><brk id="2" max="16383" man="1"/></rowBreaks>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>三</t></is></c></row></sheetData>',
    tailEmpty: '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>一</t></is></c></row>' +
      '<row r="10" s="5"/></sheetData>',
    backRow: '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>一</t></is></c></row>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>三</t></is></c></row>' +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>又一</t></is></c></row></sheetData>'
  };
  for (const name of Object.keys(rowCases)) {
    const mem = c.xlsxSheetRows(rowCases[name], []);
    const sink = c.xlsxRowSink([]), streamed = [];
    const xml = rowCases[name];
    for (let i = 0; i < xml.length; i += 5) sink.feed(xml.slice(i, i + 5));
    while (sink.pending()) streamed.push.apply(streamed, sink.rows());
    ok(JSON.stringify(streamed) === JSON.stringify(mem), '流式与整读在「' + name + '」行号语义一致',
      JSON.stringify(streamed.map(r => r[0] || '')));
  }

  console.log('\n[A6] 坏文件的报错');
  let errMsg = '';
  try { await c.xlsxReadWorkbook(new Uint8Array([1, 2, 3, 4, 5, 6])); } catch (e) { errMsg = e.message || ''; }
  ok(/不是有效的 \.xlsx/.test(errMsg), '损坏字节抛出可读错误', errMsg);

  console.log('\n[A7] ZIP 边界与内联富文本加固');
  const inlineRows = run(c, 'xlsxSheetRows')('<row r="1"><c r="A1" t="inlineStr"><is><t>甲</t><t>乙</t></is></c></row>', []);
  ok(inlineRows[0][0] === '甲乙', 'inlineStr 多个文本段完整拼接', inlineRows[0]);
  function centralFirst(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= 0; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    let p = dv.getUint32(eocd + 16, true);
    for (let i = 0; i < dv.getUint16(eocd + 10, true); i++) {
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
      if (name === 'xl/workbook.xml') return { dv, p };
      p += 46 + nl + xl + cl;
    }
    throw new Error('测试样本缺少 workbook.xml');
  }
  const mismatch = read('real.xlsx'), m1 = centralFirst(mismatch);
  m1.dv.setUint32(m1.p + 24, m1.dv.getUint32(m1.p + 24, true) + 1, true);
  let mismatchMsg = '';
  try { await c.xlsxReadWorkbook(mismatch); } catch (e) { mismatchMsg = e.message; }
  ok(mismatchMsg.includes('实际大小与目录不一致'), '目录声明大小与实际解压大小不一致时拒绝', mismatchMsg);
  const tooLarge = read('real.xlsx'), m2 = centralFirst(tooLarge);
  m2.dv.setUint32(m2.p + 24, 513 * 1024 * 1024, true);
  let largeMsg = '';
  try { await c.xlsxReadWorkbook(tooLarge); } catch (e) { largeMsg = e.message; }
  ok(largeMsg.includes('安全上限'), '声明解压大小超过 512 MiB 时在解压前拒绝', largeMsg);
  /* 单个大工作表不再被旧的 64 MiB 条目上限误伤：目录声明 67 MiB 应通过索引门槛 */
  const bigEntry = read('real.xlsx'), m2b = centralFirst(bigEntry);
  m2b.dv.setUint32(m2b.p + 24, 67 * 1024 * 1024, true);
  let bigIdx = null, bigErr = '';
  try { bigIdx = await c.xlsxIndexEntries(bigEntry); } catch (e) { bigErr = e.message || ''; }
  ok(!bigErr && bigIdx && bigIdx.byPath['xl/workbook.xml'], '单个条目 67 MiB 通过索引门槛', bigErr);
  const badOffset = read('real.xlsx'), m3 = centralFirst(badOffset);
  m3.dv.setUint32(m3.p + 42, badOffset.length + 100, true);
  let offsetMsg = '';
  try { await c.xlsxReadWorkbook(badOffset); } catch (e) { offsetMsg = e.message; }
  ok(offsetMsg.includes('目录越界'), '局部头偏移越界得到明确错误', offsetMsg);
  let fileCapMsg = '';
  try { await c.xlsxReadWorkbook(new Uint8Array(65 * 1024 * 1024)); } catch (e) { fileCapMsg = e.message; }
  ok(fileCapMsg.includes('64 MiB'), '文件超过 64 MiB 时提前拒绝', fileCapMsg);

  /* ================= B. 端到端 ================= */
  console.log('\n[B1] jsdom 真机加载');
  let jsdomMod = null;
  for (const p of ['jsdom', path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')]) {
    try { jsdomMod = require(p); break; } catch (e) {}
  }
  if (!jsdomMod) {
    console.log('  - 未找到 jsdom，跳过端到端部分');
  } else {
    const JSDOM = jsdomMod.JSDOM, VirtualConsole = jsdomMod.VirtualConsole;
    const errors = [], vc = new VirtualConsole();
    vc.on('jsdomError', e => errors.push(String(e && e.message ? e.message : e)));
    const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
      runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    });
    const w = dom.window;
    await new Promise(r => {
      const done = () => setTimeout(r, 300);
      if (w.document.readyState === 'complete') done(); else w.addEventListener('load', done);
    });
    /* jsdom 未实现 DecompressionStream：把运行时的真实实现接进去，xlsx 路径才可跑。 */
    w.DecompressionStream = DecompressionStream;
    w.eval('BE.on=false');
    const clear = () => w.eval('CS()._store=new SheetStore(MAXR,MAXC);CS().cells=makeCellsView(CS()._store);');
    const cellOf = (r2, c2) => w.eval('(function(){var c=getCell(' + r2 + ',' + c2 + ');return c?String(c.v):"<null>"})()');
    const sheetCell = (si, r2, c2) => w.eval('(function(){var c=sheets[' + si + '].cells["' + r2 + '_' + c2 + '"];return c?String(c.f||c.v):"<null>"})()');
    const sheetNamed = nm => w.eval('(function(){for(var i=0;i<sheets.length;i++){if(sheets[i].name==="' + nm + '")return i}return -1})()');

    ok(w.eval('typeof __rsReady') === 'boolean', '页面完整启动');

    w.eval('fileOpen()');
    const acc = w.document.querySelector('input[type=file][accept]');
    ok(!!acc && /\.xlsx/.test(acc.getAttribute('accept')), '文件选择框 accept 含 .xlsx',
      acc ? acc.getAttribute('accept') : '<无>');
    if (acc && acc.parentNode) acc.parentNode.removeChild(acc);

    console.log('\n[B2] CSV 编码');
    clear();
    w.__gbk = new w.File([read('gbk.csv')], 'gbk.csv', { type: 'text/csv' });
    w.importCsvFile(w.__gbk);
    await waitFor(() => !w.eval('impBusy') && w.eval('hasCell(1,0)'), 20000);
    ok(cellOf(1, 0) === '张三', 'GBK 的 CSV 自动探测后中文正确', cellOf(1, 0));
    ok(cellOf(1, 3) === '第一季度', '第 4 列取值正确', cellOf(1, 3));
    ok(cellOf(2, 3) === '含"引号"测试', '引号转义正确', cellOf(2, 3));
    ok(cellOf(3, 3) === '跨行\n备注', '引号内换行保留', cellOf(3, 3));

    clear();
    w.__gbk2 = new w.File([read('gbk.csv')], 'gbk-as-utf8.csv', { type: 'text/csv' });
    w.importCsvFile(w.__gbk2, { encoding: 'utf-8' });
    await waitFor(() => !w.eval('impBusy') && w.eval('hasCell(1,0)'), 20000);
    ok(cellOf(1, 0) !== '张三', '强制 UTF-8 打开同一文件确实乱码（对照，证明手动指定生效）', cellOf(1, 0));

    clear();
    w.__gbk3 = new w.File([read('gbk.csv')], 'gbk-manual.csv', { type: 'text/csv' });
    w.importCsvFile(w.__gbk3, { encoding: 'gb18030' });
    await waitFor(() => !w.eval('impBusy') && w.eval('hasCell(1,0)'), 20000);
    ok(cellOf(1, 0) === '张三', '手动指定 GB18030 同样正确', cellOf(1, 0));

    console.log('\n[B3] .xlsx 导入');
    const before = w.eval('sheets.length');
    w.__xlsx = new w.File([read('real.xlsx')], 'real.xlsx');
    w.importXlsxFile(w.__xlsx);
    await waitFor(() => !w.eval('impBusy') && w.eval('sheets.length') >= before + 3, 30000);
    ok(w.eval('sheets.length') === before + 3, '每张工作表各建一个（新增 3 张）', w.eval('sheets.length') - before);
    const iSale = sheetNamed('销售数据'), iSum = sheetNamed('汇总 & 备注'), iEmpty = sheetNamed('空表');
    ok(iSale > 0 && iSum > 0 && iEmpty > 0, '三张表都建出来了', [iSale, iSum, iEmpty].join(','));
    ok(sheetCell(iSale, 1, 0) === '张三' && sheetCell(iSale, 1, 1) === '销售部', '表内文本正确',
      [sheetCell(iSale, 1, 0), sheetCell(iSale, 1, 1)].join('/'));
    ok(sheetCell(iSale, 4, 0) === '王五', '跳行后的第 5 行落到第 5 行', sheetCell(iSale, 4, 0));
    ok(sheetCell(iSum, 0, 1) === '3680', '第二张表内容正确', sheetCell(iSum, 0, 1));
    ok(w.eval('curSheet') === iSale, '导入后停在第一张导入的表', w.eval('curSheet'));

    console.log('\n[B4] 撤销回退');
    w.eval('undo()');
    await new Promise(r => setTimeout(r, 600));
    ok(w.eval('sheets.length') === before && sheetNamed('销售数据') < 0, '一次 Ctrl+Z 整体回退这次打开',
      w.eval('sheets.length'));

    console.log('\n[B5] 多表公式 / 容量 / 取消');
    w.eval(`sheets=[mkSheet('Blank')];curSheet=0;
      importWriteBook([{name:'F1',rows:[['2','=A1*2']]},{name:'F2',rows:[['3','=A1*2']]}],null);`);
    await w.recalcWorkbookAll();
    ok(w.eval('sheets[0].cells["0_1"].v') === 4 && w.eval('sheets[1].cells["0_1"].v') === 6,
      '第二张及后续工作表的同表公式也完成重算');
    const capMessage = w.eval(`(function(){try{
      const rows=Array.from({length:501},()=>Array(101).fill('x'));
      importWriteBook([{name:'oversize',rows:rows}],null);return '';
    }catch(e){return e.message}})()`);
    ok(capMessage.includes('安全上限') || capMessage.includes('截断') || capMessage.includes('列数超过'),
      '超容量明确拒绝或标记截断，而不是静默丢行丢列', capMessage);
    const beforeCancel = w.eval('sheets.length');
    w.__cancelXlsx = new w.File([read('real.xlsx')], 'cancel.xlsx');
    w.importXlsxFile(w.__cancelXlsx);
    const cancelButton = w.document.querySelector('#impCancelBtn');
    if (cancelButton) cancelButton.click();
    await waitFor(() => !w.eval('impBusy'), 30000);
    ok(w.eval('sheets.length') === beforeCancel, 'XLSX 取消后不再写入工作表', w.eval('sheets.length') - beforeCancel);

    ok(errors.length === 0, '全过程无脚本错误', errors.slice(0, 2).join(' | '));
  }

  console.log('\n=== 「打开文件」编码与 xlsx 断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：' + failed.join('；'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
