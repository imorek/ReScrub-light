#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/singlefile-sync.assert.js —— 单文件版与工程版的一致性门禁
 * ---------------------------------------------------------------------------
 * 单文件版 ReScrub-light.html 是「双击即用」的交付物，它把 js/*.js 逐段内联
 * （每段形如 `<script>` + `/* ===== js/xxx.js ===== *\/` + 源码 + `</script>`）。
 * 一旦某段落后、缺失或顺序错乱，单文件版就会少掉整块功能，而加载冒烟测试未必
 * 抓得到（符号表只覆盖部分模块）。本断言专门盯这件事：
 *   1. 段集合 == js/ 目录文件集合（多一段少一段都失败）；
 *   2. 每段内容与 js/ 下同名文件一致（仅忽略段尾多余空行）；
 *   3. 段顺序 == index.html 的加载顺序（依赖方向不能靠猜）；
 *   4. 单文件版不引用任何本地相对资源或外部地址（必须完全自包含）。
 * 运行：node test/singlefile-sync.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const SINGLE = path.join(WORKSPACE, 'ReScrub-light.html');
const INDEX = path.join(ROOT, 'index.html');

let pass = 0, fail = 0;
const failed = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else {
    fail++; failed.push(name);
    console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + actual : ''));
  }
}

if (!fs.existsSync(SINGLE)) {
  /* 与 jsdom 缺失一致的约定：没有单文件版就跳过，不把「未构建」判成失败 */
  console.log('单文件版一致性断言：未找到 ' + path.basename(SINGLE) + '，跳过（不判失败）');
  process.exit(0);
}
const src = fs.readFileSync(SINGLE, 'utf8');
const MARK = /\/\* ===== js\/([A-Za-z0-9_.\-]+) ===== \*\//g;
const segs = [];
let m;
while ((m = MARK.exec(src))) {
  let start = m.index + m[0].length;
  if (src[start] === '\n') start += 1;
  const end = src.indexOf('\n</script>', start);
  if (end < 0) { console.log('  ✗ 段 ' + m[1] + ' 找不到收尾 </script>'); process.exit(1); }
  segs.push({ name: m[1], text: src.slice(start, end) });
  MARK.lastIndex = end;
}

console.log('\n[A] 段集合与内容');
const disk = fs.readdirSync(path.join(ROOT, 'js')).filter(f => /\.js$/.test(f)).sort();
const segNames = segs.map(s => s.name).sort();
ok(disk.length === segNames.length && disk.join(',') === segNames.join(','),
  '段集合与 js/ 目录文件集合一致（共 ' + disk.length + ' 段）',
  '段：' + segNames.join(',') + ' / 文件：' + disk.join(','));
const drifted = [];
for (const s of segs) {
  const p = path.join(ROOT, 'js', s.name);
  if (!fs.existsSync(p)) { drifted.push(s.name + '(缺文件)'); continue; }
  if (fs.readFileSync(p, 'utf8').replace(/\n+$/, '') !== s.text.replace(/\n+$/, '')) drifted.push(s.name);
}
ok(drifted.length === 0, '每段与工程版同名文件逐字节一致', drifted.join(', ') || undefined);
ok(segs.length === disk.length, '段数 = js/ 目录文件数（' + disk.length + '）', segs.length);

console.log('\n[B] 段顺序与自包含');
const loaded = (fs.readFileSync(INDEX, 'utf8').match(/<script src="js\/([A-Za-z0-9_.\-]+)"/g) || [])
  .map(x => x.replace(/.*js\//, '').replace(/"/, ''));
const order = segs.map(s => s.name);
ok(order.length === loaded.length && order.every((n, i) => n === loaded[i]),
  '段顺序 == index.html 加载顺序（依赖只指向更靠前的模块）',
  order.join(' > ') + '  |  ' + loaded.join(' > '));
const remote = (src.match(/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//gi) || []);
ok(remote.length === 0, '无外部 http(s) 资源引用', remote.slice(0, 2).join(' | ') || undefined);
const relLocal = (src.match(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["'](?!data:|#)(?!https?:|\/\/)[^"']+["']/gi) || []);
ok(relLocal.length === 0, '无指向本地文件的外部依赖（双击即用）', relLocal.slice(0, 3).join(' | ') || undefined);

console.log('\n=== 单文件版一致性断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：' + failed.join('；'));
process.exit(fail ? 1 : 0);
