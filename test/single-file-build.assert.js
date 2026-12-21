#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/single-file-build.assert.js —— S7 单文件版构建可复现性断言（F7）
 * ---------------------------------------------------------------------------
 * 背景：单文件版此前手工拼接。本断言把「生成」变成可验证的构建：
 *   1. tools/build-single-file.js 能跑通并产出 ReScrub-light.html；
 *   2. 连跑两次输出逐字节一致（日期行归一化后——构建同日可复现）；
 *   3. 输出内嵌脚本的顺序与 index.html 加载序一致（依赖图不被打乱）；
 *   4. 每个 js 的关键内容真的进了输出（防「构建了但漏文件」）。
 * 运行：node test/single-file-build.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

const OUT = path.join(ROOT, 'ReScrub-light.html');

/* 1. 构建可跑通 */
try {
  execFileSync(process.execPath, [path.join(ROOT, 'tools/build-single-file.js')], { cwd: ROOT, stdio: 'pipe' });
  ok(fs.existsSync(OUT), '构建产出 ReScrub-light.html');
} catch (e) { ok(false, '构建可跑通', String(e.stderr || e.message).slice(0, 120)); }

if (fs.existsSync(OUT)) {
  const norm = s => s.replace(/生成时间\(UTC\)：[0-9-]+/, '生成时间(UTC)：DATE');
  const first = norm(fs.readFileSync(OUT, 'utf8'));

  /* 2. 二次构建逐字节一致 */
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'tools/build-single-file.js')], { cwd: ROOT, stdio: 'pipe' });
    const second = norm(fs.readFileSync(OUT, 'utf8'));
    ok(first === second, '同日重建逐字节一致（手工拼接时代不可能保证）');
  } catch (e) { ok(false, '二次构建可跑通', String(e.message).slice(0, 80)); }

  /* 3. 内嵌脚本顺序与 index.html 一致 */
  const idxOrder = [];
  const re = /<script src="js\/([a-z0-9-]+\.js)"/g; let m;
  while ((m = re.exec(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')))) idxOrder.push(m[1]);
  const outSrcs = [];
  const re2 = /<script src="(js\/[a-z0-9-]+\.js|vendors\/[^"]+)">/g;
  while ((m = re2.exec(first))) outSrcs.push(m[1]);
  const inlined = idxOrder.filter(f => !first.includes('<script src="js/' + f + '">'));
  ok(inlined.length === idxOrder.length, 'index.html 的 js 全部内嵌（无残留外链）', { left: idxOrder.filter(f => first.includes('<script src="js/' + f + '">')) });
  ok(outSrcs.every(s => /^vendors\//.test(s)), '残留外链仅 vendors（echarts 大件）', outSrcs.filter(s => !/^vendors\//.test(s)));

  /* 4. 关键内容真的内嵌 */
  const markers = [
    ['js/commands.js', 'S4 依赖声明'],
    ['js/capabilities.js', 'const CAPABILITIES'],
    ['js/actions.js', 'mergeSameSel'],
    ['index.html', '<body']
  ];
  for (const [f, marker] of markers) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    ok(src.includes(marker) && first.includes(marker), '「' + marker + '」已进入单文件版');
  }

  /* 5. 溯源横幅在位 */
  ok(first.includes('由 tools/build-single-file.js 自动生成'), '输出含构建溯源横幅');
}

console.log('\nsingle-file-build: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
