# S6.46 全表写操作单一入口互斥（rsRunWrite）

> 状态：**已完成**（2026-12-20）。配套断言 `test/write-mutex.assert.js`（13 条，进 CI 第 6 步）。

## 起因

忙碌闸门是**计数器 + 逐入口手工配对**（`rsBusyEnter/rsBusyLeave`）：两个全表异步操作
可重叠执行（保存与排序同时跑），且任何入口漏配一次 leave 就把用户永久锁死。
守卫只能靠源码级断言（mutator-guard）逐入口抽查，是约定而非结构保证。

## 做法（js/model.js）

```js
let rsWriteChain = Promise.resolve();
function rsRunWrite(label, fn, opts) {
  opts = opts || {};
  if (typeof rsBusyEnter === 'function') rsBusyEnter();   /* 调用即置闸：排队期间也挡住编辑 */
  const run = rsWriteChain.then(function () {
    return Promise.resolve()
      .then(function () { return fn(opts.signal); })
      .then(v → leave + return, e → leave + throw);
  });
  rsWriteChain = run.then(function () {}, function () {});  /* 链尾只挂不 reject 的尾巴 */
  return run;
}
```

- **FIFO promise 链串行化**：并发调用按发起顺序执行，第二个等第一个结束才启动；
- **调用即置闸**：排队等待期间闸门也为真（快照一致性从发起点开始保证）；
- **失败不卡死**：链尾挂不 reject 的尾巴，一次写失败不影响后续所有写操作；
- 闸门计数降为兼容层（由入口自动 enter/leave），`rsSetBusy` 旧调用点保留。

## 迁移的入口（源码级检查在 write-mutex / busy-gate 断言里）

| 入口 | 文件 | 原实现 |
|---|---|---|
| `rsRecalcThen`（清除内容/粘贴/文本转换等全量重算） | model.js | 手工查闸+enter（且首版有重复定义影子副本，一并删除） |
| `rsStructureAsync` / `relayoutCellsAsync` | structure.js | 手工查闸+enter |
| `rsSortAsync` → `doSortAsync` | charts.js | 手工查闸+enter |
| `saveWorkbookIDB` / `saveWorkbookNamed` | backend.js | 手工查闸+enter（S6.26 的「先查后进」语义由串行化结构性取代：并发保存排队而非拒绝，快照仍取整簿一致点） |

手工配对清零：structure.js / charts.js 的 `rsBusyEnter()` 调用已归零
（backend.js 的两处保存也全部改走入口）。

## 语义变化（有意）

- 并发全表写从「拒绝 + toast 正在处理」改为**排队串行**——用户体验更顺，
  且不再有「操作进行到一半时拍下的半状态快照」风险；
- 单格编辑不进互斥链（保持即时响应），写操作期间的编辑由忙碌闸门挡住。

## 断言（13 条）

串行化时序（b 等 a 结束）/ 失败后链恢复且原因原样传递 / 调用即置闸与执行期间
闸门为真、结束后归零 / signal 透传 / 四个入口源码级委托 rsRunWrite /
重复定义已删 / 已迁移入口手工配对清零。`busy-gate.assert.js` 的三条旧断言
（保存路径「先查后进」）同步更新为新不变量。
