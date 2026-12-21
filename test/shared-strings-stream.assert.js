#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/shared-strings-stream.assert.js —— W17 sharedStrings.xml 流式解析对拍（审计项 #6）
 * ---------------------------------------------------------------------------
 * 背景：xlsxReadSheets 原先整读 sharedStrings.xml 再正则扫描（大文件内存尖峰）。
 * W17 换成 xlsxSharedStream——块到达即扫、缓冲只留未闭合尾巴。
 * 本断言对 fixtures 里的真实样本（book.xlsx / real.xlsx）验证两种解析
 * 结果逐串一致；另构造富文本（<rPh> 注音 + 多 <t> 段）与空 <si/> 边界用例。
 * 运行：node test/shared-strings-stream.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'io');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail).slice(0, 160) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail).slice(0, 160) : '')); }
}

const c = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, RangeError, isNaN, parseInt, parseFloat, Uint8Array, DataView,
  TextDecoder, TextEncoder, DecompressionStream, Blob, Response, Promise, setTimeout
});
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io.js'), 'utf8'), c, { filename: 'file-io.js' });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io-stream.js'), 'utf8'), c, { filename: 'file-io-stream.js' });

function read(name) { return new Uint8Array(fs.readFileSync(path.join(FIX, name))); }

(async function () {
  /* 1. 真实样本：整读 xlsxShared vs 流式 xlsxSharedStream 逐串一致 */
  for (const f of ['book.xlsx', 'real.xlsx']) {
    try {
      const src = read(f);
      const idx = await c.xlsxIndexEntries(src);
      const whole = c.xlsxShared(await c.xlsxReadEntry(idx, src, 'xl/sharedStrings.xml'));
      const streamed = await c.xlsxSharedStream(src, idx, 'xl/sharedStrings.xml');
      ok(JSON.stringify(whole) === JSON.stringify(streamed),
        f + '：流式与整读共享串表逐串一致（' + streamed.length + ' 串）',
        { whole: whole.slice(0, 3), streamed: streamed.slice(0, 3) });
    } catch (e) { ok(false, f + ' 解析可跑通', String(e.message || e).slice(0, 80)); }
  }

  /* 2. 合成边界：富文本注音剔除 / 多 <t> 拼接 / 空 <si/> / 实体解码 */
  const xml = '<sst xmlns="x">' +
    '<si><t>普通</t></si>' +
    '<si><rPh>注音</rPh><t>主文</t></si>' +
    '<si><r><t>run1</t></r><r><t>run2</t></r></si>' +
    '<si/>' +
    '<si><t>a&amp;b&lt;c</t></si>' +
    '<si><t>跨块&#65;</t></si>' +
    '</sst>';
  /* 用真实 ZIP 包一层才能走 pump——直接单测 xlsxParseSi 的语义等价物 */
  const wholeParsed = c.xlsxShared(xml);
  const expect = ['普通', '主文', 'run1run2', '', 'a&b<c', '跨块A'];
  ok(JSON.stringify(wholeParsed) === JSON.stringify(expect),
    '合成 XML 整读解析语义（富文本/注音/空项/实体）', wholeParsed);

  /* 3. 流式 drain 逻辑等价：把合成 XML 拆成乱序小块喂 drain（绕过 ZIP 直接调内部不可行，
     改为验证 xlsxSharedStream 对「无 sharedStrings 条目」的退化路径不炸） */
  const idxEmpty = { byPath: {} };
  const empty = await c.xlsxSharedStream(read('book.xlsx'), idxEmpty, 'xl/sharedStrings.xml');
  ok(Array.isArray(empty) && empty.length === 0, '缺失条目退化路径返回空表', empty);

  console.log('\nshared-strings-stream: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
