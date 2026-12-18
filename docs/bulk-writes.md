# S6.20 选区级写操作不再物化活对象（清除 / 简繁转换 / 填充）

> 状态：已完成（2026-12-18）
> 相关：`docs/format-bulk.md`、`docs/cells-enum.md`、`docs/lock-range.md`

## 1. 问题

S6.19 把「设置单元格格式」改成了直写列块，但另外三类选区级写操作仍逐格调
`getCell` / `ensureCell`：

| 操作 | 位置 | 原写法 | 副作用 |
| --- | --- | --- | --- |
| 清除内容 / 清除格式 / 全部清除 | `js/history.js` `clearSel()` | `getCell(r,c)` + 改字段 + 可能 `delete cells[...]` | 整个选区物化成 live 活对象 |
| 简繁转换 | `js/bootstrap.js` `convertChars()` | `getCell(r,c)` + 改 `ct.v` | 同上 |
| 填充（复制格） | `js/commands.js` `copyCell()` | `ensureCell(tr,tc)` + 改 v/f/s | 同上 |

`getCell` 会**登记 live**（`store.objRC` → `obj()` → `live.set`），
所以一次「清除选中区域」就能把上百万个格塞进 live：
30 万行 × 4 列实测 **+120 万个 live 活对象 / 堆 +206 MB**，
存储从列式退化成非列式，后续每次读写都多走一层 live 查找。

## 2. 改动

### 2.1 `clearSel()`（`js/history.js`）

改为「先不物化地收集，再逐格写回」：

```js
st.eachInRange(ns.r1, ns.c1, ns.r2, ns.c2, function (r, c, ct) {
  targets.push([r, c, ct.v, ct.f, ct.s, ct.cmt, ct.err, ct.link]);
  markDirtyKey(sh.name, r + '_' + c);
});
// …按模式改字段…
if (!v && !f && !s && !cmt) { st.remove(r * st.maxc + c); continue; }   // 全空即整格删除
st.putBulkOverride(r, c, { v: v, f: f, s: s, cmt: cmt, err: err, link: link });
```

**判定口径与旧实现逐字一致**（注意 `err` / `link` 不计入「全空」判定，
这是旧行为，本阶段照搬未改）。

### 2.2 `convertChars()`（`js/bootstrap.js`）

不物化的矩形遍历筛出需要转换的格，再用 `writeV()` 直写
（`writeV` 在该格不处于 live 时直接写列块，不新建 live 条目）。

### 2.3 `copyCell()`（`js/commands.js`）

目标格改用 `putBulkOverride()` 直写列块。
**旧实现只复制 v/f/s，目标的批注/错误/链接保持原样** —— 该语义照搬
（因此写回时读的是目标自己的 cmt/err/link，而不是源格的）。

### 2.4 `putBulkOverride()` 的语义

读路径是「live 优先于列块」，所以直写列块前必须**清掉该格的 live 覆盖**，
否则写进去的值会被旧 live 对象盖住（写进去却读不出来）。
`putBulkOverride(r, c, o)` = `live.delete(idx)` + `putBulk(r, c, o)`。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；负载 2000 行 × 4 列（含空格、空值格、
公式、批注、样式、链接）。

| 操作 | 新旧结果 | 旧 live 新增 | 新 live 新增 | 耗时 |
| --- | --- | --- | --- | --- |
| `clearSel(content)` | **完全一致** | 1045 | **0** | 18 → 26 ms |
| `clearSel(format)` | **完全一致** | 5650 | **0** | 39 → 49 ms |
| `clearSel(all)` | **完全一致** | 0 | **0** | 15 → 18 ms |
| 简繁转换 | **完全一致** | — | — | — |
| `copyCell`（填充） | **完全一致** | — | — | — |

## 4. 正确性验证

新增 `test/bulk-writes.assert.js`（8 条，全部通过）：

1. `clearSel(content)`：新旧写法结果完全一致；
2. `clearSel(content)`：不新增 live 活对象；
3. `clearSel(format)`：新旧写法结果完全一致；
4. `clearSel(format)`：不新增 live 活对象；
5. `clearSel(all)`：新旧写法结果完全一致；
6. `clearSel(all)`：不新增 live 活对象；
7. 简繁转换：新旧写法结果完全一致；
8. `copyCell`（填充）：新旧写法结果完全一致。

数据覆盖：空格、存在但全空的格、公式格、批注格、已有样式格、带链接格。

既有门禁无回归：`smoke` 11、`history` 21、`undo-gate` 9，
完整 `bash test/ci.sh` **全部通过**。

## 5. 过程中发现并修正的一个对比口径问题

第一版对比脚本里，**旧路径的复刻漏掉了 `clearSel()` 末尾的 `recalcAll()`**，
于是公式格的值在两条路径上不一致（旧路径没重算、新路径重算了）。
真实 `clearSel()` 末尾是有 `recalcAll()` 的 —— 补上后两条路径完全一致。

这说明「复刻旧实现做对拍」时**必须连同尾部的连带动作一起复刻**，
否则会把对比脚本的缺陷误判成新实现的缺陷。

## 6. 仍未解决（诚实清单）

- **公式格仍会物化**：`copyCell` 对带公式的目标格要调 `computeCell()`，
  而 `evalWindow` 内部用 `getCell` 取格 → 该格进入 live。
  把公式求值也改成不物化，需要改计算层的取格方式，属独立任务。
- **`pasteClip()`（粘贴）**仍逐格 `ensureCell`，未转换；
  它与 `copyCell` 同类，可复用本阶段的 `putBulkOverride` 写法。
- 其余零散的选区级循环（合并单元格居中、自动列宽等）本就是**小范围**操作
  （列数或行数级别），未构成瓶颈，未改。
