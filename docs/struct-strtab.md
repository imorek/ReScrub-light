# S6.36 结构操作：共享字符串表 + 差分预检早退（整表搬移再快 16%）

> 状态：已完成（2026-12-18）
> 相关：`docs/struct-async.md`、`docs/undo-memory.md`、`docs/legacy-memo.md`

## 1. 背景

S6.16 把行列结构操作改成异步分片后，**最长主线程独占**降到 98 ms，
但**总耗时**仍是 3.4 秒（用户虽然不卡死，但仍要等）。
本阶段把「等待」也压一压。

## 2. 分段剖析

先量清楚 3.4 秒花在哪（30 万行 × 4 列，120 万格）：

| 环节 | 耗时 |
| --- | --- |
| `relayoutCellsAsync`（整表搬移 + 240 万次 `markDirtyKey`） | 1337 ms |
| `pushUndoAsync`（结算脏键差分 / 建基线） | 1197 ms |
| `insertRowsAsync` 整体 | **3402 ms** |

再把「整表搬移」拆细：

| 阶段 | 耗时 | 增量 |
| --- | --- | --- |
| 只遍历（`unpack` + 空回调） | 136 ms | — |
| + 坐标映射 | 211 ms | +75 ms |
| + `putBulk`（写列块） | 731 ms | **+520 ms** |
| + 两次 `markDirtyKey`（字符串拼接） | 768 ms | +37 ms |

**`putBulk` 是最大头（+520 ms）** —— 因为整表搬移建的是一张**新表**，
每个格的字符串都要重新 `addStr` 进新表的 `strMap`：120 万次 Map 查找 + 数组增长。

## 3. 改动

### 3.1 共享字符串表（S6.36）

```js
const s = CS(), old = s._store, nst = new SheetStore(MAXR, MAXC);
nst.strTab = old.strTab; nst.strMap = old.strMap;   // 共享
```

理由：搬移后**旧表整体被丢弃**，而新表需要的字符串集合与旧表**完全相同**
（搬移只是改坐标，不改内容）—— 直接共用同一份表即可，
既省掉 120 万次字符串重新驻留，也省掉一份 strTab 的内存。

同步版 `relayoutCells` 与异步版 `relayoutCellsAsync` 都改了。

### 3.2 差分预检早退（S6.37）

同步版 `opsFromDirty` 的「超限预检」原来用 `forEach` + `return`：

```js
keys.forEach(function (k) {
  if (changed > limit) return;    // ← 只能「跳过本个」，不能「停下」
  ...
});
```

于是即使第 8 万个键就已经确认「这层必然超限」，**剩下的 230 万个键仍被逐个走一遍**。
改成可 `break` 的 `for` 循环即可真正停下。

（异步版 `opsFromDirtyAsync` 早就有 `break` ✓，这次把同步版对齐。）

## 4. 效果

| 指标 | 改造前 | 改造后 | 变化 |
| --- | --- | --- | --- |
| `relayoutCellsAsync`（整表搬移） | 1337 ms | **970 ms** | **−27%** |
| `insertRowsAsync` 整体 | 3402 ms | **2870 ms** | **−16%** |

## 5. 验证

`test/struct-async.assert.js` 由 13 条增至 **15 条**，新增 2 条：

1. **整表搬移后字符串表长度不变**（共享而非重新驻留）；
2. 共享字符串表后搬移内容仍可读出（共享表不能串味）。

既有门禁无回归：`struct-differential` 9、`struct-async` 15、`gridgrow` 27、
`undo-gate` 9、`history` 21、`smoke` 11，完整 `bash test/ci.sh` **全部通过**。

## 6. 仍未解决（诚实清单）

- **剩下的 ~1.2 秒是「建撤销基线」**：把 120 万个格的结构存进一个 Map
  （`structOfSheetsAsync`），这是**当前撤销模型**（按格记差分）的固有成本。
  更彻底的做法是让**超限的大改动**改存一份**快照**（v2 约 12.7 MB）而不是逐格差分
  —— 既省内存（Map 版约 300 MB）又让这类操作**可撤销**（现在会被标成 degraded 而不可撤销）。
  属**撤销模型的架构级改动**，本阶段未做。
- **脏键本身仍是字符串**：每次搬移产生 240 万个 `名字\u0001行_列` 字符串。
  改成数字下标可以省掉这批分配，但会牵动整个撤销/差分接口，属同一类架构改动。
