#!/usr/bin/env node
/* ===========================================================================
 * test/worker-transfer-probe.assert.js
 *   —— Blob Worker 传递 ArrayBuffer 兼容性检测页自检
 * ---------------------------------------------------------------------------
 * 干什么
 *   检测页 test/worker-transfer-probe.html 是判定第三批「Worker 分片计算」能否
 *   走零拷贝转移的真机探针；它跑在浏览器里，Node 环境测不到 Worker 真机行为。
 *   所以这里只验证两件在 Node 侧能确定的事：
 *     A 检测页结构合格：文件存在、判定核心段可提取、完全自包含（file:// 下可运行）、
 *       必要检测项齐全、每个异步探测都有超时保护；
 *     B 判定核心可离线复算：填充 / 摘要 / 校验三个纯函数自洽，
 *       judgeTransfer 对典型宿主能力组合给出正确通道结论、依据与约束。
 *
 * 为什么这么判
 *   判定的可信度来自「纯函数 + 事实入参」：真机只采集事实，结论由同一个纯函数算出。
 *   Node 侧复算这个纯函数，就能在 CI 里拦住「映射写反」这类错误，而不必依赖真机跑浏览器。
 *
 * 运行：node test/worker-transfer-probe.assert.js
 * 依赖：仅 Node 标准库（vm + fs）
 * =========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PROBE = path.join(ROOT, 'test', 'worker-transfer-probe.html');

let pass = 0, fail = 0;
const failed = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failed.push(name); console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + actual : '')); }
}

console.log('\n=== Blob Worker 传递 ArrayBuffer 兼容性检测页自检 ===');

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
ok(!/type\s*=\s*"module"/i.test(src), 'A5 不用 ES module（普通 script，file:// 下无 MIME 限制问题）');
ok((src.match(/<script[^>]*src=/i) || []).length === 0, 'A6 不通过 script src 引入本地脚本（全部内联）');

/* 必要检测项齐全 */
const NEED = [
  ['Blob URL 内联 Worker 构造', /URL\.createObjectURL/],
  ['转移必须真的传 transfer list', /postMessage\(msg, transfer\)/],
  ['多尺寸转移（含 16 MiB）', /16777216/],
  ['主线程侧 detach 判定', /byteLength === 0/],
  ['detach 后访问抛错探测', /new DataView\(/],
  ['内容摘要校验', /expectedSummary/],
  ['结构化克隆对照（不传 transfer）', /cloneOk/],
  ['TypedArray 视图转移', /Uint8Array/],
  ['双向转移（Worker 回传）', /sumBack/],
  ['不可转移对象进 transfer list', /badListThrows/],
  ['耗时参考统计', /performance/],
  ['结论含 channel 枚举', /channel = "transfer-partial"/],
];
NEED.forEach(([label, re], i) => {
  ok(re.test(src), 'A7.' + (i + 1) + ' 覆盖检测项：' + label);
});

/* 异步探测都有超时保护：避免探针自身挂死 */
const timeouts = (src.match(/setTimeout\(/g) || []).length;
ok(timeouts >= 2, 'A8 异步往返均带超时保护（setTimeout 出现 ' + timeouts + ' 次）');
ok(/function callWorker\(w, msg, timeoutMs/.test(src), 'A9 Worker 通道封装接受超时参数');
ok(/catch\s*\(e\)\s*\{/.test(src), 'A10 异常走 catch 分支记录证据（非静默放任）');

/* 整段内联脚本可解析 */
const scriptText = src.slice(src.indexOf('<script>') + '<script>'.length, src.lastIndexOf('</script>'));
let parseOk = true, parseErr = '';
try { new Function(scriptText); } catch (e) { parseOk = false; parseErr = String(e && e.message); }
ok(parseOk, 'A11 内联脚本整段可解析', parseErr);

/* ---------------- B. 判定核心离线复算 ---------------- */
const coreStart = src.indexOf('//<PROBE-CORE>');
const coreEnd = src.indexOf('//</PROBE-CORE>');
const core = src.slice(coreStart + '//<PROBE-CORE>'.length, coreEnd);
let C = null;
try {
  C = vm.runInNewContext('(function(){' + core + '\n;return {fillPattern:fillPattern, expectedSummary:expectedSummary, readSummary:readSummary, verifyAgainst:verifyAgainst, judgeTransfer:judgeTransfer};})()', {});
} catch (e) {
  ok(false, 'B1 判定核心可提取并求值', String(e && e.message));
}
ok(C !== null && typeof C === 'object'
  && typeof C.fillPattern === 'function' && typeof C.expectedSummary === 'function'
  && typeof C.readSummary === 'function' && typeof C.verifyAgainst === 'function'
  && typeof C.judgeTransfer === 'function',
  'B1 判定核心可提取并求值，五个函数齐备');

if (C && typeof C.judgeTransfer === 'function') {
  const SEED = 0x1234;

  /* B2 填充 → 读回校验应通过（多尺寸） */
  let b2 = true, b2bad = '';
  [16, 4096, 1048576].forEach(n => {
    const ab = new ArrayBuffer(n);
    C.fillPattern(ab, SEED);
    const v = C.verifyAgainst(ab, SEED);
    if (!v.ok) { b2 = false; b2bad = 'len=' + n; }
  });
  ok(b2, 'B2 填充后读回校验通过（16 / 4 KB / 1 MiB）', b2bad);

  /* B3 expectedSummary 与 readSummary 对同 seed/len 一致 */
  let b3 = true, b3bad = '';
  [0, 1, 2, 3, 16, 4096].forEach(n => {
    const ab = new ArrayBuffer(n);
    C.fillPattern(ab, SEED);
    const got = C.readSummary(ab);
    const exp = C.expectedSummary(SEED, n);
    if (got.len !== exp.len || got.head !== exp.head || got.tail !== exp.tail || got.sum !== exp.sum) { b3 = false; b3bad = 'len=' + n; }
  });
  ok(b3, 'B3 expectedSummary 与 readSummary 口径一致（含 0/1/2/3 边界）', b3bad);

  /* B4 破坏中间一个字节 → 校验失败 */
  const abB = new ArrayBuffer(16);
  C.fillPattern(abB, SEED);
  new Uint8Array(abB)[7] = 0x00;
  ok(C.verifyAgainst(abB, SEED).ok === false, 'B4 中间字节被改后校验失败');

  /* B5 首字节被改 → head 不符 */
  const abH = new ArrayBuffer(16);
  C.fillPattern(abH, SEED);
  new Uint8Array(abH)[0] = 0x11;
  const vH = C.verifyAgainst(abH, SEED);
  ok(vH.ok === false && vH.got.head === 0x11, 'B5 首字节被改后校验失败且能定位 head');

  /* B6 空缓冲边界 */
  const ab0 = new ArrayBuffer(0);
  C.fillPattern(ab0, SEED);
  const v0 = C.verifyAgainst(ab0, SEED);
  ok(v0.ok === true && v0.got.len === 0 && v0.got.head === -1 && v0.got.tail === -1 && v0.got.sum === 0,
    'B6 空缓冲（len=0）边界：head/tail=-1、sum=0、校验通过');

  /* B7 len=1、len=2 边界 */
  const ab1 = new ArrayBuffer(1); C.fillPattern(ab1, SEED);
  const v1 = C.verifyAgainst(ab1, SEED);
  const ab2 = new ArrayBuffer(2); C.fillPattern(ab2, SEED);
  const v2 = C.verifyAgainst(ab2, SEED);
  ok(v1.ok === true && v1.got.head === 0xA5 && v1.got.tail === -1,
    'B7.1 len=1：只写首标记，tail=-1，校验通过');
  ok(v2.ok === true && v2.got.head === 0xA5 && v2.got.tail === 0x5A,
    'B7.2 len=2：首尾标记齐备，校验通过');

  /* B8 默认 seed：不传与传 0x1234 结果一致 */
  const abS = new ArrayBuffer(32);
  C.fillPattern(abS, undefined);
  const vS = C.verifyAgainst(abS, 0x1234);
  ok(vS.ok === true, 'B8 不传 seed 时默认 0x1234 生效');

  /* B9 detach 语义：Node 也支持结构化转移，可离线印证探针的判据方向
     （转移后原缓冲失效、访问抛错、内容完整落到目标缓冲） */
  if (typeof structuredClone !== 'function') {
    ok(true, 'B9 当前 Node 无 structuredClone，跳过 detach 语义复算');
  } else {
    let b9 = true, b9detail = '';
    try {
      const abT = new ArrayBuffer(16);
      const t8 = new Uint8Array(abT); t8[0] = 0xA5; t8[15] = 0x5A;
      const out = structuredClone(abT, { transfer: [abT] });
      if (abT.byteLength !== 0) { b9 = false; b9detail = '原缓冲未失效(byteLength=' + abT.byteLength + ')'; }
      try { new DataView(abT).getUint8(0); b9 = false; b9detail = '访问已失效缓冲未抛错'; } catch (_) { /* 预期抛错 */ }
      if (out.byteLength !== 16) { b9 = false; b9detail = '目标缓冲长度 ' + out.byteLength + '，应为 16'; }
      const ov = new Uint8Array(out);
      if (ov[0] !== 0xA5 || ov[15] !== 0x5A) { b9 = false; b9detail = '转移后内容丢失'; }
    } catch (e) { b9 = false; b9detail = String(e && e.message); }
    ok(b9, 'B9 detach 语义与探针判据方向一致（转移后原缓冲失效且访问抛错）', b9detail);
  }

  /* ---------------- C. judgeTransfer 映射 ---------------- */
  const ALL_TRUE = {
    workerOk: true, transferOk: true, contentOk: true, bigOk: true, roundtripOk: true,
    viewTransferOk: true, cloneOk: true, detachedThrow: true, badListThrows: true,
  };

  const cFull = C.judgeTransfer(ALL_TRUE);
  ok(cFull.channel === 'transfer', 'C1 全能力可用时判定为零拷贝转移', cFull.channel);
  ok(cFull.reasons.length <= 1 && cFull.reasons.every(r => /抛错/.test(r)),
    'C1.1 全可用时无受限依据（仅保留「不可转移对象会抛错」这一事实提示）',
    'reasons=' + cFull.reasons.length + ' ' + cFull.reasons.join(' / '));
  ok(cFull.guidance.some(r => /脏 Block/.test(r)) && cFull.guidance.some(r => /置空/.test(r)),
    'C1.2 给出「按脏 Block 转移、转移后置空」的落地约束');

  const cClone = C.judgeTransfer({ workerOk: true, transferOk: false });
  ok(cClone.channel === 'clone', 'C2 转移未生效时判定为结构化克隆', cClone.channel);
  ok(cClone.reasons.some(r => /|整份结构化克隆|/.test(r)) || cClone.reasons.some(r => /结构化克隆/.test(r)),
    'C2.1 指出只能整份结构化克隆');
  ok(cClone.guidance.some(r => /1 MiB/.test(r) || /分片/.test(r)), 'C2.2 给出分片克隆约束');

  const cBig = C.judgeTransfer(Object.assign({}, ALL_TRUE, { bigOk: false }));
  ok(cBig.channel === 'transfer-partial', 'C3 大缓冲转移失败时降级为部分可用', cBig.channel);
  ok(cBig.reasons.some(r => /大缓冲/.test(r)), 'C3.1 指出大缓冲转移未生效');

  const cRt = C.judgeTransfer(Object.assign({}, ALL_TRUE, { roundtripOk: false }));
  ok(cRt.channel === 'transfer-partial', 'C4 回传转移失败时降级为部分可用', cRt.channel);
  ok(cRt.reasons.some(r => /回传/.test(r)), 'C4.1 指出回传转移未生效');
  ok(cRt.guidance.some(r => /轻量摘要/.test(r)), 'C4.2 给出「回传只回轻量摘要」的替代方案');

  const cContent = C.judgeTransfer(Object.assign({}, ALL_TRUE, { contentOk: false }));
  ok(cContent.channel === 'transfer-partial', 'C5 内容摘要不一致时不判为零拷贝', cContent.channel);
  ok(cContent.reasons.some(r => /内容摘要/.test(r)), 'C5.1 指出内容摘要不一致');

  const cNone = C.judgeTransfer({ workerOk: false });
  ok(cNone.channel === 'none', 'C6 Worker 不可构造时判定为不可用', cNone.channel);
  ok(cNone.guidance.some(r => /主线程分片/.test(r)), 'C6.1 回退项为主线程分片计算');

  const cView = C.judgeTransfer(Object.assign({}, ALL_TRUE, { viewTransferOk: false }));
  ok(cView.reasons.some(r => /视图/.test(r) || /buffer/.test(r)), 'C7 指出视图转移未生效');

  const cBadNo = C.judgeTransfer(Object.assign({}, ALL_TRUE, { badListThrows: false }));
  ok(cBadNo.reasons.some(r => /静默/.test(r)) && cBadNo.guidance.some(r => /白名单/.test(r)),
    'C8.1 不可转移对象被忽略时给出白名单约束');
  const cBadYes = C.judgeTransfer(Object.assign({}, ALL_TRUE, { badListThrows: true }));
  ok(cBadYes.reasons.some(r => /抛错/.test(r)) && cBadYes.reasons.some(r => /过滤/.test(r)),
    'C8.2 不可转移对象抛错时要求先过滤可转移项');

  const cDet = C.judgeTransfer(Object.assign({}, ALL_TRUE, { detachedThrow: false }));
  ok(cDet.reasons.some(r => /detach/.test(r)), 'C9 指出 detach 语义与规范不符');

  const cCloneOnly = C.judgeTransfer({ workerOk: true, transferOk: false, badListThrows: false });
  ok(cCloneOnly.guidance.length >= 2, 'C9.1 克隆回退同时保留白名单约束', 'guidance=' + cCloneOnly.guidance.length);

  /* C10 健壮性：空入参不抛、枚举合法、结构完整 */
  let safe = null;
  try { safe = C.judgeTransfer(); } catch (e) { safe = null; }
  ok(safe !== null && typeof safe === 'object', 'C10 空入参不抛错');
  if (safe) {
    ok(['transfer', 'transfer-partial', 'clone', 'none'].includes(safe.channel), 'C10.1 channel 取值在枚举内', safe.channel);
    ok(typeof safe.channelDetail === 'string' && safe.channelDetail.length > 0, 'C10.2 结论文案非空字符串');
    ok(Array.isArray(safe.reasons) && Array.isArray(safe.guidance), 'C10.3 依据与约束为数组');
    ok(safe.reasons.every(r => typeof r === 'string'), 'C10.4 依据条目均为字符串');
  }
}

/* ---------------- D. 渲染文案覆盖全部枚举 ---------------- */
ok(/j\.channel === "transfer"/.test(src) && /j\.channel === "transfer-partial"/.test(src)
  && /j\.channel === "clone"/.test(src) && /j\.channel === "none"/.test(src),
  'D1 渲染覆盖 channel 的四种取值');
ok(/复制报告/.test(src), 'D2 提供复制报告入口（便于回贴真机事实）');
ok(/重新检测/.test(src), 'D3 提供重新检测入口');

/* ---------------- 汇总 ---------------- */
console.log('\n=== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ===');
if (fail) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
