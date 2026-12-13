# S4.1 · 流式快照实施记录

> 日期：2026-12-13
> 实现：`SheetStore.prototype.toJSONString()` 与 `snapshot()` 的流式拼接。

## 1. 实现

- 新增 `toJSONString()`：按 `keys()` 的固定顺序逐格生成 JSON，不再先调用 `toPlain()` 物化整簿纯对象。
- 元数据仍使用原生 `JSON.stringify`，`cells` 以流式字符串嵌入，保留原有字段顺序与 `cur`。
- 使用 `readStruct()` 逐格读取并调用一次原生 `JSON.stringify`，保证错误、样式、特殊字符和文本转义一致。
- 输出采用增量字符串拼接，不把 120 万个 JSON 片段先保存在数组里，避免额外瞬时峰值。
- `snapshot()` 最终按 `sheets` 数组和 `cur` 拼接完整 JSON；`restore()` 格式不变。

## 2. 正确性

新增 `test/snapshot.assert.js` 4 条，已加入 CI 第 6 步：

1. 流式结果与原生 `toPlain() + JSON.stringify` 逐字节一致；
2. snapshot → restore → snapshot 的键序与语义一致；
3. 将 `toPlain()` 改为抛错后快照仍可执行，证明不再物化整簿纯对象；
4. 引号、换行、反斜杠、Unicode、错误码和多工作表可正常解析。

公式、撤销、增量、规模、样式池及完整 CI 均通过。

## 3. 实测与结论

30 万行 × 4 列：

| 指标 | 修改前 | 修改后 |
|---|---:|---:|
| 快照时间 | 约 1057 ms | 约 1014–1200 ms，未达 ≤300 ms |
| JSON 体积 | 60.4 MB | 60.4 MB，未膨胀 |
| 常驻内存口径 | heap + ArrayBuffer 约 86.6 MB | 约 78–81 MB（本机当次） |

**结论：这是内存和兼容性改进，不是时间优化完成。** 流式路径消除了整簿 `toPlain()` 中间对象，但当前主要成本仍是键遍历、逐格解包和逐格 JSON 字符串生成，时间未达目标。

## 4. 后续

- 对快照增加按 Block 的批量/复用读取，减少逐格函数调用；
- 为连续键区间直接生成 JSON 片段，避免重复键排序；
- 在不生成整簿对象的前提下复用单元格序列化缓冲；
- 保留 `test/snapshot.assert.js` 作为格式兼容门禁，后续优化不得改变 JSON 契约。