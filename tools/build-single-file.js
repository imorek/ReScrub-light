#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * tools/build-single-file.js —— S7 单文件版生成脚本（F7）
 * ---------------------------------------------------------------------------
 * 背景：单文件版此前靠手工双源拼接（index.html + js/*.js + css/*.css），
 * 易漏序、易漂移。本脚本从工程版确定性生成 ReScrub-light.html：
 *   - <link rel="stylesheet"> → 内嵌 <style>（按出现序，段首带「===== css/xxx.css =====」标记）
 *   - <script src="js/*.js"> → 内嵌 <script>（严格按 index.html 加载序——
 *     加载序即依赖图，见 commands.js 顶部 S4 依赖声明）
 *   - vendors/*.js（echarts 等大件）默认一并内嵌（双击即用）；--external-vendors 可保留外链
 * 用法：node tools/build-single-file.js [--out PATH] [--external-vendors]
 * 断言：test/single-file-build.assert.js 验证重新生成逐字节一致。
 * =========================================================================== */
const fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
/* 默认内嵌 vendors（单文件版必须双击即用、完全自包含——singlefile-sync 断言口径）；
   --external-vendors 可保留外链减小体积（仅供分发时附带 vendors/ 目录的场景）。 */
const embedVendors = !args.includes('--external-vendors');
const outIdx = args.indexOf('--out');
/* 默认输出到工程版旁（上级目录）——与 test/singlefile-sync.assert.js 的取用路径一致；
   产物不入库（见 .gitignore），随时可再生成。 */
const OUT = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : path.join(ROOT, '..', 'ReScrub-light.html');

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/* 1. CSS 内嵌 */
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => {
  const p = path.join(ROOT, href);
  if (!fs.existsSync(p)) { console.error('构建中止：缺失样式 ' + href); process.exit(1); }
  return '<style>\n/* ===== ' + href + ' ===== */\n' + fs.readFileSync(p, 'utf8') + '\n</style>';
});

/* 2. js 内嵌（严格按出现序） */
const scripts = [];
html = html.replace(/<script src="([^"]+)"[^>]*><\/script>/g, (m, src) => {
  scripts.push(src);
  if (/^vendors\//.test(src) && !embedVendors) return m; /* 大件保留外链 */
  const p = path.join(ROOT, src);
  if (!fs.existsSync(p)) { console.error('构建中止：缺失脚本 ' + src); process.exit(1); }
  return '<script>\n/* ===== ' + src + ' ===== */\n' + fs.readFileSync(p, 'utf8') + '\n</script>';
});

/* 3. 头部注释：构建溯源（可审计「这个单文件版来自哪个 commit 的工程版」） */
const banner = [
  '<!--',
  '  ReScrub-light 单文件版 —— 由 tools/build-single-file.js 自动生成，请勿手工编辑。',
  '  生成时间(UTC)：' + new Date().toISOString().slice(0, 10),
  '  内嵌脚本（按 index.html 加载序）：' + scripts.join(', '),
  '  重新生成：node tools/build-single-file.js',
  '-->',
  ''
].join('\n');
html = html.replace(/<!DOCTYPE html>/, '<!DOCTYPE html>\n' + banner);

fs.writeFileSync(OUT, html);
const kb = Math.round(fs.statSync(OUT).size / 1024);
console.log('已生成 ' + OUT + '（' + kb + ' KB，内嵌 ' + scripts.filter(s => !/^vendors\//.test(s)).length + ' 个 js + ' + 5 + ' 个 css' + (embedVendors ? '，vendors 已内嵌' : '') + '）');
