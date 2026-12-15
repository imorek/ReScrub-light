# S4.3.4 / S4.4.1 双树互证报告

## 1. 范围

- 权威基线：`/home/mouzn/Item/ReScrub-light`，提交 `7c34917`。
- 只读对照：`/home/mouzn/Downloads/ReScrub-light-s4-3-4`。
- 对照重点：双槽 manifest、崩溃恢复、非破坏性换入、快照提交和撤销差分内存。
- 对照树不整树覆盖，旧记录不猜测归属。

## 2. 双方原有验证

| 项目 | 实测 |
| --- | --- |
| 对照 `block-manifest.assert.js` | **35/35** |
| 对照 `block-overflow.assert.js` | 34/34 |
| 对照 `block-race.assert.js` | 9/9 |
| 对照完整 `ci.sh --quick` | 全部通过 |
| 对照单文件冷块测试 | 因 `/home/mouzn/Downloads/ReScrub-light.html` 不存在而跳过，不能记为已验证 |
| 当前原有 manifest | 13/13 |
| 当前撤销超限短路 | 9/9，真实 30 万行导入内存优化已单独实测 |

对照的双槽 `writing/complete`、只读检查、枚举能力和人工入口有参考价值；其恢复仲裁与当前精确快照基线不同，不能用 35 条数量替代语义判断。

## 3. 关键互证发现

### 3.1 对照值对账会覆盖新值（实测）

对照 `coldManifestVerdict()` 在同坐标值不同时仍可能返回 `superset`。实测内存为 `new-snapshot`，外部同坐标为 `old-block` 并多一个 `old-extra`，恢复后内存变成 `old-block`。

因此不合并对照的 `same/superset/conflict` 覆盖算法。当前继续以精确 `snapshotId` 决定能否应用记录；ID 不同直接隔离。

### 3.2 当前提交竞态（实测后修复）

旧当前实现会在 `blockOverflowCompleteSnapshot()` 时抓取整个当前 coverage。若 JSON 生成后、提交完成前重新换出，新增记录也会被清理，运行时 `cold` 随后找不到记录。

修复：

- 新增 `blockOverflowCaptureSnapshot()`，在 JSON 序列化时固定覆盖令牌；
- 提交后只清理令牌内的旧记录；
- 提交期间新增覆盖及其运行时冷块保留；
- `test/block-race.assert.js` 新增 2 条，合计 11/11。

### 3.3 回退快照新旧（实测后修复）

旧加载逻辑总是优先 IDB，可能让较旧的 IDB 快照覆盖回退保存后的新 localStorage。现改为同时读取快照头并比较记录 `at`；manifest 仍只接受精确 ID，不以时间判断覆盖关系。新增第 13 条 IndexedDB 断言。

### 3.4 清单写入失败与无清单恢复

吸收对照的枚举思想，但不采用无基线对账：

- 内存适配器新增 `all()`；默认适配器支持 IDB `getAll` 与 localStorage 前缀扫描；
- 每条 Block 记录新增 `sheet/baseSnapshotId/baseLoaded`；
- manifest 缺失时，只恢复与当前快照 ID 相同的记录；旧无 ID 记录隔离；
- 不能枚举返回 `unavailable`，不误判为空；
- 清单写入失败返回 `manifestError`，保留换出结果和块记录；
- manifest 有效但基线不符时仍返回 `stale`，不借枚举绕过仲裁。

## 4. 最终测试与基准

- manifest：**19/19**；
- Block 竞态：**11/11**；
- IndexedDB：**13/13**；
- Block 语义 34/34、视口 3/3、扩容 27/27、扩容导入 9/9；
- 500 块纯计算恢复：`manifestMs = 1/1/2 ms`，`unlistedMs = 1/1/1 ms`，样本值恢复正确。该数字不含真实 IndexedDB 读写，不与对照报告的 3.6 ms 直接宣称倍数优势；
- 撤销超限短路保持独立基准与 9 条断言，不受 manifest 合并影响；
- `bash test/ci.sh`：**全部通过**；公式、撤销、导入、Block、扩容、后端及全部性能基准均完成。

## 5. 未合并内容

- 不采用对照的无快照 ID 值对账和破坏性换入；
- 不把双槽 `writing/complete` 误认为能解决快照与块记录跨记录事务；当前使用精确 ID、覆盖令牌和条件清理；
- 不将单文件版跳过项写成通过；
- 多标签页写协调、自动水位和全表操作异步化仍未完成。
