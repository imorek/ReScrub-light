# S6.39 / S6.40 —— 真实浏览器实测揪出的两处「live 活对象膨胀」

> 状态：已完成（2026-12-19）
> 相关：`docs/browser-verify.md`、`docs/snapshot-v2-extras.md`、`docs/sort-async.md`、`docs/live-bloat-summary.md`

## 0. 起因：Node 的基准一直看不见这两个问题

此前所有性能基准都在 Node 里跑，而基准脚本**总是先 `compact()`** ——
于是 `live` 活对象表永远是空的，两处「按 live 规模放大」的写法完全暴露不出来。

直到 S6.39 在**真实浏览器**里量「最长主线程独占」，问题才现形。

## 1. 实测数据（headless Firefox 162，2 万行 × 4 列 = 8 万格）

| 场景 | 总耗时 | **最长主线程独占** | live 活对象 |
| --- | --- | --- | --- |
| 干净表上的同步 v2 快照 | **9 ms** | — | 0 |
| 干净表上的异步 v2 快照 | 8 ms | 0 ms | 0 |
| **排序之后**的异步 v2 快照（修复前） | **291 ms** | **151 ms** ⚠️ | **80 000** |
| **排序之后**的异步 v2 快照（S6.39 修完） | 175 ms | 34 ms | 80 000 |
| **排序之后**的异步 v2 快照（S6.40 再修完） | **11 ms** | **0 ms** ✓ | **1** ✓ |
| 异步排序（修复后） | 263 ms | **38 ms** ✓ | 1 |
| 同步排序（对照组） | 223 ms | **全程无心跳 = 完全阻塞** | — |

> 对照组说明：同步排序期间 1 ms 心跳**一次都没跑起来** → 主线程被独占满 223 ms；
> 异步排序的最长独占只有 **38 ms** → 异步化在真实浏览器里确实成立 ✓。

## 2. S6.39：v2 快照的「每列最大行」重复全量扫 live

### 问题

紧凑快照 v2 要确定每列的长度（列块之外还有 live 的格时要把该列延长）。
原实现：

```js
for (const c of cols) {
  ...
  st.live.forEach(function (cell, idx) {     /* ← 每个列都扫一遍全部 live！ */
    const rr = (idx / st.maxc) | 0, cc = idx - rr * st.maxc;
    if (cc === c && rr > last) last = rr;
  });
}
```

**100 列 × 8 万活对象 = 800 万次** → 真实浏览器实测 **151 ms 的独占** ✗。
（同步版与异步版都有这个问题。）

### 修法

**一次扫出**每列的最大行，之后每列只查表：

```js
const liveMaxRow = new Map();
st.live.forEach(function (cell, idx) {
  const rr = (idx / st.maxc) | 0, cc = idx - rr * st.maxc;
  const cur = liveMaxRow.get(cc);
  if (cur === undefined || rr > cur) liveMaxRow.set(cc, rr);
});
/* …列循环里… */
const lm = liveMaxRow.get(c);
if (lm !== undefined && lm > last) last = lm;
```

live 的遍历次数从 **O(列数 × live 数)** 降到 **O(live 数)** ✓。

## 3. S6.40：排序写回把整个范围物化进 live

### 问题

排序的写回阶段逐格 `ensureCell`：

```js
const t = ensureCell(r, ns.c1 + j);      /* ← 建 live 活对象！ */
t.v = cell.v; t.f = cell.f; t.s = cell.s; t.cmt = cell.cmt;
```

8 万格排序 → **live = 80 000** ✗✗ —— 直接违反本项目「存储始终保持列式、
live 只在用户正在编辑的那一格短暂存在」的硬目标。
后果：内存上涨，且**随后的快照慢 20 倍**（175 ms vs 8 ms）。

### 修法

直写列块（复用 S6.19/S6.21 的 `putBulkOverride`）：

```js
function sortWriteCell(st, r, c, cell) {
  st.putBulkOverride(r, c, { v: cell.v, f: cell.f, s: cell.s, cmt: cell.cmt });
}
```

- 同步版 `doSort` 与异步版 `doSortAsync` **都**改用它 ✓；
- 异步版顺带**删掉了行内的 `computeCell`** —— 它是冗余的：
  阶段 5 的 `recalcAllAsync` 本来就会全量重算 ✓。

修完：**live = 1**（只剩当前交互格）✓，排序后的异步快照 **291 ms → 11 ms** ✓。

## 4. 回归门禁（不靠计时，靠计数）

新增 `test/live-bloat-guard.assert.js`（10 条）：

1. 排序写回后 live 里几乎不剩活对象；
2. 排序写回后 live 规模远小于排序范围（不成平方级）；
3. **同步排序**同样不剩活对象；
4. 排序后第一列确实升序（**数据没丢、没乱**）；
5. 第二列排序后仍是一个完整排列（没有覆盖/丢失行）；
6. 前置条件：live 里有足够的活对象；
7. **v2 快照对 live 的遍历次数是线性的**（把 `live.forEach` 包一层计数器，判定确定、不抖）；
8. 旧实现会访问 `liveSize × 列数` 次；现实现明显更少；
9. 异步 v2 快照不会新增 live 活对象；
10. live 与非 live 两种状态下，v2 快照**逐字节一致**。

> 第 10 条是重要的自检：证明「不物化」没有改变快照内容 ✓。

## 5. 方法论：这次为什么 Node 看不见

**基准脚本总是先 `compact()`** → `live` 永远是空的 → 凡是复杂度依赖 `live.size`
的代码路径，Node 基准都测不出来。

教训（已写进 `docs/live-bloat-summary.md`）：
**基准必须覆盖「live 非空」这一状态** —— 那才是真实使用中的常态
（用户刚编辑过、刚排序过、刚粘贴过，live 里就有东西）。

新增的 `live-bloat-guard.assert.js` 就是这条教训的固化 ✓。

## 6. 仍未解决（诚实清单）

- **同步排序仍会独占满整个耗时**（223 ms 无心跳）—— 这是同步 API 的固有性质；
  UI 走的是 `rsSortAsync` ✓，同步版只留给脚本/测试用。
- **异步排序的最长独占 38 ms** 仍略高于理想的 16 ms（分片粒度 2000 行）——
  可把 `rowChunk` 调小换更平滑的曲线，但总耗时会略增；暂不改。
- **IndexedDB 仍无法在本机 Firefox 里验证**（详见 `docs/browser-verify.md`：
  file:// / http:// / tmpfs / xfs / headless / Xvfb / 单进程 pref 七种组合均报同一个
  Firefox 内部错误）→ 环境问题，非本项目代码问题 ⚠️。
