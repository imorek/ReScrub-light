# S6.5 批量写块（一次事务写全部冷块）

> 状态：已完成（2026-12-17）
> 相关：`docs/block-overflow.md`、`docs/block-manifest.md`、`docs/mem-watch.md`

## 1. 问题

S6.4 引入自动换出后，冷块写回路径是**每块一次 `put`**：

```js
// 旧路径（js/block-overflow.js）
for (const plan of plans) {
  await adapter.put(plan.record);   // 每块一次 IndexedDB readwrite 事务
  store.cols[plan.c][plan.b] = null;
}
```

IndexedDB 的 `put` 每次都要 `open → transaction → put → commit → close`，
**N 个块 = N 个事务**。实测 50 000 行 × 40 列（19 973 块）：

| 口径 | 结果 |
|---|---|
| 块记录条数 | 19 973 |
| IndexedDB 事务数 | 19 973（每块一个） |
| 文件适配器总耗时 | ≈ 14.5 s |
| 构造记录时 heap 增量 | +285.1 MB |

即自动换出在两万块规模下**根本不可用**（每块一个事务）。

## 2. 改动

### 2.1 适配器新增 `putMany`

| 适配器 | 行为 |
|---|---|
| 默认 IndexedDB 适配器 | **单次 `readwrite` 事务**写全部记录；事务失败则整体回退 `localStorage` 逐条写 |
| 内存适配器 | 一次 `Map` 循环写入 |
| 旧/外部注入适配器（无 `putMany`） | 由 `blockOverflowPutMany()` 自动退回逐条 `put`，**兼容旧行为** |

```js
function blockOverflowPutMany(adapter, records) {
  if (!records || !records.length) return Promise.resolve('empty');
  if (typeof adapter.putMany === 'function') return adapter.putMany(records);
  /* 兼容旧适配器：逐条写 */
  return records.reduce(function (p, rec) {
    return p.then(function () { return adapter.put(rec); });
  }, Promise.resolve());
}
```

### 2.2 换出改为「先收集、后一次写、再摘除」

新增两个阶段函数，替换原先的「边写边摘」循环：

- `blockOverflowCollectSheet(sheet, hot)` — 只计算可换出的块及其记录，**不写盘、不摘内存**；
- `blockOverflowEvictBatch(plans)` — 一次 `putMany` 写全部记录，成功后才统一摘除内存块并登记冷状态。

关键性质：

- **失败不丢数据**：批量写失败时内存块原样保留（`cols[c][b]` 不置 null），返回
  `{ evicted: 0, cold, errors: [msg], error: msg }`；
- **并发安全**：写盘期间若某块的 `rev` 变化或出现 live 单元格，该块被跳过，不换出；
- **跨表一次写**：`blockOverflowEvictWorkbook()` 收集**所有工作表**的计划，**只发一次** `putMany`。

### 2.3 紧凑块记录格式 v2

原 v1 记录把每个单元格展开成 `{v,f,s,cmt,err,link}` 对象，
50 000 × 40 的负载会产生约 200 万个对象（**heap +285 MB**）。
v2 改为「值数组 + 稀疏扩展层」：

```js
{
  id, version: 2, rev, at, sheet, baseSnapshotId, baseLoaded,
  c, b, n,
  pos:   [0, 7, 42, ...],        // 块内存在的行号
  vals:  ['甲', '乙', ...],       // 与 pos 一一对应的值（字符串/数字）
  extras:{                        // 稀疏：只有非默认字段才出现
    f:   {7: '=B101*2'},
    s:   {7: {bg:'#ff0',b:1}},
    cmt: {7: '批注'},
    err: {}, link: {}
  },
  cells: null                      // v2 不再使用，字段保留以便与 v1 互认
}
```

- 空值用空字符串 `''` 表示；`s` 默认 `null`，其余默认 `''`；
- `installBlockRecord()` **同时接受 v1（`cells`）与 v2（`pos`/`vals`/`extras`）**，
  并在**改动 `cols`/`cold` 之前**完成全部坐标与计数校验——损坏记录不会造成半安装；
- v2 走 `putBulk()` 直写列块，不建 live 对象。

### 2.4 兜底恢复路径同步兼容

`blockOverflowRecoverUnlisted()` 原先硬编码 `record.version !== 1` 过滤，
v2 记录会被整体丢弃（清单缺失时无法兜底恢复）。现改为接受 **v1 与 v2**。

### 2.5 清单写回强制刷新

换出主链结束时调用 `blockOverflowFlushManifest(true)`（强制写），
使「块已写盘但清单写失败」能立即以 `manifestError` 上报，而不是被防抖吞掉。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；负载 50 000 行 × 40 列（2 000 000 格），
数据放在热区外，块大小 `STORE_BLK=100`。

| 指标 | S6.4（旧） | S6.5（新） |
|---|---|---|
| 块记录条数 | 19 973 | 19 973 |
| IndexedDB 事务数 | 19 973 | **1** |
| 适配器调用 | 19 973 × `put` | **1 × `putMany`** |
| 构造记录 heap 增量 | +285.1 MB | **+196.4 MB（−31%）** |
| 构造记录耗时 | ≈ 1.1 s | ≈ 0.96 s |

> **诚实说明**：总耗时在本机仍约 14 s，因为瓶颈已经不是事务往返，
> 而是 **每格一个独立字符串**——`strTab` 长度达 2 000 000，
> 块记录只持有这些字符串的引用，无法通过换出释放。
> 真正解决需要「共享字符串」或「列式值存储」（可借鉴 S6.3 紧凑快照 v2 的列式思路），
> 属后续独立任务，本阶段不宣称达成。
>
> 本阶段可确认的收益是**事务数 19 973 → 1**（写放大消除），
> 以及**记录构造内存下降 31%**。
>
> 补充（S6.6）：换出后的**真实 heap 降幅**已用序列化适配器复测，
> 50 000 行 × 40 列下 heap **169.2 MB → 10.0 MB（−94.1%）**，
> 详见 `docs/block-evict-heap.md`。此前 S6.4 文档中的「heap 反升」
> 是 memory 适配器伪影，已在 `docs/mem-watch.md` 中更正。

## 4. 兼容性

- 旧 v1 块记录仍可安装、换回；
- 旧适配器（无 `putMany`）自动退回逐条 `put`；
- 清单缺失时的 `getAll` 兜底恢复同时识别 v1/v2；
- 外部 API（`blockOverflowEvictSheet/Workbook`、`blockOverflowLoadAll`、
  `blockOverflowNoteBlock`、`blockOverflowFlushManifest`）签名不变。

## 5. 回归测试

新增 `test/block-batch.assert.js`（8 条）：

1. 整簿换出只调用一次 `putMany`（不再逐块 `put`）；
2. 一次批量写覆盖全部可换出块；
3. 适配器无 `putMany` 时退回逐条 `put` 且仍能换出；
4. 紧凑记录换出再换入后内容逐字节一致；
5. 旧 v1 记录仍可安装并读回；
6. 批量写失败被报告为 `errors`；
7. 批量写失败时内存数据保留且未建立冷块；
8. 并发修改场景下换出流程可完成。

相关既有门禁：`block-overflow` 34、`block-manifest` 19、`idb` 16、
`block-race` 11、`mem-watch` 12，全部通过。

## 6. 顺带修正的门禁缺陷

`test/ci.sh` 第 9 步的基准判定在整机上负载漂移时会出现**假阴性**
（连无关指标也一起变慢，已知现象，见 `docs/bench-baseline.md`）。
现改为：首次判定未通过时静置 5 s **复测一次**，两次都失败才判定为真实劣化。
这不放松阈值，只区分环境抖动与代码退化。
