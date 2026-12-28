# S6.43 —— 后台计算通道端到端验证，并修掉一个「静默失效」的缺陷

> 状态：已完成（2026-12-19）
> 相关：`docs/browser-verify.md`、`docs/cross-review-1bf49f9.md`

## 0. 起因

S6.37 在真实浏览器里验证过「Blob 内联 Worker **能不能跑**」（探针 PASS ✓），
但**从未跑通本项目自己的 `js/calc-worker.js` 实际链路** ✗。

这个缺口特别危险：通道真跑不通时，排序 / 大选区统计会**静默回退主线程** ——
**功能完全正常**，只是「后台线程」这个加速项从未生效 ✗✗。
这是最难发现的一类假象（没有报错、没有异常，只是慢）。

## 1. 发现的缺陷：能力探测恒为 false

`js/calc-worker.js` 的通道探测：

```js
function canConstruct() {
  return typeof Worker === 'function' && typeof Blob === 'function' &&
    typeof URL === 'object' && URL !== null && typeof URL.createObjectURL === 'function';
}
```

**`URL` 是构造函数**（`typeof URL === 'function'`），不是对象 ✗
→ 这个判断**恒为 false** ✓
→ 通道探测永远失败 ✓
→ 后台计算（排序次序计算、大选区统计）**全部静默回退主线程** ✗✗。

### 为什么以前没发现

| 层面 | 为什么漏掉 |
| --- | --- |
| Node 基准 | Node 里 `typeof URL` **也是** `'function'` ✓ → 通道同样探测失败 ✓ → 但 Node 基准量的是「总耗时」，回退后功能正常 ✓ → 数字看不出「本该走后台」✗ |
| Node 单元测试 | 旧用例只测了**回退路径**与源码自包含性 ✓，没有构造「浏览器式环境」验证探测能通过 ✓ |
| 真实浏览器 | S6.37 只验证了「Blob Worker 能不能跑」这个**前提** ✓，没跑我们的链路 ✓ |

## 2. 修法

```js
function canConstruct() {
  return typeof Worker === 'function' && typeof Blob === 'function' &&
    typeof URL !== 'undefined' && URL !== null && typeof URL.createObjectURL === 'function';
}
```

直接检查 `URL.createObjectURL` 是不是函数 ✓（那才是真正需要的）✓。

## 3. 真实浏览器端到端验证（新脚本 `test/browser/app-worker.js`）

在 headless Firefox 162 里实测：

| 检查项 | 结果 |
| --- | --- |
| 通道探测 | **available: true**（"可用（Blob 内联 Worker）"）✓ |
| `sortIndex` 任务 | **workerJobs +1 / fallbackJobs +0** ✓ → 真的走了 Worker ✓ |
| Worker 结果 vs 主线程直算 | **逐元素相同** ✓ |
| 下标是完整排列 | ✓ |
| 纯数值子序列非降 | ✓（10000 个文本键 + 10000 个数值键） |
| `aggregate` 任务 | 走 Worker ✓，sum/min/max **全部正确** ✓ |
| 应用层 1.2 万行排序 | **次序计算交给了后台** ✓（workerJobs +1）✓ |
| 排序结果正确性 | ✓ |
| 排序后 live 活对象 | **1** ✓（S6.40 的效果在浏览器里也成立 ✓） |
| 大选区统计（3.6 万格） | **也走了后台** ✓（第 4 个 worker 任务 ✓） |
| 收尾检查 | `pending: 0` ✓（无卡住的任务 ✓）、`workerJobs + fallbackJobs === jobs` ✓ |
| 应用错误日志 | error = 0 ✓ |

> 4 个任务 **全部** 走真实 Worker，**零回退** ✓。

### 一个测试方法论要点

Marionette 的 `executeScript` 跑在**沙箱**里：它能看到页面全局对象的属性，
但**看不到页面脚本里的 `const`/`let` 词法绑定** ✗
—— 所以 `typeof CalcWorker` 在沙箱里是 `'undefined'` ✗
（`CalcWorker` 是 `const`），必须用 `window.eval('CalcWorker')`
在**页面自己的全局作用域**里取 ✓。

这差点被误判成「应用里 Worker 通道没加载」✗ —— 实际是**测试取不到** ✓。

## 4. Node 侧回归门禁

新增 `test/calc-worker-probe.assert.js`（14 条）——
用**假的浏览器环境**（Worker / Blob / URL 桩，Worker 会真的回包）验证：

1. 浏览器式环境下通道探测通过（URL 是构造函数也算支持）✓；
2. 探测确实构造了一个 Worker ✓；
3. 状态里说明通道可用 ✓；
4. 任务走了 Worker 路径（不是回退主线程）✓；
5. 没有发生回退 ✓；
6. Worker 回包长度正确 ✓；
7. Worker 结果与主线程直算逐元素相同 ✓；
8. 降序时也逐元素相同 ✓；
9. Worker 出错时回退主线程 ✓；
10. 回退后仍拿到正确结果 ✓；
11. 没有 Worker 时探测返回 false（不抛）✓；
12. 探测失败时任务仍能完成 ✓；
13. **源码里不再有 `typeof URL === 'object'`**（只看代码，不看注释 ✓）✓；
14. 能力判断改为直接检查 `URL.createObjectURL` 是函数 ✓。

第 13/14 条是**防复发的源码门禁** ✓：以后谁再写出 `typeof URL === 'object'`
会被 CI 挡住 ✓✓。

## 5. 这次修复的实际收益（诚实口径）

修好后，**在真实浏览器里**：

- 大规模排序的「次序计算」不再占用主线程 ✓（12 000 行排序 ✓）；
- 大选区统计（≥ 20 000 格）不再占用主线程 ✓（36 000 格选区 ✓）。

**未做前后耗时对比** ⚠️：本机 headless Firefox 的性能噪声较大，
且此前通道从未生效，没有可比的「之前」数据 ✗；
所以这里只断言**行为确实改变**（workerJobs 计数 ✓），**不报收益百分比** ✓。

## 6. 仍未解决（诚实清单）

- **Node 侧的排序/统计仍然全程主线程** ✗（Node 没有浏览器 Worker 语义，
  本项目的 Worker 通道按设计只在浏览器里启用 ✓）；
- 本机浏览器的 ~~IndexedDB 与 localStorage 都不可用~~（**已解决**：Chrome 下 IndexedDB 可用已实测（S6.43）） ✗
  （详见 `docs/save-real.md`）→ 持久化路径仍未真机验证 ⚠️；
- 通道的**超时**（8 s）与**取消**路径只在 Node 侧测过 ✓，
  真实浏览器里的超时/取消尚未专门验证 ⚠️。
