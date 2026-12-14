#!/usr/bin/env node
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, TextDecoder, ACTIONS: {}, document: { getElementById: () => ({ classList: { toggle() {} }, addEventListener() {} }), addEventListener() {} } });
for (const f of ['model.js', 'formula.js', 'history.js', 'stream-import.js', 'backend.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
(async () => {
  const file = {
    size: 11,
    slice(a, b) { return { text: async () => 'abcdefghijk'.slice(a, b) }; }
  };
  ctx.file = file;
  const chunks = await vm.runInContext('beFileChunks(file, 4)', ctx);
  assert.strictEqual(JSON.stringify(chunks), JSON.stringify(['abcd', 'efgh', 'ijk']));
  console.log('  ✓ Blob.slice 按 4 字节分块并保持文本顺序');
  const streamed = await vm.runInContext(`(async function(){
    const out=[];
    for await (const part of beFileChunkStream(file, 4, 'abcd', 4)) out.push(part);
    return out;
  })()`, ctx);
  assert.strictEqual(JSON.stringify(streamed), JSON.stringify(['abcd', 'efgh', 'ijk']));
  console.log('  ✓ 异步 Blob 分块流支持首块预读后续传');
  ctx.outSheets = [];
  ctx.jsonText = { chunks: ['{"sheets":[{"name":"S","cells":{"0_0":{"v":"流式","f":"","s":null,"cmt":"","err":null,"link":""}}}],"cur":0}'] };
  await vm.runInContext(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;
    await importJsonTextStream(jsonText, function(sh){ outSheets.push(sh); });
  })()`, ctx);
  assert.strictEqual(ctx.outSheets.length, 1);
  assert.strictEqual(ctx.outSheets[0].cells.length, 1);
  assert.strictEqual(ctx.outSheets[0].cells[0].cell.v, '流式');
  console.log('  ✓ JSON 分块解析可直接用于工作表恢复');
  ctx.renderGrid = function(){};
  ctx.syncFxBar = function(){};
  ctx.autoSaveHint = function(){};
  ctx.csvFile = { size: 8, slice(a, b) { return { text: async () => 'a,b\n1,2\n'.slice(a, b) }; } };
  const csvResult = await vm.runInContext(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;
    return await beImportCsvStream({chunks:beFileChunkStream(csvFile, 3)}, {});
  })()`, ctx);
  assert.strictEqual(csvResult.rows, 2);
  assert.strictEqual(vm.runInContext('getCell(1, 1).v', ctx), '2');
  console.log('  ✓ 原生 csvScanner 支持异步文件分块回退');
  const unicodeBytes = Buffer.from('a,🙂\n', 'utf8');
  ctx.utf8File = { size: unicodeBytes.length, slice(a, b) {
    const part = unicodeBytes.subarray(a, b);
    return { arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
  } };
  const decoded = await vm.runInContext(`(async function(){
    let out='';
    for await (const part of beFileChunkStream(utf8File, 2)) out += part;
    return out;
  })()`, ctx);
  assert.strictEqual(decoded, 'a,🙂\n');
  console.log('  ✓ UTF-8 多字节字符跨 Blob 块不损坏');
  console.log('\n=== 流式导入后端断言汇总 ===');
  console.log('PASS 5 / FAIL 0');
})().catch(e => { console.error(e); process.exit(1); });
