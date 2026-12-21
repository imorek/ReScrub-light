/* ===========================================================================
 * mem-watch.js —— S6.4 内存水位监测与自动换出
 * ---------------------------------------------------------------------------
 * 触发口径（重要）：
 *   估算值（memEstimate）只覆盖列块 + 字符串表 + live 对象的「结构部分」，实测下它
 *   可能只有真实 heap 的 1/4（120 万数值格：估算 15 MB / 真实 heap 195 MB），
 *   因为 JS 引擎自身的对象头、Map/Set、临时对象都不在估算里。
 *   因此水位判定优先用「真实可测内存」：
 *     · 浏览器：performance.memory.usedJSHeapSize（Chromium 可用）；
 *     · Node：process.memoryUsage().heapUsed；
 *     · 都没有：退回估算值（口径偏保守，宁可晚点换出）。
 *   换出的目标是把常驻结构搬出，但真实 heap 未必同步下降——这是事实，不虚报收益。
 *
 * 换出策略：
 *   · 只换「非视口热区」的块（热区 = 视口行列各向外 2 屏），视口内数据永不自动搬走；
 *   · 同一时刻只跑一个换出任务，期间的重复请求合并（节流）；
 *   · 换出失败（存储不可用 / 配额）只记录警告，不影响主流程，不抛错；
 *   · S6.54 起默认翻开（A1 已真机验证）；仍可在内存诊断面板关闭——这是会改变数据所在位置的
 *     操作，产品默认不该悄悄替用户决定。
 * ========================================================================== */
'use strict';

const BLOCK_OVERFLOW_AUTO = true;       /* S6.54（C2）：默认翻开——A1 已在真实 Chrome 验证 IDB 读写/事务原子性/恢复，
                                       技术风险解除；用户仍可在内存诊断面板关闭 */
const BLOCK_OVERFLOW_WATER = 400 * 1024 * 1024; /* 400 MiB：沿用优化方案口径 */
const BLOCK_OVERFLOW_COOLDOWN = 15000;  /* 两次自动换出之间的最小间隔（ms） */

let blockOverflowAuto = BLOCK_OVERFLOW_AUTO;
let blockOverflowLastRun = 0;
let blockOverflowRunning = false;
let blockOverflowPending = false;
let blockOverflowLastStat = null;
let blockOverflowLastError = '';
let blockOverflowMeasurer = null;      /* 测试注入：返回当前使用字节数 */

/* 当前内存使用量（字节）。优先真实值，其次估算。 */
function blockOverflowMemoryUsed() {
  if (typeof blockOverflowMeasurer === 'function') {
    try { return Math.max(0, Number(blockOverflowMeasurer()) || 0); } catch (e) { /* 落到下面 */ }
  }
  if (typeof performance === 'object' && performance.memory &&
      typeof performance.memory.usedJSHeapSize === 'number') {
    return performance.memory.usedJSHeapSize;
  }
  if (typeof process === 'object' && process.memoryUsage && typeof process.memoryUsage === 'function') {
    try { return process.memoryUsage().heapUsed; } catch (e) { /* 落到下面 */ }
  }
  return typeof memEstimate === 'function' ? memEstimate() : 0;
}
function blockOverflowSetMeasurer(fn) { blockOverflowMeasurer = fn; }
function blockOverflowSetAuto(on) { blockOverflowAuto = !!on; }
function blockOverflowAutoEnabled() { return blockOverflowAuto; }
function blockOverflowWaterBytes() { return BLOCK_OVERFLOW_WATER; }
function blockOverflowSetWater(bytes) {
  const n = Number(bytes);
  if (isFinite(n) && n > 0) BLOCK_OVERFLOW_WATER = n;
}
function blockOverflowStatusAuto() {
  return {
    auto: blockOverflowAuto, running: blockOverflowRunning, pending: blockOverflowPending,
    water: BLOCK_OVERFLOW_WATER, used: blockOverflowMemoryUsed(),
    estimate: typeof memEstimate === 'function' ? memEstimate() : 0,
    last: blockOverflowLastStat, error: blockOverflowLastError,
    cooldown: BLOCK_OVERFLOW_COOLDOWN, lastRun: blockOverflowLastRun
  };
}

/* 是否达到水位：真实使用量超过阈值，且距上次换出已过冷却期。 */
function blockOverflowShouldRun(force) {
  if (!blockOverflowAuto && !force) return false;
  if (blockOverflowRunning) return false;
  const now = Date.now();
  if (!force && now - blockOverflowLastRun < BLOCK_OVERFLOW_COOLDOWN) return false;
  const used = blockOverflowMemoryUsed();
  if (!force && used <= BLOCK_OVERFLOW_WATER) return false;
  return true;
}

/* 自动换出：合并并发请求，返回最近一次统计（不抛错）。 */
function blockOverflowMaybeRun(force) {
  if (!blockOverflowShouldRun(force)) return Promise.resolve(blockOverflowLastStat);
  if (blockOverflowRunning) {
    blockOverflowPending = true;
    return Promise.resolve(blockOverflowLastStat);
  }
  blockOverflowRunning = true;
  blockOverflowLastRun = Date.now();
  blockOverflowLastError = '';
  return blockOverflowEvictWorkbook().then(function (stat) {
    blockOverflowLastStat = stat;
    return stat;
  }).catch(function (e) {
    /* 存储不可用 / 配额不足：只记警告，不影响主流程 */
    blockOverflowLastError = e && e.message ? e.message : String(e);
    blockOverflowLastStat = { error: blockOverflowLastError, evicted: 0, cold: 0 };
    return blockOverflowLastStat;
  }).then(function (stat) {
    blockOverflowRunning = false;
    if (blockOverflowPending) {
      blockOverflowPending = false;
      /* 冷却期已过才继续，避免失败时无限重试 */
      if (Date.now() - blockOverflowLastRun >= BLOCK_OVERFLOW_COOLDOWN) return blockOverflowMaybeRun(false);
    }
    return stat;
  });
}
