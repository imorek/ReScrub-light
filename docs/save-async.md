# S6.12 保存路径异步化（紧凑快照 v2 按行块产出）

> 状态：已完成（2026-12-18）
> 相关：`docs/snapshot-v2.md`、`docs/snapshot-async.md`、`docs/async-ui-wiring.md`

## 1. 背景

S6.7 已经把 v1 快照做成了异步分片，但**保存路径并不用 v1**——
内部持久化用的是紧凑格式 v2（体积约 1/5、JSON.parse 快一个量级），
所以保存时仍然是同步的 `snapshotCompact()`，30 万行 × 4 列时独占主线程约 0.57 s。

v2 与 v1 的结构不同，这正是它此前无法直接分片的原因：

- v1 是**行序平铺**：`{"0_0":{...},"0_1":{...},...}`，天然按行块切分；
- v2 是**列式**：`cols[c][r] = 值`，一列一个数组。

## 2. 改动

### 2.1 `sheetCompactJsonIntoAsync()`（`js/snapshot-v2.js`）

与同步版**逐字节等价**，但两处重活都按行块切分：

| 阶段 | 内容 | 切分方式 |
| --- | --- | --- |
| 列长度计算 | 每列最后占用行 | 从后往前扫（本来就快） |
| **值数组** | `cols[c]` 每列的值数组 | 每 5 万行一批 `JSON.stringify` |
| **稀疏层** | `extras.f/s/cmt/err/link/empty` | 每列内按行块让出 |

### 2.2 一处性能陷阱：逐元素 `JSON.stringify` 会慢一个量级

第一版实现是**逐元素** `JSON.stringify(value)` 再 `parts.push(',')`，
结果比同步版慢 155%（1191 ms vs 575 ms）。

原因：同步版对整列做**一次** `JSON.stringify(arr)`（一次 C++ 调用），
逐元素版本则是 120 万次 JS→C++ 往返。

修正：按**行块**（1 万行）批量 `JSON.stringify(buf)`，再把内层文本
（去掉外层方括号）拼进结果。输出与整数组 `JSON.stringify` 完全等价：

```
JSON.stringify(["a","b"])  →  ["a","b"]
内层文本 "a","b" 拼接后      →  ["a","b"]   ✓
```

修正后：async 924 ms（同步 568 ms，**+63%**），最长独占 **24 ms**。

### 2.3 `snapshotCompactAsync()` 与 `snapshotCompactJSONAsync()`

`js/history.js` 新增 `snapshotCompactAsync(opts)`，
`js/snapshot-v2.js` 新增 `snapshotCompactJSONAsync(arr, cur, opts)`，
支持 `sliceMs` / `yieldTo` / `signal`（取消）。

**进入时若信号已取消，立即拒绝**，不做无谓的序列化。

### 2.4 保存路径接入（`js/backend.js`）

`saveWorkbookIDB()` 改用异步紧凑快照，并在保存期间**置忙碌闸门**：

```js
if (typeof rsSetBusy === 'function') rsSetBusy(true);
return takeSnapshot().then(function (json) {
  /* …写 IndexedDB / localStorage… */
}).then(function (where) {
  if (typeof rsSetBusy === 'function') rsSetBusy(false);
  return where;
}, function (e) {
  if (typeof rsSetBusy === 'function') rsSetBusy(false);
  throw e;
});
```

忙碌闸门是**必需的**：异步快照期间用户若编辑了单元格，
存下来的快照就与用户看到的不一致。闸门在成功与失败两条路径上都恢复。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；负载 30 万行 × 4 列（含公式/样式/批注/空值格）。
心跳探针（1 ms 间隔计时器）测最长主线程独占。

| 指标 | 同步 `snapshotCompact()` | 异步 `snapshotCompactAsync()` |
| --- | --- | --- |
| 输出体积 | 13 964 124 B | **逐字节一致** |
| 总耗时 | 568 ms | 924 ms（+63%） |
| **最长主线程独占** | **568 ms（0 次心跳）** | **24 ms** |
| 取消 | 不支持 | 支持（已取消则立即拒绝） |

作为对照，v1 快照（`docs/snapshot-async.md`）在同负载下：
878 ms / 最长独占 840 ms → 950 ms / 最长独占 58 ms（+8%）。

## 4. 验收口径与测试

`test/snapshot-v2.assert.js` 由 12 条增至 **17 条**（既有断言零修改），新增 5 条：

1. 异步紧凑快照与同步版**逐字节一致**；
2. 含公式/样式/批注/空值格时仍逐字节一致；
3. 异步紧凑快照可正常恢复且内容一致；
4. 异步紧凑快照期间**事件循环得到执行**（用 6 万行数据确保真的触发了让出）；
5. 已取消的信号**立即拒绝**并给出明确取消消息。

完整 `bash test/ci.sh` 全部通过。

## 5. 仍未解决的部分（诚实记录）

- **+63% 的总耗时增量**是异步化的代价。紧凑快照的稀疏层阶段要对**每个格子**
  做 6 次存储读取（`existsRC` + `readV/readF/readS/readCmt/readErr/readLink`），
  这部分与同步版同量，无法靠分片减少。分片只解决「独占」不解决「总量」。
- 若要同时减少总量，需要改稀疏层的产出方式（例如按列块批量读字段索引，
  而不是逐格调用读取接口），属后续独立任务。
- **填充 / 流程包 / 记录器**仍用同步 `snapshot()`：这些场景要求「一个瞬时状态」，
  异步化会引入取数窗口，需先定义一致性口径。
