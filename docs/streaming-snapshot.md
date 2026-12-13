# S4.1 · 流式快照实施与双树合并记录

> 日期：2026-12-13
> 最终方案：`snapshotJSON()` 行块流式生成，双树复核见 `docs/cross-review-s4-1.md`。

## 1. 最终实现

- `jsonCellsInto()` 按行块遍历并复用 scratch，避免整簿 `toPlain()` 中间对象；
- 单元格直接生成 JSON 片段，常见空字段使用固定尾巴；
- 样式 JSON 按对象身份缓存，跨工作表共享；
- `snapshotJSON()` 将所有片段平铺到数组后一次 `join('')`，不是先物化整簿对象；
- `snapshot()` 保持元数据、cells 和 `cur` 的 JSON 契约，`restore()` 不变；
- `err == null`、`link === ''` 继续省略，JSON 体积保持约 60.4 MB。

合并时另外验证了：递归重读、普通值依赖登记、空字段兼容和快照键序。

## 2. 测试

`test/snapshot.assert.js` **20 条**，已加入 CI 第 6 步，覆盖：

- 与旧 `toPlain() + JSON.stringify` 逐字节一致；
- 文本逗号、引号、反斜杠、Unicode、数值和浮点；
- 公式、批注、错误码、超链接、冻结样式；
- 活对象与分块缓冲混合、空活对象；
- 键序、cells 位置、字段顺序与空 err/link 省略；
- 多工作表与 snapshot → restore → snapshot 稳定。

`test/snapshot.peak.js` 可用 `old|new` 在独立进程中测量峰值 RSS，避免同进程垃圾回收影响判断。

## 3. 实测与未达标项

30 万行 × 4 列：

| 指标 | 结果 |
|---|---:|
| 快照时间 | 约 **1.0–1.2 s**，未达到 ≤300 ms |
| JSON 体积 | **60.4 MB**，未膨胀 |
| compact 后常驻内存 | 约 **72.8 MB heap + 14.9 MB ArrayBuffer** |
| 全量重算 | 约 2.6–2.9 s，后续热视图继续优化 |
| 单格增量编辑 | 约 0.5–0.6 ms |

**结论：这是实现完整性、兼容性和内存峰值控制的改进，不是快照耗时达标。** 当前成本仍主要来自唯一字符串生成、逐格解包和 JSON 拼接。

## 4. 后续

- 对连续 Block 复用读取与序列化缓冲，减少逐格函数调用；
- 快照与撤销继续分离，快照只承担低频外部 JSON 契约；
- 峰值统一使用独立进程 `snapshot.peak.js old|new`；
- 后续优化不得改变空 err/link 省略规则，也不得改变外部 JSON 格式。