# 30 万行 S1 止血 · 详细修改方案（P3 第一阶段）

> 目标：**不动存储结构**，用 3 天把「30 万行」从**不能用**变成**敢用**。
> 验收口径见 `docs/optimization-plan.md` 第 9 节；所有数字用 `node test/bench.js` 复核。
>
> **✅ 实施结果**：已完成，采用“写路径记脏 + 增量基线”替代整表逐格比对，保留公开 snapshot/restore JSON；视口使用已逐点验证的二分实现，layout 增加缓存和默认尺寸快路径。13 + 21 条语义断言通过，撤销应用 0.09 ms、60 层千格改动栈 6.3 MB。详见 `docs/cross-review-s1.md`。

## 1. S1 到底改什么（基于实测裁剪）

| 项 | 改不改 | 依据 |
|---|---|---|
| 视口二分查找 | **改** | `visRows()` 线性扫 30 万行实测 **57 ms**，滚动直接掉帧；二分 **0.3 ms**（差 190 倍） |
| 差分撤销 | **改** | `restore()` 一次撤销实测 **1.34 s**；60 层整簿快照最坏 **3.6 GB**（必崩） |
| 撤销栈容量闸门 | **改** | 复用项目已有的 `REC_PRE_MAX = 400000` 思路，超限降级为「只记日志」 |
| 样式池 | **不改** | 收益在内存（202 MB → 更低），但要改所有 `ct.s =` 赋值点，面太大。**移入 S2** |
| `layout()` 优化 | **重新评估** | 旧基准 MAXR=500 时实测 0.4 ms；F2.2 修正为有效 30 万行后实测 **67.8 ms**，超过 10 ms 目标，需与视口二分一起复核 |

> 「不改什么」必须随有效证据更新：此前撤销 layout 优化是基于 MAXR=500 的失真基准；现在不再沿用该结论，但也不预设「默认高度 × 索引」一定适用，需先检查自定义行高与缩放语义。

## 2. 改动一：视口二分（预计 1 小时，零风险，先做）

**文件**：`js/render.js`，函数 `visCols()` / `visRows()`（第 27–44 行附近）。

**现状**（`visRows` 为例）：从 0 开始线性扫到命中，再从命中点扫到视口底部，两次 O(总行数)。

**改为**：`s._ry` / `s._cx` 已是**前缀和数组**（由 `layout()` 生成，单调递增），可直接二分。

```js
/* 在单调前缀和数组里二分定位「第一个右边界 ≥ v 的下标」 */
function idxAtOrAfter(arr, v, n) {
  let lo = 0, hi = n - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; }
  return lo;
}
function visCols() {
  const s = CS(), g = gscroll, sl = g.scrollLeft, w = g.clientWidth, cx = s._cx;
  const c0 = idxAtOrAfter(cx, sl, MAXC);
  const c1 = idxAtOrAfter(cx, sl + w, MAXC);
  return [Math.max(0, c0 - 1), Math.min(MAXC - 1, c1 + 1)];
}
function visRows() {
  const s = CS(), g = gscroll, st = g.scrollTop, h = g.clientHeight, ry = s._ry;
  const r0 = idxAtOrAfter(ry, st, MAXR);
  const r1 = idxAtOrAfter(ry, st + h, MAXR);
  return [Math.max(0, r0 - 1), Math.min(MAXR - 1, r1 + 1)];
}
```

**正确性要点**：原实现找的是「第一个 `ry[r] + rh(r) > st` 的行」，即**该行右边界越过滚动位置**的首行；
二分按「`ry[r] >= st`」找的是**该行左边界越过**的首行。行高默认一致时两者至多差一行，
而调用方本来就带 `- 1` 的缓冲，**不会漏画**。为稳妥，`r0`/`c0` 用 `>=`、`r1`/`c1` 后用 `+ 1` 扩展，行为与原实现等价或更宽。

**验收**：`node test/bench.js` 中 `visRows() 线性扫描全表 57 ms → 二分查找 ~0.3 ms`（脚本两行都会打印，人工比对）；`node test/smoke.js` 不回归。

**顺带**：`interaction.js` 的 `idxAt()`（命中测试）若也是线性扫，同样改二分——**先看再改**。

## 3. 改动二：差分撤销（主体工作，2 天）

### 3.1 现状与约束

- `snapshot()` = `JSON.stringify` 整簿，实测 **1021 ms / 60.4 MB**；`restore()` = `JSON.parse`，实测 **1342 ms**。
- `pushUndo()` 是**唯一收口点**（`history.js`），但 `snapshot()` 另有 **4 处外部调用**：
  `sidepanel.js`（4 次，操作记录器 `Recorder` 的 `pre`）、`fill.js`（2 次，填充前状态）、
  `flows.js`（1 次，流程复现起点）。这些**必须继续可用**。
- 变更代码遍布约 100 处**原地写字段**（`ensureCell(r,c).v = …`），没有写漏斗，
  因此「事前记录 before」要么遍历全表（贵），要么加漏斗（面大）。

### 3.2 关键观察（决定方案可行性）

本仓库的写入习惯恰好让「混合快照」变得又正确又便宜：

| 字段 | 写法 | 快照策略 |
|---|---|---|
| `v` / `f` | `ct.v = x`（**原始值**赋值） | 存**值**（数字/字符串，不可变，天然安全） |
| `s` | `ct.s = Object.assign({}, ct.s || {}, …)`（**整体替换引用**） | 存**引用**即可 |
| `cmt` | `ct.cmt = '…'`（原始值） | 存值 |

因此「v/f 存值 + s 存引用 + cmt 存值」的快照，遇到原地改 `v` 仍能正确还原（因为我们存的是旧值），
遇到替换 `s` 也能正确还原（引用不同即视为变化）。**不需要写漏斗就能得到正确差分。**

### 3.3 实施：三段式，逐段可回退

**第 1 段（30 分钟）：容量闸门 + 无变化不建快照**

```js
const UNDO_LIMIT = 60;          // 现有层数
const SNAP_MAX_BYTES = 4e6;     // 单层快照体积上限，超限降级（对齐 sidepanel 的 REC_PRE_MAX 思路）
let lastSnapBytes = 0;
function pushUndo() {
  const snap = snapshot();
  if (snap === lastSnap) { updateUndoBtns(); return; }   // 净变化为零的操作不入栈
  …
}
```

**第 2 段（主体）：差分快照 + 基础快照链（事件溯源）**

```js
/* 每层撤销项：{ label, ops: [ {k, before, after} ], del: [k,…] }
   before/after = { v, f, s, cmt } 或 null（该格此前/之后不存在） */
let baseSnap = null;      // 全量基础快照，每 UNDO_BASE_EVERY = 20 层打一次
let baseAt = 0;

function snapshot() {
  /* 与上一次「结构化快照」对比，只产出差异量 */
  const prev = lastStruct;                 // { map: Map<k, {v,f,s,cmt}> }
  const now = new Map();
  for (const k in CS().cells) {
    const c = CS().cells[k];
    now.set(k, { v: c.v, f: c.f, s: c.s, cmt: c.cmt });   // v/f/cmt 存值，s 存引用
  }
  if (!prev) { lastStruct = now; return { base: true }; }
  const ops = [];
  for (const [k, after] of now) {
    const before = prev.map.get(k);
    if (!before) { ops.push({ k: k, before: null, after: after }); continue; }
    if (before.v !== after.v || before.f !== after.f || before.s !== after.s || before.cmt !== after.cmt)
      ops.push({ k: k, before: before, after: after });
  }
  for (const k of prev.map.keys()) if (!now.has(k)) ops.push({ k: k, before: prev.map.get(k), after: null });
  lastStruct = now;
  return { ops: ops };
}
```

> **诚实的成本说明**：构建 `now` 这一步仍是 **O(当前格子数)** 的遍历（120 万格约 60–100 ms），
> 但**不再有 60 MB 的字符串序列化与 parse**。撤销从 1.34 s 降到约 0.1 s，内存从 60 MB/层 降到 KB/层。
> 真正的 O(改动量) 要等 S2 的写漏斗，S1 不做——**这是 S1 与 S2 的边界，不冒充**。

**恢复**：从 `baseSnap` 正放 / 反放 `ops` 即可，`restore()` 语义不变，外部 4 处调用无需改动。

**第 3 段（半天）：把 4 处外部 `snapshot()` 调用点接到新结构**

`sidepanel.js` 的 `Recorder` 需要「该步之前的整簿状态」用于回退，`fill.js` / `flows.js` 同理。
做法：给 `snapshot()` 保留一个 `full()` 变体给这些**本来就低频**的场景用（录制造流程、粘贴前），
高频的 `pushUndo()` 走差分。**接口不变，只是内部分流。**

### 3.4 验收

| 指标 | 现状 | S1 目标 |
|---|---|---|
| `restore()` 一次撤销 | 1342 ms | **≤ 150 ms** |
| 单层撤销内存 | 60 MB | **≤ 2 MB**（净变化量） |
| 60 层栈最坏占用 | 3.6 GB | **≤ 120 MB** |
| `pushUndo()` 自身耗时 | 1021 ms | ≤ 120 ms |
| 撤销/重做正确性 | — | `test/smoke.js` + 手工点 30 步撤销 |

## 4. 改动三：撤销栈容量闸门（2 小时）

单层快照超过 `SNAP_MAX_BYTES` 时，该层只记日志、不具备回退能力，并在界面上给出提示
（复用 `sidepanel.js` 已有的 `REC_PRE_MAX` 提示模式）。避免「一次粘贴 30 万行把栈撑爆」。

## 5. 实施顺序与门禁

| 天 | 内容 | 验证命令 |
|---|---|---|
| D1 上午 | 改动一（视口二分）+ `interaction.js` 命中测试核查 | `node test/bench.js`、`node test/smoke.js` |
| D1 下午 | 改动三（容量闸门）+ `pushUndo` 去重 | 同上 + 手工撤销 |
| D2 | 改动二第 1、2 段（结构化快照 + 差分 + 基础链） | `node test/bench.js`、`node test/smoke.js`、手工撤销 30 步 |
| D3 | 改动二第 3 段（4 处外部调用分流）+ 回归 + 提交 | `bash test/ci.sh` |

**每完成一项跑一次 `bash test/ci.sh --quick`**，红了立即回退当项（每项 diff 独立，可 `git revert` 单条）。

## 6. 完成定义（DoD）

1. `node test/bench.js`：`restore()` ≤ 150 ms、60 层栈 ≤ 120 MB、`visRows()` 二分 ≤ 1 ms；
2. `bash test/ci.sh --quick` 全绿；
3. `test/bench.js --save baseline-s1.json` 建立新基线，`--baseline` 对比无劣化；
4. `docs/task-plan.md` 的 P3 表格中 S1 行标注为已完成并填入实测数字；
5. 改动仅限 `js/render.js`、`js/history.js`、`js/sidepanel.js`、`js/fill.js`、`js/flows.js`（第 3 段才动后三个）。

## 7. 风险与回滚

| 风险 | 对策 / 回滚点 |
|---|---|
| 二分边界差一行导致白屏 | 调用方已有 `±1` 缓冲；仍出问题则只回退 `visRows`（`git revert` 单文件） |
| 结构化快照的「引用比较」漏掉原地改 `s` 的字段 | 本仓库 `s` 一律整体替换；若发现反例，把 `s` 也改为「深一层取值比对」，成本仍远低于 JSON |
| `Restore` 后 `lastStruct` 与真实状态不同步 | `restore()` 末尾统一 `lastStruct = null`，下次快照自动重建全量基础 |
| 外部 4 处 `snapshot()` 语义被改坏 | 保留 `full()` 变体给它们用，`pushUndo()` 独走差分路径 |

## 8. 明确不在 S1 范围

- 列式 / 类型化存储（S2）
- 依赖图 + 脏集增量求值（S3）
- 流式导入 / IndexedDB 溢出（S4）
- 样式池（S2，与列式存储一起做收益才最大）