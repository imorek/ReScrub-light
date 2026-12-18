/* ===========================================================================
 * calc-kernel.js —— 纯计算内核（可整段注入 Worker 的可序列化实现）
 * ---------------------------------------------------------------------------
 * 为什么单独成段：第三批「后台分片计算」要求同一套计算逻辑既能跑在主线程
 * （回退路径），又能跑在 Worker 里。而 file:// 下脚本 URL Worker 会被拒
 * （origin 为 null），唯一可行通道是 Blob 内联 Worker；Blob Worker 里
 * importScripts 的相对路径也解析不了（blob: 基址），取不到工程模块。
 * 因此内核写成一个**自包含函数** calcKernelBuild()：它只引用语言内置对象，
 * 不碰 DOM、不碰工程全局、不调其它模块的函数，于是
 *   calcKernelBuild.toString()
 * 可以直接拼进 Worker 源码（见 calc-worker.js 的 calcWorkerSource()）。
 * 这条「自包含」是硬约束：一旦内核里出现对外部标识符的引用，注入后会直接
 * 抛 ReferenceError。test/calc-worker.assert.js 专门有一条断言，把内核源码
 * 放进「只有语言内置对象」的空白沙箱里求值，跑不通即失败。
 *
 * 一、任务（task）与载荷（payload）
 *   - sortIndex  { keys: Array<null|number|string>, desc: boolean } → Array<number>
 *       返回排序后的「原始下标数组」，不改动入参。**keys 必须是扁平键**：
 *       空值用 null（或 undefined），数值键直接用 number，其余为 string。
 *       扁平化（货币 / 千分位 / 百分号的数值判定、NaN 归属、布尔折算）在主线程
 *       由 model.js 的 sortValOf() 一次完成，内核只比较、不再二次解析——既省掉
 *       Worker 侧重复的正则成本，也保证两侧拿到的键完全相同。
 *       比较口径与 A 树现行 model.js 的 sortValCmp() **逐条对齐**：
 *       空值（调用方由 sortValOf() 统一产出 null）恒排最后、与 desc 无关；
 *       两侧都是数值走数值通道（完全不进文本比较）；两侧都是字符串直接走
 *       进程内唯一的 Intl.Collator；混排才转字符串后比较；desc 只对非空结果
 *       取反；并列时按原始下标升序，因此结果**稳定**，与主线程直算逐元素相同
 *       （这正是「后台排 + 前台排结果一致」的依据）。
 *       注：A 树现行 sortValCmp 的参数只会是 null / number / string；本内核额外
 *       接受 undefined 作为空值，是兼容更宽的载荷边界，不改变上述比较口径。
 *   - aggregate  { nums: Array<number> } → { count, sum, min, max, avg }
 *       只统计有限数值，非数值 / NaN / ±Infinity 一律跳过；无有效值时
 *       min / max 为 null、avg 为 0。
 *   - run(task, payload)  统一入口；未知任务抛可读错误（不用异常做常规控制流，
 *     只在真正的错误输入上抛）。
 *
 * 二、对外
 *   - calcKernelBuild()      构造内核实例（自包含，可 toString 注入 Worker）
 *   - calcKernel()           进程内单例（主线程直算路径用）
 *   - CALC_KERNEL_VERSION    版本串，与内核自报的 version 必须一致（有断言）
 *
 * 版本史：1 = 首版（比较器内逐次字符串转换 + locale 解析）；2 = 合并 S6.1
 *         「扁平键 + Number 快路径 + 预编译 Collator」后的口径，键改由调用方
 *         扁平化传入；A 树移植后逐条核对现行 model.js 的 sortValCmp，
 *         并保留“双字符串直接比较、混排才转字符串”的现行细节。
 *
 * 依赖：无（只用语言内置对象，含 Intl.Collator；这是能注入 Worker 的前提，
 *       不是巧合。Collator 不可用时降级为字典序比较，写法与 model.js 侧同套）
 * =========================================================================== */
const CALC_KERNEL_VERSION = 'calc-kernel/2';

function calcKernelBuild() {
  /* 版本串写成字面量而不是引用外部常量：toString() 出来的源码必须自包含 */
  const VERSION = 'calc-kernel/2';

  /* 文本通道的进程内唯一排序器：「每次比较都做一遍 locale 解析」是排序热路径上
     最大的一笔固定成本，构造一次即可摊平。宿主不支持时降级为字典序比较——降级
     分支只在极老宿主上走到，写法与 model.js 侧保持同一套，因此两侧结果仍一致。
     构造放进 try：某些实现上内置对象存在但构造会抛。 */
  let collator = null;
  try {
    if (typeof Intl === 'object' && Intl !== null && typeof Intl.Collator === 'function') {
      collator = new Intl.Collator(undefined, { sensitivity: 'variant' });
    }
  } catch (e) { collator = null; }

  function textCmp(x, y) {
    if (collator) return collator.compare(x, y);
    return x < y ? -1 : (x > y ? 1 : 0);
  }

  /* 扁平键比较。a / b 是原始下标，用于并列时定序（等价于原生 sort 的稳定性，
     但显式写出后不依赖引擎实现，主线程与 Worker 两侧必然一致）。
     · 空值（null / undefined）恒排最后，与 desc 无关；
     · 双数值走数值通道，完全不进文本比较；
     · 双字符串 / 混排统一转字符串后走唯一排序器；
     · desc 只对非空结果取反；
     · 并列（含 r === 0）按原始下标升序。 */
  function cmpKeys(a, b, ka, kb, desc) {
    const ea = (ka === null || ka === undefined), eb = (kb === null || kb === undefined);
    if (ea || eb) {
      if (ea && eb) return a - b;
      return ea ? 1 : -1;
    }
    let r;
    if (typeof ka === 'number' && typeof kb === 'number') {
      r = ka === kb ? 0 : (ka < kb ? -1 : 1);
    } else if (typeof ka === 'string' && typeof kb === 'string') {
      r = textCmp(ka, kb);
    } else {
      r = textCmp(String(ka), String(kb));
    }
    if (r !== 0) return desc ? -r : r;
    return a - b;
  }

  function sortIndex(keys, desc) {
    if (!keys || typeof keys.length !== 'number') throw new Error('sortIndex 需要 keys 数组');
    const n = keys.length, idx = new Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    idx.sort(function (a, b) { return cmpKeys(a, b, keys[a], keys[b], !!desc); });
    return idx;
  }

  function aggregate(nums) {
    const n = (nums && typeof nums.length === 'number') ? nums.length : 0;
    let count = 0, sum = 0, min = null, max = null;
    for (let i = 0; i < n; i++) {
      const v = nums[i];
      /* 只认有限数值：NaN 自比不等，±Infinity 显式排除，字符串与空值一律跳过 */
      if (typeof v !== 'number' || v !== v || v === Infinity || v === -Infinity) continue;
      count++; sum += v;
      if (min === null || v < min) min = v;
      if (max === null || v > max) max = v;
    }
    return { count: count, sum: sum, min: min, max: max, avg: count ? sum / count : 0 };
  }

  function run(task, payload) {
    payload = payload || {};
    if (task === 'sortIndex') return sortIndex(payload.keys, payload.desc);
    if (task === 'aggregate') return aggregate(payload.nums);
    throw new Error('未知计算任务：' + task);
  }

  return { version: VERSION, sortIndex: sortIndex, aggregate: aggregate, run: run };
}

let calcKernelSingleton = null;

/* 主线程直算用的单例：与 Worker 里注入的是同一个函数体，因此两侧结果一致。
   单例懒构造，纯计算不持有任何工作表状态（只吃载荷、只吐结果）。 */
function calcKernel() {
  if (!calcKernelSingleton) calcKernelSingleton = calcKernelBuild();
  return calcKernelSingleton;
}
