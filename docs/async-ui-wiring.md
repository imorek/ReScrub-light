# S6.11 把异步能力接入界面层（忙碌闸门 + 排序/重算切异步）

> 状态：已完成（2026-12-18）
> 相关：`docs/snapshot-async.md`、`docs/recalc-async.md`、`docs/sort-async.md`

## 1. 为什么要单独做这一步

S6.7 / S6.9 / S6.10 只是**交付了能力**：函数都在，但界面上的按钮仍走同步路径，
用户感受不到任何变化。这一步把能力接到界面上，并解决异步化带来的新问题。

## 2. 新问题：异步化打开了「用户插队」的窗口

同步版排序是**一整段连续同步代码**——从取数到写回，用户根本没有机会插进来。
异步分片后，取数与写回之间多了几十次让出，用户**可以在这段时间里编辑单元格**，
而写回阶段会把这些格子覆盖掉——**静默丢数据**。

### 解决办法：全局忙碌闸门

`js/model.js` 新增：

```js
let rsBusy = false;
function rsSetBusy(v) { rsBusy = !!v; }
function rsIsBusy() { return rsBusy; }
```

并在**数据写入口**拦截：

- `setCellInput()`（`js/formula.js`）：忙碌时拒绝写入并提示「正在处理，请稍候」；
- `undo()` / `redo()`（`js/history.js`）：忙碌时拒绝并提示。

用「拒绝 + 明确提示」而不是「静默忽略」，用户能知道发生了什么。

## 3. 接入点

| 入口 | 改动 |
| --- | --- |
| 命令层 `sortAsc` / `sortDesc`（`js/commands.js`） | 改走 `rsSortAsync()` |
| 排序对话框「确定」（`js/dialogs.js`） | 改走 `rsSortAsync()`，排序完成后再提示 |
| 打开文件 / 导入完成后的整簿重算（`js/bootstrap.js`） | `recalcWorkbookAll()` → `recalcWorkbookAllAsync()` |
| JSON 导入后的重算（`js/backend.js`） | `recalcAll()` → `recalcAllAsync()` |

`js/charts.js` 新增统一入口：

```js
function rsSortAsync(colIdx, desc, hasHeader, ns, doneMsg) {
  if (rsIsBusy()) { toast('正在处理，请稍候'); return; }
  rsSetBusy(true);
  pushUndo();                       /* 与原同步路径保持一致：命令层先入一层 */
  const p = doSortAsync(colIdx, desc, hasHeader, ns, {});
  return p.then(function () {
    rsSetBusy(false);
    toast(doneMsg || '排序完成');
  }, function (e) {
    rsSetBusy(false);              /* 失败也必须恢复闸门，否则用户被永久锁死 */
    toast('排序失败：' + (e && e.message ? e.message : e));
    throw e;
  });
}
```

**闸门必须在成功与失败两条路径上都恢复**——否则一次异常就把整个应用锁死。
这一条由断言专门锁定。

## 4. 尚未接入的部分（诚实记录）

- **保存路径**（`saveWorkbookIDB`）仍用同步 `snapshotCompact()`：
  紧凑快照 v2 是**列式**的（每列一个值数组），列内无法像 v1 那样按行块切分，
  30 万行时单列就是 160 ms。要分片需要把 v2 也改成「按列块产出」，
  属独立任务。v1 的 `snapshotAsync()` 已就绪，但保存路径用的是 v2。
- **填充、流程包、记录器**等仍用同步 `snapshot()`：这些场景要求「一个瞬时状态」，
  异步化会引入取数窗口，需先定义一致性口径。
- 结构搬移 / 筛选的全表操作尚未分片（能力框架已具备，可直接复用）。

## 5. 验收口径与测试

新增 `test/async-ui-wiring.assert.js`（21 条，全部通过）：

1. 忙碌闸门接口已就绪；
2. 初始状态为不忙碌；
3. 闸门可置为忙碌 / 可复位；
4. **忙碌期间的编辑被拒绝（数据未变）**；
5. 忙碌期间的编辑给出明确提示；
6. **忙碌期间的撤销被拒绝（数据未变）**；
7. 不忙碌时编辑正常生效；
8. 不忙碌时撤销正常生效；
9. 排序进行中闸门为忙碌；
10. **排序结束后闸门恢复**；
11. 排序完成后给出提示；
12. 异步排序入口的结果确实有序；
13. 排序失败时错误向上抛出；
14. **排序失败后闸门仍然恢复（不会把用户锁死）**；
15. 排序失败给出明确提示；
16. 命令层 `sortAsc` 已切到异步入口；
17. 命令层 `sortDesc` 已切到异步入口；
18. 排序对话框已切到异步入口；
19. 导入完成后的整簿重算已切到异步版本；
20. JSON 导入后的重算已切到异步版本；
21. （汇总项）全部通过。

完整 `bash test/ci.sh` 全部通过。

## 6. 下一步

「全表操作异步化」的能力层与接入层都已完成，剩下的按优先级：

1. **保存路径异步化**：需要把紧凑快照 v2 改成按列块产出（新增 `snapshotCompactAsync`）；
2. **结构搬移 / 筛选**的全表操作复用同一分片框架；
3. **填充 / 流程包 / 记录器**的快照一致性口径定义（涉及「瞬时状态」语义）；
4. 之后再评估 Worker 化。
