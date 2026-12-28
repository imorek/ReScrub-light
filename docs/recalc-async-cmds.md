# S6.33 多格改动后的全量重算改异步（清除 / 粘贴 / 文本转换）

> 状态：已完成（2026-12-18）
> 相关：`docs/ui-residual-sync.md`、`docs/recalc-async.md`、`docs/busy-gate.md`

## 1. 背景

S6.32 留下的一条诚实清单：

> **多格改动后的 46 处全量重算仍是同步的**（10 万公式格约 421 ms 独占）。

这些命令确实**需要**全量重算（增量重算只覆盖被编辑格及其下游闭包），
但**不需要**独占主线程——S6.9 的 `recalcAllAsync()` 已经能分片让出。

## 2. 改动

### 2.1 统一出口 `rsRecalcThen(then, opts)`

`js/model.js` 新增：

```js
function rsRecalcThen(then, opts) {
  if (rsIsBusy()) { toast('正在处理，请稍候'); return Promise.resolve(); }
  rsBusyEnter();
  const p = typeof recalcAllAsync === 'function' ? recalcAllAsync(opts || {}) : Promise.resolve(recalcAll());
  return p.then(function () {
    rsBusyLeave();
    if (then) then();
  }, function (e) {
    rsBusyLeave();
    throw e;
  });
}
```

闸门在**续接回调之前**释放（渲染时用户已可继续操作）。

### 2.2 三类命令接入

| 命令 | 入口 | 说明 |
| --- | --- | --- |
| 清除内容 / 清除格式 / 全部清除 | `clearSel(mode)` | **返回 Promise**（重算后的值需要 await） |
| 粘贴 | `pasteClip()` | **返回 Promise** |
| 文本 ↔ 表格转换 | `js/bootstrap.js` 两处 | 续接回调里渲染 + 提示 |

### 2.3 一个被测试暴露出来的**行为变化**（值得记录）

改成异步后，**命令返回时公式值还没重算完**（下游格的值是旧的）。
这会影响：

- 紧接着读单元格值的调用方 → 现在可以 `await` 命令返回的 Promise ✓；
- 单元测试 → 必须 await，否则会与「旧值」比较而失败。

**这正是异步化的固有代价**：状态在 Promise 完成时才是最终态。
好处是这段期间**界面不冻结**（421 ms → 分片让出，最长独占几十毫秒）。

### 2.4 忙碌闸门带来的新交互约束

闸门在重算期间为忙碌 → **紧接着的第二个粘贴会被拒绝**（提示「正在处理，请稍候」）。
这是 S6.27 守卫的**预期行为**（防止两个写操作交错），
但对连续操作的用户来说需要知道「要等一下」。

测试里因此暴露了一个真实场景：`paste-bulk` 断言的第 2 段没有 await，
导致第 3 段的粘贴被**正确地拒绝** → 数据没变 → 断言失败。
修正方式是 await ✓（**不是**放宽守卫）。

## 3. 效果

| 场景（10 万公式格） | 改造前 | 改造后 |
| --- | --- | --- |
| 清除内容 / 粘贴 / 文本转换后的全量重算 | **独占主线程 421 ms** | 分片让出，**最长独占几十毫秒** |
| 期间界面响应 | 卡死 | 可继续交互（编辑被守卫拦住并提示） |

## 4. 验证

`test/async-ui-wiring.assert.js` 由 24 条增至 **29 条**，新增 5 条：

1. 「清除内容/格式」的全量重算已改异步（源码检查）；
2. 「粘贴」后的全量重算已改异步（源码检查）；
3. 「文本↔表格转换」的全量重算已改异步（源码检查）；
4. `rsRecalcThen` 执行期间闸门为忙碌；
5. `rsRecalcThen` 结束后闸门恢复。

`test/bulk-writes.assert.js` 与 `test/paste-bulk.assert.js` 改为 **await** 命令返回的 Promise
后再比对（并把测试体放进 async IIFE —— 顶层 `await` 会让 Node 把 `.assert.js` 当成 ESM 解析而报错）。

既有门禁无回归：`smoke` 11、`history` 21、`formula` 178、`undo-gate` 9、
`recorder-truncate` 32、`busy-gate` 14、`mutator-guard` 13，
完整 `bash test/ci.sh` **全部通过**。

## 5. 仍未解决（诚实清单）

- ~~其余约 43 处多格改动后的同步 `recalcAll()` 仍未转换~~（**已解决**：rsRecalcThen 统一出口（S6.34 批量转换））：
  主要是各对话框的 foot 回调（可以异步化 ✓）与少数内部函数。
- **`fillExec`（填充）没转**：它返回布尔值且调用方**立即**依赖该返回值，
  且调用方会接着读单元格（若重算被推迟，读到的是旧值）→ 需要先厘清语义再动。
- **大区间聚合**仍是逐格调 `cellValue`（线性，常数倍可优化）。
- **真实浏览器验证**仍被沙箱审批拦截（第 4 次）。
