# 待办任务技术方案（2026-12-20）

> 配套 `docs/task-plan.md` §二（进行中 S6.45）与 §三（待办 B1–B7 / 环境阻塞 A1–A2，2026-12-21 已全部完成）。
> 本文给出每项任务的**技术细节、架构方向、示例代码与验收口径**；示例代码是设计示意，
> 落地时以实际函数签名为准。执行顺序见文末。
>
> 原则（与 §六 门禁一致）：每项独立提交、可独立回退；性能改动配基准前后对照；
> 语义改动配随机对拍；不宣称未验证的能力。

## 0 · S6.45 收尾（✅ 2026-12-20 完成：缺陷已修、29 条断言、实测 650 vs 1637 ms、已提交）

### 0.1 缺陷修复：`UndoBaseline.get` 越界保护

**根因**：`get(name, r, c)` 直接调副本的 `readStruct(r, c)`；当脏键引用的列块在副本里
不存在（`cols[c]` 为 undefined，或 `cols[c][b]` 未分配）时，`readBlock()` 在
`this.cols[c][b]` 处抛 TypeError。`set()` 有扩容逻辑而 `get()` 没有——不对称。

**语义裁定**：基线里没有这一格 = 操作前不存在 → 返回 `null`（与旧 Map 版
`m.get(key) === undefined` 的「不存在」分支对齐；注意旧版返回 undefined、新版应统一为
null，需在 `opsFromDirty` 里确认两者走同一分支）。

```js
/* js/model.js · UndoBaseline.prototype.get —— 修复示意（实际 API 是 get(key)，key = "表名\u0001r_c"） */
UndoBaseline.prototype.get = function (key) {
  const cut = key.indexOf('\u0001');
  if (cut < 0) return null;
  const st = this.maps.get(key.slice(0, cut));
  if (!st) return null;                 /* 整表不在基线里（如操作中新建的表） */
  const cellKey = key.slice(cut + 1), u = cellKey.indexOf('_');
  if (u < 0) return null;
  const r = +cellKey.slice(0, u), c = +cellKey.slice(u + 1);
  const col = st.cols[c];
  if (!col) return null;                /* 该列从未分配 → 操作前不存在 ✓ */
  const b = (r / STORE_BLK) | 0;
  if (!col[b]) return null;             /* 该块未分配 → 操作前不存在 ✓ */
  return st.readStruct(r, c);           /* 块存在才读；readStruct 内部空格返回 null ✓ */
};
```

**同类排查**（同一 PR 内）：`delete` 调 `st.remove(idx)` 是否对未分配块安全；
`forEach` 走 `st.each` 是否跳过 null 块；`set()` 扩容新建列后 `nblk` 与 `maxr`
是否同步更新（`count++` 与惰性 `size` 的一致性）需断言覆盖。

### 0.2 专项断言（新文件 `test/undo-baseline.assert.js`，进 CI 第 6 步）

| 组 | 用例 | 判定 |
|---|---|---|
| 语义对拍 | 随机小表（含空格/公式/样式/批注），`UndoBaseline` vs `structOfSheetsLegacy()`：get 全键一致（null↔undefined 归一）、size 一致、forEach 键集一致 | 逐键相等 |
| 越界 | get 未分配列 / 未分配块 / 超 maxr 行 → null 不抛错；delete 越界不抛错 | 无异常 |
| 扩容 | set 写入超容量格后 get 可读、size 正确、nblk/maxr 一致 | 读写往返 |
| 隔离 | 基线建立后**原地改原表样式对象**（internStyle 前的共享引用路径）、改 live 格 → 基线 get 不受影响 | 值不变 |
| 撤销往返 | 编辑→撤销→重做→再撤销，与 legacy 基线的 ops 序列一致（复用 history 断言框架） | ops 相等 |
| 异步 | `structOfSheetsAsync` 与同步版产物逐键一致；让出次数 > 0（时间预算生效） | 相等 + 心跳 |

### 0.3 基准与提交

- `test/bench.js` 增 `undoDiff.columnarMs`（新基线构建）与既有 `undoDiff.baseMs`（legacy 对照，
  2026-12-17 锚 2108 ms）；预期新基线构建毫秒级、堆增量 ≈ 原表列块体积（类型化数组）。
- 30 万行 × 4 列跑 `node test/bench.js --samples 3`，数字写入 `docs/undo-baseline.md`。
- 独立提交（含 js/model.js + 新断言 + 文档 + bench 基线更新），提交后 `bash test/ci.sh` 全绿才算收尾。

## 1 · B1 跨块共享字符串（✅ 2026-12-20 完成，见 docs/block-shared-str.md）

**现状**：块记录 v2（`js/block-overflow.js` `blockRecord` / `installBlockRecord`）把字符串
**内联**在每条记录里；同一字符串在 N 个块出现 N 次。200 万格换出后磁盘 59.8 MB。

**架构方向**：字符串表提升为**工作簿级冷资产**，块记录只存 id。

1. **记录格式 v3**：`{ version: 3, id, c, b, n, pos, vals, … }`，其中字符串槽位
   （v/f/cmt/err/link）存 `{ strId }` 而非字面量；数值槽位不变。
2. **strtab 分片持久化**：manifest 增 `strtab` 段，按 64 K 条一片存为独立记录
   （`strtab-0001`…），每片带 `rev`；换出时只写**新增/变更片**（append-only + 定期压实）。
3. **读路径**：换入块前先确保所需 strtab 片在内存（LRU，片粒度）；strtab 本身很小
   （去重后通常 < 10 MB），可常驻——**先做常驻版，LRU 留作后续**。
4. **兼容**：`installBlockRecord` 同时接受 v1/v2/v3；manifest 记录格式版本，
   旧工作簿首次换出时整体升级为 v3（一次性迁移，写新删旧走既有 manifest 事务）。
5. **不做的事**：不引入内容哈希去重（strMap 已是 intern 语义，重复天然消除）；
   不改内存态 SheetStore（strTab/strMap 结构不动）。

```js
/* blockRecord v3 示意：字符串槽位改存 id */
SheetStore.prototype.blockRecord = function (c, b, sheetName) {
  const blk = this.cols[c][b], rec = { version: 3, id: blockOverflowId(sheetName, c, b), c, b, n: blk.n, pos: [], vals: [] };
  for (let i = 0; i < blk.n; i++) {
    if (blk.empty[i]) continue;
    rec.pos.push(i);
    rec.vals.push(blk.tag[i] === 2 ? { str: blk.vstr[i] } : blk.num[i]);
  }
  /* extras（f/s/cmt/err/link）同理：字符串 → { str: id }，样式池 id 原样 */
  return rec;
};
/* strtab 片记录：{ id: 'strtab-0001', rev, from: 0, strs: [...] } */
```

**验收**：`test/block-shared-str.assert.js`——v3 往返逐格对拍 v2；重复字符串只存一份
（构造 200 万格 × 高重复率，磁盘占用对照）；旧 v1/v2 记录仍可换入；manifest 崩溃恢复
（复用 block-idb-tx 断言框架）。基准：`docs/block-batch.md` 口径复测磁盘 MB。

## 2 · B2 异步操作互斥（✅ 2026-12-20 完成，见 docs/write-mutex.md）

**现状**：`rsBusyCount` 计数器（`js/model.js:977`）只保证「不被提前放行」，
两个异步全表操作可重叠；查闸门是逐入口约定（mutator-guard 源码断言兜底）。

**架构方向**：**单一写入口 `rsRunWrite(label, fn, opts)`**，内部 FIFO promise 链串行化；
闸门计数保留为兼容层（由入口自动 enter/leave），逐入口约定改为结构性保证。

```js
/* js/model.js · 互斥写入口示意 */
let rsWriteChain = Promise.resolve();
function rsRunWrite(label, fn, opts) {
  opts = opts || {};
  const run = rsWriteChain.then(function () {
    rsBusyEnter();
    return Promise.resolve()
      .then(function () { return fn(opts.signal); })
      .then(function (v) { rsBusyLeave(); return v; },
            function (e) { rsBusyLeave(); throw e; });
  });
  /* 链上只挂「不会 reject 的尾巴」，避免一次失败卡死后续所有写操作 ✓ */
  rsWriteChain = run.then(function () {}, function () {});
  return run;
}
/* 调用方：排序/结构操作/全量重算/保存 一律 rsRunWrite('sort', doSortAsync, {signal}) */
```

**迁移策略**（分两步，各自独立提交）：
1. 先落 `rsRunWrite` + 断言（并发两个写操作 → 串行执行、失败不卡链、signal 取消语义），
   把 `rsRecalcThen` / backend / charts 等现有 enter/leave 调用点改为走入口；
2. 再删逐入口 `rsIsBusy()` 前置检查（入口已保证串行，检查变成冗余），
   mutator-guard 断言从「查闸门约定」升级为「所有全表写必须经 rsRunWrite」的源码级检查。

**边界**：用户单格编辑**不进**互斥链（保持即时响应）；写操作执行期间的单格编辑由
既有「快照已拍定」口径覆盖（busy-gate 文档）。取消：`opts.signal` 透传给 fn，
链上后续操作不受影响。

**验收**：`test/write-mutex.assert.js`——重叠调用串行化（时序断言）、异常后链恢复、
取消传播、与忙碌闸门计数一致；既有 63 个断言全绿。

## 3 · B3 单区间公式切分异步求值（✅ 2026-12-20 完成，见 docs/agg-async.md）

**现状**：S6.44 融合规约已把 `SUM(A1:Z10000)` 从 ~170 ms 压到 ~30 ms，但仍是**一次独占**；
异步重算按「公式格」切片，单个大区间公式不可再分。

**架构方向**：融合规约的累加器天然**可结合**（sum/count/min/max/nonEmpty；avg 由
sum/count 导出；product 乘法结合）→ 把区间扫描按**列块 × 时间预算**切片，
累加器跨片续接。这是「可恢复的部分求值」，不是把公式拆成多个公式。

```js
/* js/formula.js · 异步融合规约示意（与同步 fused 路径共用累加器语义） */
async function fusedAggAsync(st, rLo, rHi, cLo, cHi, aggName, yieldTo) {
  let sum = 0, count = 0, mn = Infinity, mx = -Infinity, nonEmpty = 0, product = 1;
  let t0 = performance.now();
  for (let c = cLo; c <= cHi; c++) {
    for (let b = (rLo / STORE_BLK) | 0; b <= (rHi / STORE_BLK) | 0; b++) {
      const blk = st.cols[c] && st.cols[c][b];
      if (blk) { /* 与同步融合路径相同的块内扫描，累加进同一组统计量 */ }
      if (performance.now() - t0 > 8) { await yieldTo(); t0 = performance.now(); }
    }
  }
  return finishAgg(aggName, { sum, count, mn, mx, nonEmpty, product });
}
```

**调度集成**：异步重算管线（recalc-async 框架）增加「大区间公式任务」类别——
依赖图就绪后，区间格数 > 阈值（如 4096）的公式走 `fusedAggAsync`，其余仍按格切片。
**live 命中区间**时沿用 S6.44 裁定：走保留 values 的直读路径（该路径同样可按块切片）。

**风险与对拍**：浮点累加顺序必须与同步路径**逐块一致**（切片只改让出时机、不改遍历顺序），
否则 SUM 末位漂移 → 复用 `recalc-differential` 框架加「同步 vs 异步大区间」对拍批。

**验收**：30 万行表单公式 `SUM(A1:Z300000)` 最长独占 < 10 ms（心跳断言）；
结果与同步逐位一致；既有公式门禁 178/178 不动。

## 4 · B4 块级聚合缓存（大区间常数倍优化）—— ✅ S6.53 完成（2026-12-21）

**方向**：每块维护 `{ rev, sum, count, min, max, nonEmpty }` 摘要，写路径改块时失效/更新
（rev 已存在，天然失效键）。大区间聚合 = Σ 整块摘要 + 边界块逐格扫描 →
O(格数) 降为 O(块数 + 边界格数)—— ✅ S6.53 已实现：单列区间按 (列,块) 缓存摘要
  {sum,count,min,max,nonEmpty,product}（`st._aggSum`，纪元 + 脏块集合 `aggDirtyBlocks`
  双失效源，公式格逐格回退），命中不读块本体。实测 5 万行单列 SUM：cold 22 ms →
  warm 0.35 ms/次（~63×）。多列区间保留行外层逐格（浮点累加顺序与 legacy 逐位一致，
  B3 承诺优先）；带谓词聚合（SUMIF）不适用仍走 B3 切片。详见 `docs/agg-b4.md` 与
  `test/agg-b4.assert.js`（29 条）。

**前置**：B3 先做（异步化已消除阻塞，B4 只是常数倍收益）；摘要更新必须挂在
**所有**写块路径上（直写列块 S6.21/S6.23、结构搬移、换入），漏一条就是脏缓存——
用「rev 校验 + 抽样重算对拍」兜底。COUNTIF/SUMIF 等带谓词的聚合**不能**用纯摘要
（谓词依赖值），仍走 B3 切片。

**验收**：摘要 vs 全量重算随机对拍；写后 rev 失效断言；基准前后对照。

## 5 · B5 beFileChunks 兜底分支（低优先）

主路径已是流式（S6.25 更正过「整读」错误结论）。兜底分支把整份文件切 64 KB 片段放数组，
仅在主流式接口不可用时触发。**方向**：要么删除兜底（明确报错提示环境不支持），
要么改为生成器惰性切片。先查触发条件是否还可达（grep 调用点），不可达则直接删 + 断言。

## 6 · B6 结构搬移按块指针移动（✅ 2026-12-20 完成：详见 docs/struct-block-move.md）

**现状**：插入/删除行逐格搬移；异步化后残余 ~98 ms 主要是 GC。
**方向**：搬移量是 `STORE_BLK` 整数倍时，整块**按引用移动**（块内行偏移不变，
只改列数组里的块位置与行基址），零拷贝；非整数倍才拆分边界块 + copyWithin。
**落地**：`shiftRowsCore` / `shiftColsCore`（同步+异步）——对齐块时块引用 splice，
列操作无对齐要求；脏键按旧布局登记（含 live 遍历），live 重映射。

**风险清单复核**（立项时逐条核查）：
- live 层迁移：✅ 已实现 `remapLiveRows` / `remapLiveCols`（旧 maxc 反解、新基数重建）；
- 撤销基线：✅ 无需同步——基线在 pushUndo 时拍定，搬移不改格内容只改坐标，差分按坐标查天然正确；
- 冷块 manifest：✅ 不存在——结构操作前 assertHot 保证全表热，无冷块；
- 公式引用：✅ 既有结构操作已处理，块移动不改语义。
- 实测额外踩坑四个（均由 struct-differential 捕获）：块槽须插 `null` 而非「null 数组」；
  脏键须搬移**前**按旧布局登记；live 不在块里须补遍历；行/列脏键条件拆分
  （`markRowMoved` / `markColMoved`）。另：`store.maxc` 是容量常量，不随插入列变化。

**验收**：✅ struct-differential 扩 B6 段（块对齐插入/删除行 × 开头/中间/末尾 +
整块搬移插入/删除列 × 30 批 × 强制 live）；30 万行同机对照 insertRows ~3406→~1100 ms、
insertCols ~3887→~1655 ms、deleteRows ~4526→~1447 ms（2.4～3.1×）。

## 7 · B7 对拍覆盖面扩批（✅ 2026-12-20 完成：批次默认 30 + struct-differential 补右移/下移对拍）

- `recalc-differential` / `async-snapshot-differential` 批次 5 → 30（耗时线性，CI --quick 仍跳过大批次，
  完整 CI 跑 30 批）；
- 结构操作异步路径补随机对拍（B6 的前置证据）；
- 每批固定种子可复现，失败输出最小反例（既有框架已支持）。

## 8 · A1/A2 环境解锁（真实浏览器 IndexedDB / Worker 超时取消）—— ✅ 已完成（S6.52，2026-12-21）

**阻塞根因**：headless Firefox 162 的 IDB 后台进程内部错误（7 种组合均同错，非项目代码）；
Playwright 自带 Chromium 下载在本网络超时（15 min 未完成）。

**解锁路径**：发现系统已装 Chrome 150（`/opt/google/chrome/chrome`，headless 可用），
Playwright 用 `executablePath` 直连——不需要下载自带浏览器。

**真机验证**（`test/browser-verify-chrome.mjs`，13 条，CI 第 10 步）：
1. 应用冒烟：真实 Chrome 里保存去向 = IndexedDB、保存结果如实上报
2. A1：snapshots 存储记录直读、事务 abort 原子性（写入不落库）、navigator.locks 可用、
   第二个标签页保存成功、整页重载 + `loadWorkbookIDB()` 恢复数据一致
3. A2：`worker-probe.html` 真实 Worker 通道可用 + app-worker.js 端到端对拍逐字节一致

**口径修正**：「崩溃恢复」= 重启后 `loadWorkbookIDB()` 能把保存的数据读回来
（app 设计上重载后不自动恢复，恢复是用户主动操作）。

**CI 接入**：第 10 步「真实浏览器验证（Chrome 可用时）」——无 Chrome 的环境跳过不判失败
（环境依赖项，与 jsdom 缺失同口径）。Firefox 侧保留现有 harness 作跨浏览器对照。

## 执行顺序与依赖（✅ 全部完成，2026-12-21：B1–B7 / A1–A2 / C2 / C3 均已收口；C1 仍按门槛 gated，C4 非缺陷）

```
S6.45 收尾（门禁红，先修）
   └→ B2 互斥（结构性保证，后续异步改动都受益）
        └→ B3 大区间切分 ──→ B4 块级摘要（可选，常数倍）
   └→ B1 共享字符串（独立，可与 B2/B3 并行）
   └→ A1/A2 环境解锁（独立，解除后评估 C2）
B7 对拍扩批：随 B3/B6 顺带；B6 块移动：最后，单独立项（✅ 均已完成，见 §6/§7）
B5：查可达性后删或惰性化，随时可做（✅ 核查为防御性兜底，保留不优化）
C2：✅ S6.54 默认翻开；C3：✅ S6.55 填充异步化
```

每项完成口径：独立提交 + 专项断言进 CI + 基准/对拍证据写入专项文档 +
`docs/task-plan.md` §三 对应行移入 §五 归档。