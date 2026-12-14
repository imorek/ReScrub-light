# S4.2 双树交叉复核与热数据合并记录

> 日期：2026-12-14
> 权威源：`/home/mouzn/Item/ReScrub-light`（基线 `cab7dd3`）
> 对照树：`/home/mouzn/Downloads/ReScrub-light-s4-2`（无 `.git`，只读）

## 1. 结论

对照的「块内 Uint32 窗口状态 + 数字下标依赖图 + eachFormula 零解包遍历」优于当前 hotKeys 方案，已合并。全量重算在本机达到 ≤2 s 目标，增量编辑保持亚毫秒。

移除 `test/hotview.assert.js` 与旧 `docs/hotview.md`，采用 `test/recalc.assert.js` 16 条专项断言及 `docs/p3-s4-2-recalc.md`。

## 2. 合并内容

### 块内窗口状态

- `winW/winD` 使用块内 `Uint32Array`，惰性分配；
- `recalcWin` 自增使旧窗口自然失效，不再清空整张 Map；
- 删除单元格时同步清零窗口位；
- live 与缓冲统一按下标读取。

### 数字下标依赖图

- `_ref/_dep/_volatile/pendingSet/curRefs` 全部使用 `idx = r * maxc + c`；
- 去除字符串拼接、字符串哈希和重复 `splitCellKey`；
- `evalWindow(idx)` 直接反推行列，图模式无需创建 stack 数组；
- 仅撤销脏键与旧版 legacy 递归继续使用字符串键。

### eachFormula

- 只遍历公式格及可选错误格，直接读取块内 f/err 索引；
- 跳过空列块，不再为每个格子 `unpack()` 新对象；
- live 与分块缓冲混排时按 live.has 去重，不漏不重。

## 3. 验证

- 热数据专项 **16/16**：跨块窗口、删格清位、300 次编辑、跨行块/跨列依赖、全量与增量一致、compact、TODAY 及下游；
- 公式 178/178、缓存依赖 14/14、增量 17/17、撤销 21/21、规模 13/13、样式池 9/9、流式快照 20/20；
- 加载、安全、防护、后端接口及完整 CI 全部通过。

## 4. 本机实测（30 万公式格）

| 指标 | 合并前 hotKeys 方案 | 合并后 |
|---|---:|---:|
| 全量重算 | 约 2340–2413 ms | **约 1898 ms，达到 ≤2 s** |
| 单格增量编辑 | 约 0.45 ms | 约 0.5 ms，未回退 |
| compact 后常驻内存 | 约 72.8 MB heap + 14.9 MB ArrayBuffer | 基本持平 |
| 快照 | 约 1.0–1.2 s | 约 1.1 s，仍属低频外部路径 |

对照文档中的约 1.3 s 来自另一环境；这里保留本机实际 1898 ms，不直接照搬。

## 5. 后续

- 对未变化的依赖边做复用，避免每次全量重算重复 `setCellRefs`；
- 流式导入、超限下沉、IndexedDB 溢出顺延为 P3-S4.3；
- 跨 sheet 引用若开放，必须扩展当前“本表 idx”键空间；
- 保留 eachFormula 的 live 覆盖断言，后续不得为追求速度漏掉直接活对象修改。