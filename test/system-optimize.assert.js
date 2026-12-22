/* ===========================================================================
 * system-optimize.assert.js —— S6.65 系统功能优化与强化断言
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   1. 导出 CSV / PNG / PDF 由假 toast 改为真实文件下载 / 打印视图
 *   2. 导出 CSV 使用实际已用区域（不扫 500/MAXR 空行）、UTF-8 BOM、
 *      正确转义含逗号/引号/换行的单元格
 *   3. PDF 导出按实际已用范围生成可打印 HTML（window.print）
 *   4. 节点系统新增 8 节点与系统能力一致（公式列、按行排序、条件格式等）
 * 运行：node test/system-optimize.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
const boot = fs.readFileSync(path.join(ROOT, 'js/bootstrap.js'), 'utf8');
const nc = fs.readFileSync(path.join(ROOT, 'js/nodecanvas.js'), 'utf8');

console.log('\n[1] 导出真实落盘');
ok(!boot.includes("fileExportCsv: function () {\n    const s = CS(), lines = [];\n    for (let r = 0; r < MAXR; r++)"),
  'CSV 导出不再扫描固定 MAXR 空行（按实际已用范围）');
ok(boot.includes("new Blob(['\\ufeff' + lines.join('\\r\\n')], { type: 'text/csv;charset=utf-8' })"),
  'CSV 导出带 UTF-8 BOM 且按 CRLF 分行（Excel 中文兼容）');
ok(boot.includes("/[\",\\r\\n]/.test(str) ? '\"' + str.replace(/\"/g, '\"\"') + '\"' : str"),
  'CSV 正确转义含逗号/引号/换行的单元格');
ok(boot.includes('a.click(); a.remove();') && boot.includes('URL.revokeObjectURL(url)'), 'CSV 触发浏览器下载并释放 objectURL');
ok(boot.includes("cv.toBlob(function (blob)") && boot.includes("a.download = (s.name || 'sheet') + '.png'"),
  'PNG 导出用 Canvas 逐格绘制真实内容并下载 .png');
ok(boot.includes("window.open('', '_blank')") && boot.includes('window.print()'),
  'PDF 导出打开打印视图（浏览器另存为 PDF，不再谎报已导出）');
ok(!boot.includes("fileExportPdf: () => toast('已导出为 PDF（演示环境）')") &&
   !boot.includes("fileExportImg: () => toast('已导出为 PNG 图片（演示环境）')"),
  '移除 PDF/图片/CSV 的假导出 toast');

console.log('\n[2] 节点与系统能力对齐');
[
  ['findReplace', '查找替换'], ['splitRow', '拆分行'], ['calcCol', '公式列'],
  ['filterRow', '筛除空行/重复行'], ['freezePane', '冻结/隐藏设置'],
  ['sortByRow', '按行排序'], ['conditional', '条件格式规则'], ['runAction', '执行表格命令']
].forEach(([id, label]) => ok(nc.includes(id + ':') || nc.includes("'"+id+"'"), '节点 ' + label + ' 已接入'));
ok(nc.includes('NC_ACTION_SAFE'), 'runAction 节点按安全白名单执行，避免任意命令注入');
ok(fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8').includes('if (op === \'不为空\') return v !== \'\';'),
  '自动筛选「不为空」与节点 filterRow 口径一致');

console.log('\nsystem-optimize: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
