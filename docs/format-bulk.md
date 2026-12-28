# S6.19 选区级格式写入不再物化活对象（applyFormat / numFmtApply）

> 状态：已完成（2026-12-18）
> 相关：`docs/cells-enum.md`、`docs/lock-range.md`、`docs/struct-async.md`

## 1. 问题

「设置单元格格式」是**最高频**的编辑类操作之一（字体、颜色、对齐、数字格式
全部经由 `applyFormat`）。原实现逐格 `ensureCell`：

```js
function applyFormat(patch) {
  const ns = normSel();
  pushUndo();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = ensureCell(r, c);                       // ← 物化一个 live 活对象
    ct.s = internStyle(Object.assign({}, ct.s || {}, patch));
  }
  renderGrid();
}
```

`ensureCell` 会把该格**登记进 live**。选中 30 万行 × 4 列再套一个格式，
就是 **120 万个 live 活对象**（实测堆 +206 MB），而且存储从列式退化成非列式，
后续每一次读写都要多走一层 live 查找。

## 2. 改动

### 2.1 新增 `SheetStore.setStyleBulk(r, c, s)`

```js
SheetStore.prototype.setStyleBulk = function (r, c, s) {
  const idx = r * this.maxc + c;
  const live = this.live.get(idx);
  if (live !== undefined) { live.s = s; return; }   // live 格：原地改（不丢它的值）
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (!blk.s) blk.s = new Int32Array(blk.n);
  blk.s[i] = s ? styleIdOf(s) : 0;
  blk.rev++;
};
```

- **live 里的格**：原地改样式 —— 与旧实现逐字一致，且不丢它的值；
- **其余的格**：样式索引直接写进列块 —— **不物化、不读其余字段**（比整体重写快得多）。

### 2.2 `applyFormat` / `numFmtApply` 改用该接口，并按原样式缓存合并结果

合并后的样式只取决于「原样式」，而原样式来自样式池（对象身份稳定），
所以按原样式缓存合并结果即可 —— `internStyle` 要为样式**建键字符串**，
逐格调用很贵。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；负载 30 000 行 × 4 列（含空格、空值格、
公式、批注、已有样式）。

| 指标 | 旧（逐格 ensureCell） | 新（setStyleBulk） |
| --- | --- | --- |
| 结果 | 基准 | **逐格一致**（dump 长度 2 852 012，完全相同） |
| 耗时 | 215 ms | **226 ms（+5%）** |
| **新增 live 活对象** | **120 000** | **0** |

即：**用 +5% 的时间换掉了整个选区的 live 膨胀**，存储保持列式。

（第一版实现是「读 6 个字段 + 整体重写」，耗时 413 ms（+92%）；
改成只写样式索引后回到与旧实现持平。）

## 4. 正确性验证

新增 `test/format-bulk.assert.js`（8 条，全部通过）：

1. 格式套用结果与旧口径（逐格 `ensureCell`）**逐格一致**；
2. 格式套用**不新增 live 活对象**（存储保持列式）；
3. 表里有 live 格时结果仍逐格一致；
4. live 格不被额外物化（只原地改）；
5. 新样式与原样式**合并**（原字段保留）；
6. 无原样式的格得到新样式；
7. 格式套用确实改变了内容；
8. **格式套用可撤销回原样**（撤销差分仍正确）。

既有门禁无回归：`smoke` 11、`stylepool` 9、`history` 21，
完整 `bash test/ci.sh` **全部通过**。

## 5. 仍未解决（诚实清单）

- ~~其余选区级写操作仍未转换~~（**已解决**：putBulkOverride 已接入清除/简繁/填充（S6.20 bulk-writes））：填充（`copyCell`）、清除内容、清除格式、
  简繁转换、合并单元格居中等仍逐格 `ensureCell`。
  它们**确实要改每一格**，因此不能用「只改样式」这一招；
  可行方向是「直写列块（`putBulk`）」，但要处理 live 优先级语义
  （读路径 live 优先，直写列块前必须清掉该格的 live 覆盖），
  需逐个操作核对结果一致性，属后续独立任务。
- `putBulkOverride`（清 live 覆盖后整体重写）已就位但**当前未被使用**，
  留给后续的整体重写类操作。
