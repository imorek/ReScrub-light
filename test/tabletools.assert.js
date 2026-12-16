#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/tabletools.assert.js —— 表格拆分 / 合并专项断言
 * ---------------------------------------------------------------------------
 * A 纯数据层（vm，不依赖 DOM）：表头行数自动检测、名称清洗与去重、区域解析、
 *   按列值 / 按行数拆分、多表纵向合并、CSV 生成与回读、CRC-32、ZIP 打包回读。
 * B 真实界面（jsdom）：打开「工具 → 拆分表格 / 合并表格」对话框，走对话框
 *   底部按钮的真实处理函数，验证新建工作表的名称与内容、表头重复、来源列、
 *   撤销可回退、预览渲染。
 * 运行：node test/tabletools.assert.js
 * 依赖：jsdom（装在同级或 _verify/node_modules 下；不可用时 B 部分明确跳过，不判失败）
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const bad = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; bad.push(name); console.log('  \u2717 ' + name + (actual !== undefined ? ' → ' + JSON.stringify(actual) : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hostBlob = typeof Blob === 'function' ? Blob : null;

/* ========================== A. 纯数据层 ========================== */
function context() {
  const c = vm.createContext({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, isNaN, isFinite, parseInt, parseFloat, Symbol, Promise,
    TextEncoder, TextDecoder, Blob: hostBlob, Response,
    CompressionStream: typeof CompressionStream === 'function' ? CompressionStream : undefined,
    DecompressionStream: typeof DecompressionStream === 'function' ? DecompressionStream : undefined,
    window: {}
  });
  const model = fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8')
    .replace('let MAXR = 500;', 'let MAXR = 2000;');
  vm.runInContext(model, c, { filename: 'model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io.js'), 'utf8'), c, { filename: 'file-io.js' });
  vm.runInContext('var DIALOGS={},ACTIONS={},MENUS={};', c);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/tabletools.js'), 'utf8'), c, { filename: 'tabletools.js' });
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', c);
  return c;
}
const run = (c, src) => vm.runInContext(src, c, { filename: 'assert(vm)' });
const plain = x => JSON.parse(JSON.stringify(x));

console.log('\n[A] 纯数据层');

/* --- A1 数字文本识别 ------------------------------------------------------ */
{
  const c = context();
  const cases = [
    ['12', true], ['1,234', true], ['12%', true], ['\u00a55', true], ['(123)', true],
    ['1e3', true], ['-3.5', true], ['.5', true], ['abc', false], ['', false],
    ['2024-01-01', false], ['12abc', false], ['A1', false]
  ];
  let good = true, first = '';
  cases.forEach(function (p) {
    const got = run(c, 'ttIsNumericText(' + JSON.stringify(p[0]) + ')');
    if (got !== p[1]) { good = false; if (!first) first = p[0] + '→' + got; }
  });
  ok(good, 'ttIsNumericText：' + cases.length + ' 个样本全部符合预期', first);
}

/* --- A2 表头行数自动检测 -------------------------------------------------- */
{
  const c = context();
  const T = rows => JSON.stringify(rows);
  const cases = [
    [[['名称', '数量'], ['甲', 1], ['乙', 2]], 1, '首行文本 + 次行数字 → 1 行表头'],
    [[['甲', 1], ['乙', 2]], 0, '首行即数字 → 0 行表头'],
    [[['名称', '负责人'], ['甲', '张三'], ['乙', '李四']], 1, '整表文本 → 退化为 1 行表头'],
    [[['A', 'B'], ['备注', '说明'], ['甲', 1]], 2, '前两行均为文本 → 2 行表头'],
    [[['名称', '数量'], ['', ''], ['甲', 1]], 1, '空行不参与判定'],
    [[], 1, '空表 → 1'],
    [[['日期'], ['2024-01-01']], 1, '日期列不被当作数字']
  ];
  let good = true, first = '';
  cases.forEach(function (p) {
    const got = run(c, 'ttDetectHeaderRows(' + T(p[0]) + ')');
    if (got !== p[1]) { good = false; if (!first) first = p[2] + '→' + got; }
  });
  ok(good, 'ttDetectHeaderRows：' + cases.length + ' 个场景全部符合预期', first);
}

/* --- A3 名称清洗与去重 ---------------------------------------------------- */
{
  const c = context();
  ok(run(c, 'ttCleanName("a/b:c*d?e")') === 'a_b_c_d_e', 'ttCleanName 替换非法字符', run(c, 'ttCleanName("a/b:c*d?e")'));
  ok(run(c, 'ttCleanName("   ")') === '未命名', 'ttCleanName 空白 → 未命名', run(c, 'ttCleanName("   ")'));
  ok(run(c, 'ttCleanName("x".repeat(60)).length') === 31, 'ttCleanName 截断到 31 字符', run(c, 'ttCleanName("x".repeat(60)).length'));
  ok(run(c, '(function(){var u=Object.create(null);return [ttUniqueName("华东",u),ttUniqueName("华东",u),ttUniqueName("华东",u)].join("|");})()') === '华东|华东(2)|华东(3)',
    'ttUniqueName 冲突时依次加序号', run(c, '(function(){var u=Object.create(null);return [ttUniqueName("华东",u),ttUniqueName("华东",u),ttUniqueName("华东",u)].join("|");})()'));
  ok(run(c, '(function(){var u=Object.create(null);return ttUniqueName("0123456789012345678901234567890",u,31).length;})()') === 31,
    'ttUniqueName 生成长名也不超过上限', run(c, '(function(){var u=Object.create(null);return ttUniqueName("0123456789012345678901234567890",u,31).length;})()'));
}

/* --- A4 区域解析 ---------------------------------------------------------- */
{
  const c = context();
  ok(JSON.stringify(run(c, 'ttParseRange("A1")')) === JSON.stringify({ r1: 0, c1: 0, r2: 0, c2: 0 }), 'ttParseRange A1', run(c, 'JSON.stringify(ttParseRange("A1"))'));
  ok(JSON.stringify(run(c, 'ttParseRange("B2:D5")')) === JSON.stringify({ r1: 1, c1: 1, r2: 4, c2: 3 }), 'ttParseRange B2:D5', run(c, 'JSON.stringify(ttParseRange("B2:D5"))'));
  ok(run(c, 'JSON.stringify(ttParseRange("$A$1:$C$3"))') === JSON.stringify({ r1: 0, c1: 0, r2: 2, c2: 2 }), 'ttParseRange 允许 $ 符号', run(c, 'JSON.stringify(ttParseRange("$A$1:$C$3"))'));
  ok(run(c, 'ttParseRange("abc")') === null, 'ttParseRange 非法输入 → null');
  ok(JSON.stringify(run(c, 'ttParseRange("D5:B2")')) === JSON.stringify({ r1: 1, c1: 1, r2: 4, c2: 3 }), 'ttParseRange 反向区域自动归一', run(c, 'JSON.stringify(ttParseRange("D5:B2"))'));
}

/* --- A5 按列值拆分 -------------------------------------------------------- */
{
  const c = context();
  run(c, 'var __rows=[["地区","金额"],["华东",10],["华北",20],["华东",30]];');
  const parts = plain(run(c, 'ttSplitByColumn(__rows,0,{headerRows:1})'));
  ok(parts.length === 2, '按列值拆分：得到 2 份', parts.length);
  ok(parts[0].label === '华东' && parts[1].label === '华北', '拆分顺序按值首次出现', [parts[0].label, parts[1].label]);
  ok(parts[0].rows.length === 3 && parts[0].rows[0][0] === '地区', '每份都带表头行', JSON.stringify(parts[0].rows));
  ok(parts[0].rows[1][1] === 10 && parts[0].rows[2][1] === 30, '华东份内容正确', JSON.stringify(parts[0].rows));
  ok(parts[1].rows.length === 2, '华北份行数正确', parts[1].rows.length);
  run(c, 'var __rows2=[["地区"],[""],["华东"]];');
  const p2 = plain(run(c, 'ttSplitByColumn(__rows2,0,{headerRows:1})'));
  ok(p2.some(x => x.label === '（空白）'), '空值归入「（空白）」组', p2.map(x => x.label));
  const p3 = plain(run(c, 'ttSplitByColumn(__rows,0,{headerRows:1,headerRowsExtra:0})'));
  ok(p3.length === 2, '忽略未知选项', p3.length);
}

/* --- A6 按行数拆分 -------------------------------------------------------- */
{
  const c = context();
  run(c, 'var __r=[["h"],["1"],["2"],["3"],["4"],["5"]];');
  const parts = plain(run(c, 'ttSplitByRows(__r,2,{headerRows:1})'));
  ok(parts.length === 3, '5 行数据每 2 行一份 → 3 份', parts.length);
  ok(parts[0].rows.length === 3 && parts[0].rows[0][0] === 'h', '每份带表头（2 数据行 + 1 表头）', JSON.stringify(parts[0].rows));
  ok(parts[2].rows.length === 2, '末份只 1 行数据 + 表头', JSON.stringify(parts[2].rows));
  ok(plain(run(c, 'ttSplitByRows(__r,0,{headerRows:1})')).length === 5, '每份行数非法时按 1 行处理', plain(run(c, 'ttSplitByRows(__r,0,{headerRows:1})')).length);
  ok(plain(run(c, 'ttSplitByRows([["h"]],10,{headerRows:1})')).length === 1, '没有数据行也产出 1 份（仅表头）');
}

/* --- A7 多表合并 ---------------------------------------------------------- */
{
  const c = context();
  run(c, 'var __t=[{name:"一月",rows:[["地区","金额"],["华东",10]]},{name:"二月",rows:[["地区","金额"],["华北",20],["华南",30]]}];');
  const m1 = plain(run(c, 'ttMergeTables(__t,{headerRows:1,sourceColumn:true})'));
  ok(m1.length === 4, '合并后 = 表头 1 行 + 数据 3 行', m1.length);
  ok(JSON.stringify(m1[0]) === JSON.stringify(['地区', '金额', '来源']), '表头取第一张表并在末尾补「来源」列', JSON.stringify(m1[0]));
  ok(m1[1][2] === '一月' && m1[2][2] === '二月' && m1[3][2] === '二月', '来源列标注正确', JSON.stringify(m1.slice(1)));
  const m2 = plain(run(c, 'ttMergeTables(__t,{headerRows:0,sourceColumn:false})'));
  ok(m2.length === 5, '表头 0 行且不加来源列 → 全部行原样追加', m2.length);
  const m3 = plain(run(c, 'ttMergeTables(__t,{headerRows:1,sourceColumn:false})'));
  ok(JSON.stringify(m3[2]) === JSON.stringify(['华北', 20]), '列宽不足的行补齐到最宽', JSON.stringify(m3[2]));
}

/* --- A8 CSV 生成与回读 ---------------------------------------------------- */
{
  const c = context();
  const txt = run(c, 'ttCsvText([["a","b,c","d\\"e"],["多行\\n内容",1,null]])');
  ok(txt.charCodeAt(0) === 0xFEFF, 'CSV 以 UTF-8 BOM 开头');
  ok(txt.indexOf('"b,c"') >= 0, '含逗号的字段加引号');
  ok(txt.indexOf('"d""e"') >= 0, '字段内引号转义为两个引号');
  ok(txt.indexOf('"多行\n内容"') >= 0, '字段内换行加引号');
  ok(txt.indexOf('\r\n') > 0, '使用 CRLF 换行');
  const back = plain(run(c, 'ttParseDelimited(ttCsvText([["a","b,c","d\\"e"],["多行\\n内容","1",""]]))'));
  ok(back.length === 2, '回读行数一致', back.length);
  ok(back[0][1] === 'b,c' && back[0][2] === 'd"e', '回读含逗号/引号的字段正确', JSON.stringify(back[0]));
  ok(back[1][0] === '多行\n内容', '回读含换行的字段正确', JSON.stringify(back[1][0]));
  const tail = plain(run(c, 'ttParseDelimited("a,b\\r\\n\\r\\n")'));
  ok(tail.length === 1, '末尾空白行被丢弃', JSON.stringify(tail));
}

/* --- A9 CRC-32 ------------------------------------------------------------ */
{
  const c = context();
  c.__abc = new TextEncoder().encode('123456789');
  const crc = run(c, 'ttCrc32(__abc)');
  ok(crc === 0xCBF43926, 'CRC-32("123456789") = 0xCBF43926', '0x' + crc.toString(16));
}

/* --- A10 ZIP 打包并回读 --------------------------------------------------- */
(async function () {
  const c = context();
  const files = [
    { name: '华东.csv', text: '\ufeff地区,金额\r\n华东,10\r\n' },
    { name: '华北.csv', text: '\ufeff地区,金额\r\n华北,20\r\n' }
  ];
  c.__files = files;
  const blob = await run(c, 'ttZip(__files)');
  ok(hostBlob && blob instanceof hostBlob, 'ttZip 返回 Blob', String(blob && blob.constructor && blob.constructor.name));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  ok(bytes[0] === 0x50 && bytes[1] === 0x4b, 'ZIP 以 PK 魔数开头', bytes[0].toString(16) + bytes[1].toString(16));
  const unzip = vm.runInContext('xlsxUnzip', c);
  const got = await unzip(bytes);
  /* 解码器会丢掉 UTF-8 BOM，因此比对时同样去掉 BOM 再比 */
  const stripBom = s => s.replace(/^\ufeff/, '');
  ok(got['华东.csv'] === stripBom(files[0].text), 'ZIP 回读：华东.csv 内容逐字节一致', got['华东.csv'] === files[0].text);
  ok(got['华北.csv'] === stripBom(files[1].text), 'ZIP 回读：华北.csv 内容逐字节一致', got['华北.csv'] === files[1].text);
  ok(Object.keys(got).length === 2, 'ZIP 条目数为 2', Object.keys(got).length);
  ok(run(c, '(function(){var b=ttCrc32(new TextEncoder().encode("123456789"));return b===0xCBF43926;})()') === true,
    'ZIP 用的 CRC-32 与标准一致');

  /* --- A11 store 读取：已用区域与显示值矩阵 -------------------------------- */
  const c2 = context();
  run(c2, 'var st=CS()._store;');
  run(c2, 'st.writeV(0,0,"地区");st.writeV(0,1,"金额");st.writeV(1,0,"华东");st.writeV(1,1,10);st.writeV(3,2,"尾");');
  const box = plain(run(c2, 'ttUsedBounds(CS()._store)'));
  ok(box.r2 === 3 && box.c2 === 2, 'ttUsedBounds 覆盖到最远的行列', JSON.stringify(box));
  const mtx = plain(run(c2, 'ttReadMatrix(CS()._store,0,0,1,1)'));
  ok(JSON.stringify(mtx) === JSON.stringify([['地区', '金额'], ['华东', '10']]), 'ttReadMatrix 读出字符串矩阵', JSON.stringify(mtx));
  run(c2, 'var e=ensureCell(2,0);e.f="=1+1";e.v=2;');
  ok(plain(run(c2, 'ttReadMatrix(CS()._store,2,0,2,0)'))[0][0] === '2', '公式格取缓存值参与拆分');
  ok(run(c2, 'ttUsedBounds(mkSheet("空")._store)') === null, '空表 → ttUsedBounds 返回 null');

  /* ========================== B. 真实界面 ========================== */
  console.log('\n[B] 真实界面（jsdom）');
  let jsdom = null;
  ['jsdom', path.join(__dirname, 'node_modules', 'jsdom'), path.join(ROOT, '..', '_verify', 'node_modules', 'jsdom')]
    .forEach(function (p) { if (!jsdom) { try { jsdom = require(p); } catch (e) { /* 继续找 */ } } });
  if (!jsdom) {
    console.log('  - 未安装 jsdom，B 部分跳过（不判失败）');
  } else {
    await runJsdom(jsdom);
  }

  console.log('\n=== 表格拆分 / 合并断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (bad.length) console.log('失败项：' + bad.join('；'));
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.error('断言脚本自身出错：', e && e.stack ? e.stack : e);
  process.exit(1);
});

/* ========================== B. jsdom 集成 ========================== */
async function runJsdom(jsdom) {
  const { JSDOM, VirtualConsole } = jsdom;
  const vc = new VirtualConsole();
  const errs = [];
  vc.on('jsdomError', e => errs.push(String(e && e.message ? e.message : e)));
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc
  });
  const w = dom.window;
  await new Promise(resolve => {
    if (w.document.readyState === 'complete') setTimeout(resolve, 900);
    else w.addEventListener('load', () => setTimeout(resolve, 900));
  });
  ok(!!w.__rsReady, '界面加载自检通过（window.__rsReady）', String(w.__rsReady));
  ok(w.eval('typeof DIALOGS.splitTableDlg==="object" && typeof DIALOGS.mergeTableDlg==="object"') === true, '拆分/合并对话框已注册');
  ok(w.eval('typeof ACTIONS.splitTable==="function" && typeof ACTIONS.mergeTable==="function"') === true, '拆分/合并动作已注册');
  ok(w.eval('!!MENUS.mSplitTable && !!MENUS.mMergeTable') === true, '拆分/合并菜单已注册');
  const footFn = name => w.eval('DIALOGS.' + name + '.foot[1].fn');
  const rb = w.eval('(function(){try{return renderRibbon("tool").indexOf("拆分表格")>=0 && renderRibbon("tool").indexOf("合并表格")>=0;}catch(e){return "ERR "+e.message;}})()');
  ok(rb === true, '工具选项卡功能区含「拆分表格 / 合并表格」按钮', String(rb));

  /* 造一份数据：表头 1 行 + 5 行数据，A 列是可分组的地区 */
  const setup = function () {
    return 'sheets=[mkSheet("数据")];curSheet=0;undoStack.length=0;redoStack.length=0;baseStruct=null;baseSheets="";dirtyKeys=null;' +
      'var rows=[["地区","金额","备注"],["华东",10,"甲"],["华北",20,"乙"],["华东",30,"丙"],["华北",40,"丁"],["华南",50,"戊"]];' +
      'for(var i=0;i<rows.length;i++)for(var j=0;j<rows[i].length;j++){var ct=ensureCell(i,j);ct.v=rows[i][j];}' +
      'layout();renderGrid();"ok"';
  };
  const cell = (s, r, c) => w.eval('(function(){var x=getCell(' + r + ',' + c + ');return x&&x.v!=null?String(x.v):"";})()');

  /* --- B1 对话框：拆分（按列值） -------------------------------------- */
  w.eval(setup());
  let dlg = w.openDialog('splitTableDlg');
  ok(!!dlg, '打开拆分对话框');
  ok(!!dlg.querySelector('#stHMode') && !!dlg.querySelector('#stPreviewBtn'), '拆分对话框含表头行数与预览控件');
  const tipOnOpen = dlg.querySelector('#stHTip').textContent;
  ok(/检测结果：1 行/.test(tipOnOpen), '自动检测表头为 1 行', tipOnOpen);
  /* 预览按钮：内容应为 3 份（华东/华北/华南） */
  dlg.querySelector('#stPreviewBtn').click();
  const pv = dlg.querySelector('#stPreview').textContent;
  ok(/共\s*3\s*份/.test(pv), '预览显示拆分为 3 份', pv.replace(/\s+/g, ' ').slice(0, 80));
  /* 切到「自定义 2 行」再切回自动，检验联动 */
  dlg.querySelector('#stHMode').value = 'custom';
  dlg.querySelector('#stHMode').dispatchEvent(new w.Event('change'));
  ok(dlg.querySelector('#stHN').disabled === false, '切到「自定义」后行数输入框启用');
  dlg.querySelector('#stHMode').value = 'auto';
  dlg.querySelector('#stHMode').dispatchEvent(new w.Event('change'));
  ok(dlg.querySelector('#stHN').disabled === true, '切回「自动检测」后行数输入框禁用');
  /* 走真实按钮处理函数 */
  dlg.querySelector('#stRange').value = 'A1:C6';
  footFn("splitTableDlg")(dlg);
  await sleep(400);
  w.closeDialog(dlg.parentNode);   /* 与真实点击一致：按钮执行后关闭对话框，避免重复 ID */
  const names1 = w.eval('sheets.map(function(s){return s.name;}).join("|")');
  ok(names1 === '数据|华东|华北|华南', '按列值拆分新建 3 张工作表（名称取列值）', names1);
  ok(w.eval('curSheet') === 1, '拆分后切到第一张结果表', String(w.eval('curSheet')));
  ok(cell(null, 0, 0) === '地区' && cell(null, 0, 1) === '金额', '结果表保留了表头行', cell(null, 0, 0) + '/' + cell(null, 0, 1));
  ok(cell(null, 1, 0) === '华东' && cell(null, 1, 1) === '10' && cell(null, 2, 1) === '30', '华东份内容与顺序正确', [cell(null, 1, 0), cell(null, 1, 1), cell(null, 2, 1)].join(','));
  ok(w.eval('(function(){var c=getCell(1,1);return c?!!c.f:false;})()') === false, '搬运的是值而非公式', String(w.eval('(function(){var c=getCell(1,1);return c?!!c.f:false;})()')));
  /* 撤销：新建的工作表应一并回退 */
  w.eval('undo()');
  await sleep(60);
  ok(w.eval('sheets.map(function(s){return s.name;}).join("|")') === '数据', '撤销后回到拆分前的单表', w.eval('sheets.map(function(s){return s.name;}).join("|")'));

  /* --- B2 对话框：拆分（按固定行数，每 2 行） ------------------------- */
  w.eval(setup());
  dlg = w.openDialog('splitTableDlg');
  dlg.querySelector('#stRange').value = 'A1:C6';
  dlg.querySelector('input[name="stMode"][value="rows"]').checked = true;
  dlg.querySelector('input[name="stMode"][value="rows"]').dispatchEvent(new w.Event('change'));
  ok(dlg.querySelector('#stEveryRow').style.display !== 'none' && dlg.querySelector('#stColRow').style.display === 'none',
    '切到「按固定行数」后隐藏列选择、显示行数输入');
  dlg.querySelector('#stEvery').value = '2';
  footFn("splitTableDlg")(dlg);
  await sleep(400);
  w.closeDialog(dlg.parentNode);
  const names2 = w.eval('sheets.map(function(s){return s.name;}).join("|")');
  ok(names2 === '数据|1|2|3', '按固定行数拆分得到 3 张表（名称取序号）', names2);
  ok(w.eval('CS()._store.maxr') >= 500, '结果表可用（store 已建立）');

  /* --- B3 对话框：合并（当前簿工作表 + 来源列） ----------------------- */
  w.eval(setup());
  w.eval('sheets.push(mkSheet("补充"));curSheet=1;var r2=[["地区","金额","备注"],["西北",60,"己"]];' +
    'for(var i=0;i<r2.length;i++)for(var j=0;j<r2[i].length;j++){var ct=ensureCell(i,j);ct.v=r2[i][j];}layout();renderGrid();curSheet=0;"ok"');
  dlg = w.openDialog('mergeTableDlg');
  ok(!!dlg.querySelector('#mgSrcCol') && !!dlg.querySelector('input.mkSheet'), '合并对话框含工作表勾选与来源列选项');
  const picks = Array.prototype.slice.call(dlg.querySelectorAll('input.mkSheet'));
  ok(picks.length === 2, '列出当前簿的 2 张工作表', String(picks.length));
  picks.forEach(function (p) { p.checked = true; });
  dlg.querySelector('#mgSrcCol').checked = true;
  dlg.querySelector('#mgOut').value = '合并结果';
  dlg.querySelector('#mgPreviewBtn').click();
  await sleep(300);
  const mpv = dlg.querySelector('#mgPreview').textContent;
  ok(/合计\s*7\s*行/.test(mpv) && /含「来源」列/.test(mpv), '预览显示 7 行且含来源列（1 表头 + 5 + 1）', mpv.replace(/\s+/g, ' ').slice(0, 90));
  footFn("mergeTableDlg")(dlg);
  await sleep(400);
  w.closeDialog(dlg.parentNode);
  const names3 = w.eval('sheets.map(function(s){return s.name;}).join("|")');
  ok(names3 === '数据|补充|合并结果', '合并生成新工作表「合并结果」', names3);
  ok(cell(null, 0, 0) === '地区' && cell(null, 0, 3) === '来源', '合并表头沿用第一张表并补来源列', cell(null, 0, 0) + '/' + cell(null, 0, 3));
  ok(cell(null, 1, 3) === '数据' && cell(null, 6, 3) === '补充', '来源列标注出自哪张表', cell(null, 1, 3) + '/' + cell(null, 6, 3));
  ok(cell(null, 1, 0) === '华东' && cell(null, 6, 0) === '西北', '两张表的数据按顺序追加', cell(null, 1, 0) + '...' + cell(null, 6, 0));
  ok(w.eval('(function(){var n=0;for(var r=0;r<12;r++){var x=getCell(r,0);if(x&&x.v==="地区")n++;}return n;})()') === 1, '被合并表的表头没有被重复写入');

  /* --- B4 对话框：合并（0 行表头 + 不勾选来源列） --------------------- */
  w.eval(setup());
  dlg = w.openDialog('mergeTableDlg');
  dlg.querySelector('#mgHMode').value = 'custom';
  dlg.querySelector('#mgHMode').dispatchEvent(new w.Event('change'));
  dlg.querySelector('#mgHN').value = '0';
  footFn("mergeTableDlg")(dlg);
  await sleep(300);
  w.closeDialog(dlg.parentNode);
  ok(w.eval('sheets.map(function(s){return s.name;}).join("|")') === '数据|合并结果', '0 行表头合并生成 1 张新表', w.eval('sheets.map(function(s){return s.name;}).join("|")'));
  ok(cell(null, 0, 0) === '地区', '0 行表头时首行原样保留', cell(null, 0, 0));
  ok(cell(null, 0, 3) === '' || cell(null, 0, 3) === undefined, '不勾来源列时不写来源值', String(cell(null, 0, 3)));

  /* --- B5 异常路径：拆分列不在所选区域内 / 区域越界 ------------------- */
  w.eval(setup());
  dlg = w.openDialog('splitTableDlg');
  dlg.querySelector('input[name="stMode"][value="col"]').checked = true;
  dlg.querySelector('input[name="stMode"][value="col"]').dispatchEvent(new w.Event('change'));
  dlg.querySelector('#stRange').value = 'A1:A6';
  dlg.querySelector('#stCol').value = '1';                 /* B 列不在 A1:A6 内 */
  footFn("splitTableDlg")(dlg);
  await sleep(300);
  w.closeDialog(dlg.parentNode);
  ok(w.eval('sheets.length') === 1, '拆分列超出区域时不产生新表', String(w.eval('sheets.length')));
  w.eval(setup());
  dlg = w.openDialog('splitTableDlg');
  dlg.querySelector('#stRange').value = 'ZZ9999';
  const keep = footFn("splitTableDlg")(dlg);
  ok(keep === false, '区域越界时按钮处理函数返回 false（不关对话框）', String(keep));
  dlg.querySelector('#stRange').value = '啊';
  ok(footFn("splitTableDlg")(dlg) === false, '区域格式非法时按钮处理函数返回 false');
  w.closeDialog(dlg.parentNode);   /* 异常路径有意保留对话框，这里按用户操作关掉，避免下一个对话框出现重复 ID */

  ok(errs.length === 0, '过程中没有未捕获的界面错误', errs.slice(0, 2).join(' | '));

  /* --- B6 对话框：合并（外部文件） ------------------------------------ */
  w.eval(setup());
  dlg = w.openDialog('mergeTableDlg');
  dlg.querySelector('input[name="mgSrc"][value="files"]').checked = true;
  dlg.querySelector('input[name="mgSrc"][value="files"]').dispatchEvent(new w.Event('change'));
  ok(dlg.querySelector('#mgFilePanel').style.display !== 'none' && dlg.querySelector('#mgSheetPanel').style.display === 'none',
    '切到「外部文件」后显示文件选择面板、隐藏工作表列表');
  const f1 = new w.File(['\ufeff地区,金额\r\n华东,10\r\n'], 'one.csv', { type: 'text/csv' });
  const f2 = new w.File(['地区,金额\r\n华北,20\r\n华南,30\r\n'], 'two.csv', { type: 'text/csv' });
  const inp = dlg.querySelector('#mgFiles');
  Object.defineProperty(inp, 'files', { value: [f1, f2], configurable: true });
  inp.dispatchEvent(new w.Event('change'));
  await sleep(600);
  const got6 = (dlg.__ttFiles || []).length;
  ok(got6 === 2, '读取 2 个外部 CSV 文件', String(got6));
  ok(/已读取 2 个文件/.test(dlg.querySelector('#mgFileTip').textContent), '文件读取后给出合计提示', dlg.querySelector('#mgFileTip').textContent.slice(0, 70));
  dlg.querySelector('#mgSrcCol').checked = true;
  dlg.querySelector('#mgOut').value = '文件合并';
  footFn("mergeTableDlg")(dlg);
  await sleep(500);
  ok(w.eval('sheets.map(function(s){return s.name;}).join("|")') === '数据|文件合并', '外部文件合并生成新表', w.eval('sheets.map(function(s){return s.name;}).join("|")'));
  ok(cell(null, 0, 2) === '来源' && cell(null, 1, 2) === 'one.csv' && cell(null, 2, 2) === 'two.csv',
    '来源列标注文件原名', [cell(null, 0, 2), cell(null, 1, 2), cell(null, 2, 2)].join('/'));
  ok(cell(null, 1, 0) === '华东' && cell(null, 2, 0) === '华北' && cell(null, 3, 0) === '华南',
    '两个文件的表头只保留一次、数据按文件顺序追加', [cell(null, 1, 0), cell(null, 2, 0), cell(null, 3, 0)].join(','));

  /* GBK 编码文件：显式指定编码后应正确解码 */
  const gbk = new w.File([new Uint8Array([0xD6, 0xD0, 0x2C, 0x31, 0x0D, 0x0A])], 'gbk.csv', { type: 'text/csv' });
  const gr = await w.ttReadFileRows(gbk, 'gbk');
  ok(gr.rows.length === 1 && gr.rows[0][0] === '中' && gr.rows[0][1] === '1', '外部文件按 GBK 显式解码正确', JSON.stringify(gr.rows));

  /* --- B7 拆分去向：导出多个 CSV（打包 zip） -------------------------- */
  w.eval(setup());
  w.eval('window.__dl=null;window.__origDl=ttDownloadBlob;ttDownloadBlob=function(b,f){window.__dl={blob:b,name:f};};');
  dlg = w.openDialog('splitTableDlg');
  dlg.querySelector('input[name="stMode"][value="col"]').checked = true;
  dlg.querySelector('input[name="stMode"][value="col"]').dispatchEvent(new w.Event('change'));
  dlg.querySelector('#stRange').value = 'A1:C6';
  dlg.querySelector('input[name="stDest"][value="csv"]').checked = true;
  footFn("splitTableDlg")(dlg);
  await sleep(600);
  w.closeDialog(dlg.parentNode);
  const dl = w.__dl;
  ok(!!dl && /\.zip$/.test(dl.name), '导出得到一个 zip 文件', dl ? dl.name : 'null');
  ok(w.eval('sheets.length') === 1, '导出为 CSV 时不改动当前工作簿', String(w.eval('sheets.length')));
  if (dl && dl.blob) {
    const bytes7 = new Uint8Array(await dl.blob.arrayBuffer());
    const got7 = await w.xlsxUnzip(bytes7);
    const keys7 = Object.keys(got7).sort();
    ok(JSON.stringify(keys7) === JSON.stringify(['华东.csv', '华北.csv', '华南.csv'].sort()), 'zip 内含 3 个按列值命名的 CSV', keys7.join(','));
    ok(/^地区,金额,备注/.test(got7['华东.csv'].replace(/^\ufeff/, '')), 'CSV 首行为表头', got7['华东.csv'].split('\r\n')[0]);
    ok(got7['华东.csv'].split('\r\n').filter(Boolean).length === 3, '华东.csv 为 1 行表头 + 2 行数据', got7['华东.csv'].split('\r\n').filter(Boolean).length);
  }
  w.eval('ttDownloadBlob=window.__origDl;');

  w.close();
}
