#!/usr/bin/env node
/* ===========================================================================
 * test/worker-probe.assert.js —— Worker / SharedArrayBuffer 可行性检测页自检
 * ---------------------------------------------------------------------------
 * 干什么
 *   检测页 test/worker-probe.html 是用来判定第三批「Worker 分片计算」落地路径的
 *   真机探针；它本身跑在浏览器里，Node 环境测不到 Worker 的真机行为。所以这里只
 *   验证两件在 Node 侧能确定的事：
 *     A 检测页结构合格：文件存在、判定核心段可提取、完全自包含（file:// 下可运行）、
 *       必要检测项齐全、每个异步探测都有超时保护；
 *     B 判定核心 judgeCapabilities 的映射正确：用 ju 组典型宿主能力组合喂进纯函数，
 *       断言它给出的落地路径、共享通道、依据与回退都符合预期。
 *
 * 为什么这么判
 *   判定的可信度来自「纯函数 + 事实入参」：真机只负责采集事实，结论由同一个纯函数
 *   算出。Node 侧复算这个纯函数，就能在 CI 里拦住「映射写反」这类错误，而不必依赖
 *   真机跑浏览器。
 *
 * 运行：node test/worker-probe.assert.js
 * 依赖：仅 Node 标准库（vm + fs）
 * =========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PROBE = path.join(ROOT, 'test', 'worker-probe.html');

let pass = 0, fail = 0;
const failed = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failed.push(name); console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + actual : '')); }
}

console.log('\n=== Worker / SharedArrayBuffer 可行性检测页自检 ===');

/* ---------------- A. 检测页结构 ---------------- */
if (!fs.existsSync(PROBE)) {
  console.log('  ✗ A1 检测页不存在：' + PROBE);
  process.exit(1);
}
const src = fs.readFileSync(PROBE, 'utf8');

ok(true, 'A1 检测页存在');
ok(/<!doctype html>/i.test(src) && /<html[^>]*lang="zh-CN"/i.test(src), 'A2 为完整 HTML 文档并声明简体中文');
ok(src.indexOf('//<PROBE-CORE>') >= 0 && src.indexOf('//</PROBE-CORE>') >= 0, 'A3 含可提取的判定核心标记段');

/* 自包含：file:// 下不得依赖任何外部资源 */
const extRefs = src.match(/https?:\/\/[^\s"'<>)]+/g) || [];
ok(extRefs.length === 0, 'A4 无 http(s) 外部引用（离线与 file:// 可运行）', extRefs.slice(0, 3).join(' , '));
ok(!/type\s*=\s*"module"/i.test(src), 'A5 不用 ES module（普通 script，file:// 下无 MIME 限制问题');
const relRefs = src.match(/<script[^>]*src=/i) || [];
ok(relRefs.length === 0, 'A6 不通过 script src 引入本地脚本（全部内联）');

/* 必要检测项齐全 */
const NEED = [
  ['Worker 构造', /new Worker\(/],
  ['Blob URL 内联 Worker', /createObjectURL/],
  ['同源脚本 URL Worker', /new Worker\("js\/core\.js"\)/],
  ['SharedArrayBuffer 类型探测', /typeof SharedArrayBuffer/],
  ['SharedArrayBuffer 实例化', /new SharedArrayBuffer\(/],
  ['crossOriginIsolated', /crossOriginIsolated/],
  ['Atomics', /Atomics/],
  ['DecompressionStream', /DecompressionStream/],
  ['postMessage transfer list', /postMessage\(msg, transfer\)/],
  ['importScripts 取工程模块', /importScripts/],
  ['Web Locks', /navigator\.locks/],
  ['BroadcastChannel', /BroadcastChannel/],
  ['IndexedDB', /indexedDB/],
];
NEED.forEach(([label, re], i) => {
  ok(re.test(src), 'A7.' + (i + 1) + ' 覆盖检测项：' + label);
});

/* 异步探测都有超时保护：避免探针自身挂死 */
const timeouts = (src.match(/setTimeout\(/g) || []).length;
ok(timeouts >= 4, 'A8 异步探测均带超时保护（setTimeout 出现 ' + timeouts + ' 次）');
ok(/function callWorker\(w, msg, timeoutMs/.test(src), 'A9 Worker 通道封装接受超时参数');
ok(/catch\s*\(e\)\s*\{/.test(src), 'A10 异常走 catch 分支记录证据（非静默放任）');

/* ---------------- B. 判定核心离线复算 ---------------- */
const coreStart = src.indexOf('//<PROBE-CORE>');
const coreEnd = src.indexOf('//</PROBE-CORE>');
const core = src.slice(coreStart + '//<PROBE-CORE>'.length, coreEnd);
let judge = null;
try {
  judge = vm.runInNewContext('(function(){' + core + '\n;return judgeCapabilities;})()', {});
} catch (e) {
  ok(false, 'B1 判定核心可提取并求值', String(e && e.message));
}
ok(typeof judge === 'function', 'B1 判定核心可提取并求值，导出为函数');

if (typeof judge === 'function') {
  /* B2 全部可用：走内联 Worker + 共享内存 */
  const full = judge({
    scriptWorker: true, blobWorker: true, sabType: true, sabConstruct: true,
    crossOriginIsolated: true, transferDetach: true,
    workerHasDCS: true, importScriptsOk: true,
  });
  ok(full.batch3 === 'blob-worker', 'B2 全可用时优先内联 Blob Worker', full.batch3);
  ok(full.shared === 'sab', 'B2.1 全可用时共享通道为 SharedArrayBuffer', full.shared);
  ok(full.reasons.length === 0 && full.fallback.length === 1, 'B2.2 无受限项时依据为空、仅保留内联约束',
    'reasons=' + full.reasons.length + ' fallback=' + full.fallback.length);

  /* B3 file:// 典型现场：脚本 URL 不可作 Worker、SAB 类型在但实例化失败、未跨域隔离、可转移缓冲可用 */
  const fileProto = judge({
    scriptWorker: false, blobWorker: true, sabType: true, sabConstruct: false,
    crossOriginIsolated: false, transferDetach: true,
    workerHasDCS: true, importScriptsOk: true,
  });
  ok(fileProto.batch3 === 'blob-worker', 'B3 file:// 下仍判定可落地（走内联 Blob Worker）', fileProto.batch3);
  ok(fileProto.shared === 'transfer', 'B3.1 SAB 不可实例化时降级为可转移缓冲', fileProto.shared);
  ok(fileProto.reasons.some(r => /实例化/.test(r)), 'B3.2 指出「构造函数存在但实例化失败」');
  ok(fileProto.reasons.some(r => /crossOriginIsolated=false/.test(r)), 'B3.3 指出跨域隔离未生效');
  ok(fileProto.reasons.some(r => /同源脚本 URL/.test(r)), 'B3.4 指出脚本 URL 不能直接作 Worker 脚本');
  ok(fileProto.fallback.some(r => /SharedArrayBuffer 依赖/.test(r)), 'B3.5 回退项明确禁用 SAB 依赖');

  /* B4 Worker 完全不可构造：不落地，回退主线程 */
  const noWorker = judge({
    scriptWorker: false, blobWorker: false, sabType: true, sabConstruct: false,
    crossOriginIsolated: false, transferDetach: true,
  });
  ok(noWorker.batch3 === 'unavailable', 'B4 Worker 不可构造时判定不落地', noWorker.batch3);
  ok(noWorker.fallback.some(r => /主线程分片/.test(r)), 'B4.1 回退项为主线程分片计算');
  ok(noWorker.reasons.every(r => !r.includes('undefined')), 'B4.2 依据文案无 undefined 泄漏');

  /* B5 SAB 与转移缓冲都不可用：只剩克隆 */
  const onlyClone = judge({
    scriptWorker: false, blobWorker: true, sabType: false, sabConstruct: false,
    crossOriginIsolated: false, transferDetach: false,
  });
  ok(onlyClone.shared === 'none', 'B5 两类通道都不可用时判定为结构化克隆', onlyClone.shared);
  ok(onlyClone.fallback.some(r => /分片/.test(r) && /克隆/.test(r)), 'B5.1 给出「分片多次克隆」的回退');
  ok(onlyClone.reasons.some(r => /未暴露 SharedArrayBuffer/.test(r)), 'B5.2 指出宿主未暴露 SAB');

  /* B6 只有脚本 URL 可用（http 环境） */
  const httpEnv = judge({
    scriptWorker: true, blobWorker: false, sabType: true, sabConstruct: true,
    crossOriginIsolated: true, transferDetach: true,
  });
  ok(httpEnv.batch3 === 'script-url', 'B6 仅脚本 URL 可用时走脚本 URL 路径', httpEnv.batch3);

  /* B7 Worker 内能力缺失的提示 */
  const noDcs = judge({
    scriptWorker: false, blobWorker: true, sabType: false, sabConstruct: false,
    crossOriginIsolated: false, transferDetach: true,
    workerHasDCS: false, importScriptsOk: false,
  });
  ok(noDcs.reasons.some(r => /DecompressionStream/.test(r)), 'B7.1 指出 Worker 内无 DecompressionStream');
  ok(noDcs.reasons.some(r => /importScripts/.test(r)), 'B7.2 指出 Worker 取不到工程模块');

  /* B8 健壮性：空入参不抛、结构完整 */
  let safe = null;
  try { safe = judge(); } catch (e) { safe = null; }
  ok(safe !== null && typeof safe === 'object', 'B8 空入参不抛错');
  if (safe) {
    ok(['blob-worker', 'script-url', 'unavailable'].includes(safe.batch3), 'B8.1 batch3 取值在枚举内', safe.batch3);
    ok(['sab', 'transfer', 'none'].includes(safe.shared), 'B8.2 shared 取值在枚举内', safe.shared);
    ok(typeof safe.batch3Detail === 'string' && typeof safe.sharedDetail === 'string', 'B8.3 结论文案为字符串');
    ok(Array.isArray(safe.reasons) && Array.isArray(safe.fallback), 'B8.4 依据与回退为数组');
  }
}

/* ---------------- C. 渲染文案覆盖全部枚举 ---------------- */
ok(/j\.batch3 === "unavailable"/.test(src) && /j\.batch3 === "script-url"/.test(src), 'C1 渲染覆盖 batch3 的三种取值');
ok(/j\.shared === "sab"/.test(src) && /j\.shared === "transfer"/.test(src), 'C2 渲染覆盖 shared 的三种取值');
ok(/复制报告/.test(src), 'C3 提供复制报告入口（便于回贴真机事实）');

/* ---------------- 汇总 ---------------- */
console.log('\n=== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ===');
if (fail) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
