# S6.41 —— 批量填充类命令不再物化 live 活对象（附新旧实现逐格对拍）

> 状态：已完成（2026-12-19）
> 相关：`docs/browser-perf-live-bloat.md`、`docs/live-bloat-summary.md`、`docs/format-bulk.md`、`docs/bulk-writes.md`

## 1. 起因

S6.39/S6.40 之后，我系统审计了全仓库的 `ensureCell` 调用点，
找出**仍会在批量操作中物化 live 活对象**的写法：

| 位置 | 操作 | 原写法 | 物化规模 |
| --- | --- | --- | --- |
| `js/commands.js` | 等差数列填充 | `getCell(r-1,c1)` + `ensureCell(r,c1)` | 整列 |
| `js/commands.js` | 等比数列填充 | 同上 | 整列 |
| `js/commands.js` | 仅填充格式 | `getCell` + `ensureCell` | 整个选区 |
| `js/commands.js` | 不带格式填充 | `getCell` + `ensureCell` | 整个选区 |
| `js/interaction.js` | 拖拽填充（基础复制回退路径） | `getCell` + `ensureCell` | 整个填充范围 |
| `js/dialogs.js` | 超链接（范围批量） | `ensureCell` | 整个选区 |

**关键点：读也会物化。** `getCell(r,c)` → `st.objRC(r,c)` → `obj()` → `live.set(idx, o)` ✗
—— 所以「只读一下上一行再写下一行」的数列填充，一样会把整列塞进 live。

## 2. 改动

### 2.1 新增 `SheetStore.patchCell(r, c, patch)`

```js
/* 按「字段补丁」写一格：只改补丁里出现的字段，其余原样保留；**不物化 live 活对象**。 */
SheetStore.prototype.patchCell = function (r, c, patch, scratch) {
  const cur = this.readFields(r, c, scratch);   /* 非物化读 */
  for (const k in patch) if (hasOwn(patch, k)) cur[k] = patch[k];
  this.live.delete(r * this.maxc + c);
  this.putBulk(r, c, cur);                       /* 直写列块 */
};
```

配套：
- 读用 `readFields` / `readV`（**非物化**）✓；
- 写用 `patchCell`（直写列块）✓；
- **脏键必须显式登记**：原先 `ensureCell` 顺带把键加进 `dirtyKeys`，
  改成直写后这一步没了 ✗ → 撤销会漏掉这一批改动 ✗✗。
  因此每个调用点都补了 `markDirtyKey(CS().name, r + '_' + c)` ✓。

### 2.2 各命令的改法

- **等差/等比填充**：`st.readV(r-1, c1)` 取上一行 → `st.patchCell(r, c1, { v })` ✓；
- **仅填充格式**：`st.patchCell(r, c, { s })`（只改样式，其余保留）✓；
- **不带格式填充**：`st.patchCell(r, c, { v, f })`（保留目标格的样式/批注/链接）✓；
- **拖拽填充回退路径**：同上有损复制改为「读源 → patch 目标 + 显式标脏」✓；
- **超链接批量**：`readFields` 取当前样式 → 合并 → `patchCell(r, c, { s, cmt })` ✓。

### 2.3 一个被顺手清掉的冗余

「不带格式填充」原先在循环里逐格 `computeCell(r,c)`，
而命令末尾的 `rsRecalcThen` 本来就会全量重算 ✓ → 行内重算是**冗余**的，删掉 ✓。

## 3. 验证：新旧实现逐格对拍

新增 `test/bulk-fill-parity.assert.js`（15 条）。
做法：把 **S6.41 之前的旧实现逐字抄成参考函数**，
在两张内容相同的表上分别跑「新实现」与「旧实现」，**逐格逐字段**比对
（`v / f / s / cmt / link / err` 六项）。

| 断言 | 结果 |
| --- | --- |
| 等差数列填充：新旧实现逐格逐字段一致 | ✓ |
| 等差填充后 live 几乎不剩活对象 | ✓ |
| 等比数列填充：新旧实现逐格逐字段一致 | ✓ |
| 仅填充格式：新旧实现逐格逐字段一致 | ✓ |
| 仅填格式后 live 几乎不剩活对象 | ✓ |
| 不带格式填充：新旧实现逐格逐字段一致 | ✓ |
| **自检：填充确实改了目标行**（不是「两实现都没动」的假一致） | ✓ |
| **撤销后目标行恢复原值**（脏键登记正确） | ✓ |
| `patchCell` 改了 v | ✓ |
| `patchCell` 未提及的样式/批注/链接/公式保持不变 | ✓（4 条） |
| 1000×4 不带格式填充后 live 几乎不剩活对象 | ✓ |
| 填充结果正确（值取自源行） | ✓ |

> 「自检」与「撤销还原」这两条是**必须的**：本测试在编写过程中真的抓到过
> 「两实现都没动却一致」的假通过（选区被测试脚本自己漏设）✓ ——
> 这正是项目规则「差分/往返测试必须带自检」的现实例证。

## 4. 已知的行为差异（诚实记录）

| 项 | 旧实现 | 新实现 | 说明 |
| --- | --- | --- | --- |
| 目标格不存在时的「存在性」 | `ensureCell` 会**建出一个空活对象** | `patchCell` 写列块，**可能不产生存在位** | 对「无值无样式无批注」的格不可见；UI 表现一致 ✓ |
| 「仅填充格式」目标格样式为 null | 建出空活对象 | 只写样式索引（null → 0） | 同上 ✓ |

其余（值/公式/样式/批注/链接/错误）**逐格一致** ✓（对拍已证）。

## 5. 仍未解决（诚实清单）

- **拖拽填充的主路径**（`js/fill.js` 的智能填充引擎）本来就用 `putBulkOverride` ✓
  不物化 live ✓；本阶段改的是 **fill.js 缺失时的回退路径** ✓。
- **超链接/批注的对话框批量写**已改 ✓，但对话框本身仍是同步执行 ✗
  （大选区时仍会独占主线程）—— 未量化，待后续。
- `readFields` 每次返回一个新对象（除非传 `scratch`）✓；
  大批量场景可传 scratch 复用 ✓（本阶段未在所有调用点使用）⚠️。
