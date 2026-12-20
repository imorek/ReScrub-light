# S6.48 跨块共享字符串（块记录 v3 + strtab 分片持久化，B1）

> 状态：**已完成**（2026-12-20）。配套断言 `test/block-shared-str.assert.js`（37 条，进 CI 第 6 步）。

## 起因

块记录 v2 把字符串**内联**在每条记录里：同一字符串在 N 个块出现 N 次。
200 万格换出后磁盘 59.8 MB（`docs/audit-s6.md` §5.2）。内存侧 intern（strTab/strMap）
早已去重，磁盘侧没有。

## 做法（js/block-overflow.js）

- **记录格式 v3**：`blockRecord` 产 `{ version: 3, id, c, b, n, pos, vals, extras, strs }`——
  字符串槽位（vals 的文本格、extras 的 f/cmt/link）存 `{ str: 全局表 id }`（数值格不变）；
  记录尾部 `strs` = 本块新增字符串字面量（按 id 升序），仅供安装时重建该块表视图。
- **strtab 分片持久化**：工作簿级字符串表按 65536 条/片落为独立记录
  （`strtab:0001`…，append-only，每次落片 rev +1）；manifest 增 `strtab` 段，
  钉住每片 id + rev + from（校验锚点）。
- **换入路径**：`loadBlock` 读 v3 记录 → `blockOverflowRecordNeedsStrTab` 判断是否引用
  字符串 id（纯数值 v3 记录零额外 IO）→ `blockOverflowEnsureStrTab` 按清单装载分片
  （记录 rev ≠ 清单 pin → 拒；清单缺失时扫全量 `strtab:*` 兜底，崩溃自救）→
  `blockOverflowRecordV3ToV2` 把 id 还原为字面量后走 v2 安装路径。
- **迁移**：旧工作簿首次换出时 `blockOverflowMigrateOldRecords` 把同快照基线的
  v1/v2 记录整体升级为 v3（写新 strtab 片 + v3 块记录，走既有 manifest 事务）。
- **兼容**：`installBlockRecord` 同时接受 v1（cells）/ v2（内联字面量）/ v3（id 化）；
  旧记录照常可读。
- **不做**：不引入内容哈希去重（strMap 已是 intern 语义）；不改内存态 SheetStore；
  不动 save/load 快照路径（外部契约，另案）。

## 断言（37 条）

v3 往返逐格对拍 v2（含 f/s/cmt/err/link）/ 高重复率整簿换出（740 行 × 100 列，
distinct 字符串超一片容量 → strtab:0001 满 65536 条）/ 清单钉住的片 rev 与记录一致 /
篡改片 rev → 新页面换入被拒（`/strtab/`）/ 未篡改对照正常换入 / v1/v2 旧记录仍可安装 /
清单丢失时按记录兜底恢复 / 迁移完成后清单带 strtab 段 / 新页面按清单恢复冷标记并完整换入。

## 验证

`block-overflow / block-batch / block-manifest / block-race / block-view / idb /
save-real / fileio / block-shared-str` 全部 PASS（2026-12-20）。
