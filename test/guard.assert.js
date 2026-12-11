#!/usr/bin/env node
/* P0-2 加载期防护验收（jsdom 真跑）
   ① 正常情况：两版 __rsReady 均为 true，且不出现错误卡片；
   ② 故障注入：在**临时副本**里删掉一个 js 文件，页面应出现 .rs-loaderr 可见提示、__rsReady=false；
   ③ 恢复后重新加载，应回到正常状态。

   早先版本直接重命名工作树里的 js/11-dialogs.js：进程一旦被中断（Ctrl+C / 崩溃），
   仓库就会留在「文件缺失」的坏状态——正是本测试要防的那种 P0。现改为整树复制到
   临时目录后再注入，工作树自始至终不被改动。 */
'use strict';
const path = require('path');
const fs = require('fs');

function resolveJsdom() {
  const cands = [
    'jsdom',
    path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom'),
  ];
  for (const c of cands) { try { return require(c); } catch (e) { /* 继续找 */ } }
  console.error('× 未找到 jsdom 依赖：请在 test/ 目录执行 `npm i jsdom`，');
  console.error('  或设置 NODE_PATH 指向已安装 jsdom 的 node_modules。');
  process.exit(2);
}
const { JSDOM, VirtualConsole } = resolveJsdom();

const PROJ = path.resolve(__dirname, '..');
const SINGLE = path.resolve(PROJ, '..', 'ReScrub-light.html');
/* 故障注入在临时副本上进行：不动工作树，任何中断都不会把仓库留在坏状态 */
const TMP = fs.mkdtempSync(path.join(require('os').tmpdir(), 'rs-guard-'));
const VICTIM = path.join(TMP, 'js', '11-dialogs.js');
const BAK = VICTIM + '.pause-for-guard-test';

let pass = 0, fail = 0;
const ok = m => { pass++; console.log('  \u2713 ' + m); };
const no = (m, d) => { fail++; console.log('  \u2717 ' + m + '  -> ' + d); };

/* 整树复制（跳过 .git / node_modules / logs），供故障注入使用 */
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (name === '.git' || name === 'node_modules' || name === 'logs') continue;
    const a = path.join(from, name), b = path.join(to, name);
    if (fs.statSync(a).isDirectory()) copyTree(a, b);
    else fs.copyFileSync(a, b);
  }
}

function load(file) {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errs.push(e.message));
  return JSDOM.fromFile(file, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
  }).then(dom => new Promise(res => {
    const w = dom.window;
    const done = () => setTimeout(() => res({ dom, w, errs }), 250);
    if (w.document.readyState === 'complete') done();
    else w.addEventListener('load', done);
  }));
}

(async function main() {
  console.log('\n[P0-2] 加载期防护');

  // ① 正常
  let r = await load(path.join(PROJ, 'index.html'));
  const card0 = r.w.document.querySelector('.rs-loaderr');
  if (r.w.__rsReady === true) ok('工程版正常加载 __rsReady = true');
  else no('工程版正常加载 __rsReady', String(r.w.__rsReady));
  if (!card0) ok('工程版正常加载 未出现错误卡片');
  else no('工程版正常加载 未出现错误卡片', '出现了 .rs-loaderr');
  if ((r.w.__rsLoadErr || []).length === 0) ok('工程版正常加载 __rsLoadErr 为空');
  else no('工程版正常加载 __rsLoadErr 为空', JSON.stringify(r.w.__rsLoadErr));
  r.dom.window.close();

  if (fs.existsSync(SINGLE)) {
    r = await load(SINGLE);
    const cardS = r.w.document.querySelector('.rs-loaderr');
    if (r.w.__rsReady === true) ok('单文件版正常加载 __rsReady = true');
    else no('单文件版正常加载 __rsReady', String(r.w.__rsReady));
    if (!cardS) ok('单文件版正常加载 未出现错误卡片');
    else no('单文件版正常加载 未出现错误卡片', '出现了 .rs-loaderr');
    r.dom.window.close();
  } else {
    console.log('  - 跳过单文件版检查（' + path.basename(SINGLE) + ' 不存在）');
  }

  // ② 故障注入（在临时副本上进行，工作树不受影响）
  copyTree(PROJ, TMP);
  fs.rmSync(VICTIM);
  try {
    r = await load(path.join(TMP, 'index.html'));
    const card = r.w.document.querySelector('.rs-loaderr');
    if (card) ok('缺文件时 出现可见错误卡片');
    else no('缺文件时 出现可见错误卡片', '未找到 .rs-loaderr 元素');
    if (card && /11-dialogs\.js/.test(card.textContent)) ok('错误卡片 指明缺失文件 11-dialogs.js');
    else no('错误卡片 指明缺失文件', card ? card.textContent.slice(0, 120) : '(无卡片)');
    if (r.w.__rsReady === false) ok('缺文件时 __rsReady = false');
    else no('缺文件时 __rsReady', String(r.w.__rsReady));
    if (/openDialog|ACTIONS|boot/.test(card ? card.textContent : '')) ok('错误卡片 列出缺失模块');
    else no('错误卡片 列出缺失模块', card ? card.textContent.slice(0, 120) : '(无卡片)');
    r.dom.window.close();
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ }
  }

  // ③ 恢复
  r = await load(path.join(PROJ, 'index.html'));
  if (r.w.__rsReady === true && !r.w.document.querySelector('.rs-loaderr')) ok('恢复文件后 回到正常状态');
  else no('恢复文件后 回到正常状态', '__rsReady=' + String(r.w.__rsReady));
  r.dom.window.close();

  console.log('\n  合计 PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
