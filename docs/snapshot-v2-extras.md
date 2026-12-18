# S6.14 紧凑快照 v2 稀疏层改为按列块直读（保存总耗时 −74%）

> 状态：已完成（2026-12-18）
> 相关：`docs/snapshot-v2.md`、`docs/save-async.md`、`docs/next-recommendation.md`

## 1. 问题

S6.12 把保存路径改成异步分片后，暴露出一个此前被掩盖的事实：
**紧凑快照 v2 的稀疏层是保存耗时的主要成本**，而且它花在了**几乎毫无价值的逐格调用**上。

旧实现对列内每一行都做：

```js
if (!st.existsRC(r, c)) continue;
const val0 = st.readV(r, c), f0 = st.readF(r, c), s0 = st.readS(r, c),
  cmt0 = st.readCmt(r, c), err0 = st.readErr(r, c), link0 = st.readLink(r, c);
```

30 万行 × 4 列 = **120 万格 → 约 720 万次跨层访问器调用**，
而其中绝大多数格**一个稀疏字段都没有**（没有公式、没有样式、没有批注、没有错误、没有链接）。

## 2. 改动：按「列 × 块」直读

`js/snapshot-v2.js` 新增两个辅助件：

- `snapshotV2LiveRows(st)`：把 live 里的行按列分桶（live 可能有百万级，只遍历一次）；
- `snapshotV2ColumnCursor(st, c, n, liveRows, extras, fields)`：一列的稀疏字段扫描游标，
  每次 `step()` 处理**一个列块**（或一批块外的 live 独占行）。

扫描规则：

1. **整块跳过**：块内 `f/s/cmt/err/link/empty` 全为 `null` 且块内没有 live 行时，
   该块不可能有稀疏字段——整块跳过（这是主要收益来源）；
2. **块内直读**：逐行直接读 `blk.f[i]` / `blk.s[i]` / `blk.cmt[i]` / `blk.err[i]` / `blk.link[i]`
   与 `blk.tag[i]` / `blk.num[i]` / `blk.vstr[i]`，**不再经过访问器**；
3. **存在性口径不变**：live 里有该格就算存在；块内用 `blkOcc(blk, i)` 判定
   （含「存在但全空」的 `empty` 位）。

同步版 `sheetCompactJsonInto()` 与异步版 `sheetCompactJsonIntoAsync()` **共用同一个游标**，
输出因此必然一致。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；负载 30 万行 × 4 列（含每 1000 行一个公式格）。
心跳探针（1 ms 间隔计时器）测最长主线程独占。

| 指标 | 改造前 | 改造后 | 变化 |
| --- | --- | --- | --- |
| **同步 `snapshotCompact()`** | 568 ms | **149 ms** | **−74%** |
| **异步 `snapshotCompactAsync()`** | 924 ms | **166 ms** | **−82%** |
| 异步最长主线程独占 | 24 ms | 22 ms | 持平 |
| 输出体积 | 13 964 124 B | 13 959 618 B | 持平（数据集差异，见下） |
| 同步/异步输出一致性 | 一致 | **逐字节一致** | 保持 |

> 两行的字节数不同是因为两次测量的数据集不同（后者没有额外的空值格与样式格）。
> 关键恒等式是**同一次运行内 `snapshotCompact() === snapshotCompactAsync()`**，
> 以及新旧实现之间的 A/B 对拍（见 §4）。

### 附带影响

S6.12 记录的「异步化总耗时 +63%」这一代价**基本消失**：
改造前同步 568 / 异步 924（+63%），改造后同步 149 / 异步 166（**+11%**）。
原因是异步版原本要为「分片 + 每行块批量 stringify」付出额外代价，
而现在单次同步只需 149 ms，分片本身的边际成本随之变小。

**这也让「整簿快照 ≤300 ms」的目标第一次变得可达**：
v2 紧凑快照 149 ms 已远低于 300 ms（v1 外部契约快照仍约 880 ms，见 `docs/snapshot-async.md`）。

## 4. 正确性验证

### 4.1 文件级 A/B 对拍（一次性）

把改造前的 `js/snapshot-v2.js`（`git show HEAD:js/snapshot-v2.js`）与新版放进两个独立 vm 上下文，
喂**同一批随机数据**（含不存在格、存在但全空格、公式、样式、批注、错误、链接、多表），
比较完整快照字符串：

```json
{"cases":3,"mismatches":0}
```

### 4.2 永久回归断言（`test/snapshot-v2.assert.js`，12 → 21 条）

新增 2 条：

- **稀疏层两次采集结果一致**；
- **稀疏层与旧「逐格访问器」口径逐字节一致**——测试里把旧算法原样写了一份做对拍，
  比对着快照文件更稳（旧实现会随仓库演进消失）。

新增用例同时覆盖：1 表 / 2 表、单表列数 5 / 4、随机密度下不存在格、
存在但全空格、公式、样式、批注、错误码、超链接。

> 对拍过程中发现并修正了**测试自身**的一个错误：
> 旧算法副本里 `err` 的默认值写成了 `''`，而真实常量 `SNAP_V2_DEFAULTS.err` 是 `null`
> （`readErr` 对无错误码返回 `null`）。这类偏差正是对拍要抓的东西。

## 5. 回归与门禁

- `test/snapshot-v2.assert.js` 21/21；
- `test/snapshot.assert.js` 20/20、`test/undo-gate.assert.js` 9/9、`test/idb.assert.js` 16/16、
  `test/restore-bulk.assert.js` 11/11 无回归；
- 完整 `bash test/ci.sh` **全部通过**，基线对比 PASS。

## 6. 仍未解决

- **v1 外部契约快照**（`snapshot()`）仍是约 880 ms / 63 MB JSON：
  它被流程包、记录器、填充回退共同消费，改格式会破坏这些契约；
  v2 优化**不覆盖**它。若要继续压 v1，需要另立契约级任务。
- 稀疏层的**内存**特征未变（extras 数组仍需在输出前整体驻留）；
  大工作簿下这部分内存与 extras 条目数成正比，属独立议题。
