# S6.43 Chrome 实机验证：补上 IndexedDB 与多标签页协调

> 状态：已完成（真实 headless Chrome 137 实测）
> 入口：`bash test/chrome-verify.sh`（不进 CI，需本机 Chrome）
> 相关：`docs/browser-verify.md`（Firefox 侧）、`docs/multitab-conflict.md`、`docs/block-overflow-evict.md`

## 1. 为什么还要再验一次（Firefox 已经验过）

S6.37 在本机 headless **Firefox** 162 里跑通了应用启动、异步排序/快照/重算/撤销，
并证实 Worker 与 Web Locks 可用 —— 但留了一个缺口：

> **IndexedDB 在 Firefox 里不可用**：`PBackgroundIDBFactory` 后台进程报内部错误，
> `file://` / `http://` / xfs / tmpfs 全都失败（最小复现即失败，与应用无关）。

后果是**两条重要路径长期只有「假 IndexedDB」覆盖**：

- 冷存储换出/换入（`js/block-overflow.js`）；
- S6.38 多标签页写入协调（写锁 + 快照基线冲突判定）。

**Chrome 的 IndexedDB 正常**，所以用它把这两条路径在**真实存储**上跑一遍。

## 2. 实现差异（为什么不能直接复用 Firefox 那套）

| | Firefox（S6.37） | Chrome（S6.43） |
| --- | --- | --- |
| 取返回值 | Marionette 协议（`Runtime.evaluate`） | **没有 Marionette** → 页面自己 POST 回来 |
| 回收 | `test/browser/serve.js` 只做静态服务 | 同文件加 POST 落盘到 `RESULT_DIR`（带 CORS） |
| 后台进程 | `coproc`（命令文本无 `&` 才能过守卫） | **普通后台 + 显式 PID**（见下方坑） |

### 踩到的三个坑（都写进脚本注释，避免后人重犯）

1. **不能用 `coproc`**：Chrome 派生的子进程会继承 coproc 的管道，
   脚本结束时 bash 一直等管道关闭 → **挂死**。
2. **不能加 `--virtual-time-budget`**：它把定时器虚拟快进，而 IndexedDB 是**真实异步 I/O**，
   两者混用会让 `await IDB` 永不返回 → **卡死**（实测）。
3. **不能加 `--timeout=N`**：headless 的 `--timeout` 会在页面跑完前直接终止浏览器
   → 没有任何结果回传（实测：去掉后正常）。本脚本自己用轮询 + `trap` 控制生命周期。

## 3. 实测结果

### 3.1 能力探测（chrome-boot）

```json
{"errors":[],"ua":"...HeadlessChrome/137.0.0.0...","hasWorker":true,"hasLocks":true,
 "hasStream":true,"hasPerfMemory":true,"hasCollator":true,"hasStructuredClone":true,
 "hasIDB":true,"sheetsReady":true,"sheetCount":3,"hasGridDom":true,
 "logCounts":{"debug":0,"info":23,"warn":0,"error":0,"total":23}}
```

- **`hasIDB: true`** ✓（Firefox 是 `false`）；
- **`hasPerfMemory: true`** ✓ —— Chrome 有 `performance.memory`（Firefox 没有）。
  这**印证了 `mem-watch` 估算兜底的设计是必要的**：不能依赖 `performance.memory` 存在。
- 其余能力（Worker / Web Locks / File.stream / Intl.Collator / structuredClone）与 Firefox 一致 ✓。

### 3.2 应用冒烟（chrome-app-smoke）

```json
{"sortReturnsPromise":true,"busyDuringSort":true,"sortMs":187,
 "busyAfterSort":false,"snapshotV2Bytes":1434253,"snapshotMs":56,"recalcMs":197,
 "saveWhere":"indexeddb","saveLStorageHas":false,"saveHonest":true,
 "logCounts":{"error":0}}
```

- **`saveWhere: "indexeddb"`** ✓ —— 真实落盘到 IndexedDB（不再回退 localStorage）；
- `saveHonest: true` ✓ —— 保存失败时不谎报成功（S6.36 修的那条）；
- **0 个 error** ✓。

### 3.3 IndexedDB / 冷存储 / 多标签页协调（chrome-idb-probe）★ 本次重点

```json
{"rawIDB":"ok","adapterIsMemory":false,
 "evict":{"cold":31,"errors":[],"keys":["evicted","cold","errors","manifest"]},
 "coldReadRejected":true,"coldReadMsg":"工作表含有未加载的冷数据块，请先执行 blockOverflowLoadAll()",
 "afterLoadCells":1000000,"roundTripValuesOk":true,
 "saveWhere":"indexeddb","loadWhere":"indexeddb",
 "baselineAfterLoad":"smy6nmc-0vwogeet","saveSameBaseline":"indexeddb",
 "conflictDetected":true,"conflictDidNotOverwrite":true,
 "diskIdBefore":"smy6nn0-0qqhp6bf","otherId":"other-tab-0",
 "forceOverwrite":"indexeddb","forceDidOverwrite":true,
 "lockOrder":"aa1bb2","lockIsExclusive":true}
```

逐条读：

| 项 | 结果 | 含义 |
| --- | --- | --- |
| `rawIDB` | `"ok"` | **真实 IndexedDB 可用** ✓ |
| `adapterIsMemory` | `false` | 存储层选中了 IDB 适配器，**不是内存兜底** ✓ |
| `evict.cold` | `31` | 换出 31 个冷块成功，`errors` 为空 ✓ |
| `coldReadRejected` | `true` | **换出后同步读被正确拒绝**（coldBlock 保护）✓ |
| `roundTripValuesOk` | `true` | `loadAll` 后 **100 万格的值与换出前一致** ✓ |
| `saveWhere` / `loadWhere` | `indexeddb` | 保存与加载都走真实 IDB ✓ |
| `conflictDetected` | `true` | **S6.38 冲突判定在真实 IDB 下生效** ✓ |
| `conflictDidNotOverwrite` | `true` | **冲突时确实没有覆盖磁盘** ✓ |
| `forceDidOverwrite` | `true` | `force` 可覆盖 ✓ |
| `lockOrder` | `"aa1bb2"` | **写锁真的排他**（aa 的两段连续完成，bb 才开始）✓ |

## 4. 结论：两个此前的 ⚠️ 缺口现在关闭了

1. **冷存储路径首次获得真实 IndexedDB 验证** ✓
   （此前只有 fake-IDB 断言 + Firefox 里根本不可用）。
2. **S6.38 多标签页协调从「假 IDB 覆盖」升级为「真实 IDB 验证」** ✓。

同时**反向印证**了两条既有设计判断：

- `mem-watch` 的估算兜底是必要的（Chrome 有 `performance.memory`，Firefox 没有）；
- S6.36「保存失败不谎报」在真实 IDB 下也成立 ✓。

## 5. 仍未覆盖（诚实清单）

- **不进 CI**：需要本机 Chrome，因此只能手动跑（`bash test/chrome-verify.sh`）；
- ~~**多标签页「真两个标签页」未验**~~ → **已于 S6.66 关闭** ✓：`test/browser-verify-chrome.mjs` §4 用
  **同一个 BrowserContext 的两个页面 + 真实 IndexedDB** 跑通了完整场景（A 存 → B 判冲突 → 磁盘仍是 A 的数据 → B force 后覆盖）。
  并借此**发现且修掉了一个真实缺陷**（新开标签页基线为空导致保护失效）与一条名不副实的断言，详见 `docs/multitab-conflict.md` §6；
- **冷块在真实 IDB 下的性能特征未测**（本次只验证**正确性**：能换出、能换入、值一致）；
- **Firefox 的 IndexedDB 仍然不可用**（本机环境问题，非代码问题）—— 意味着 Firefox 用户在本机
  会走 localStorage 回退路径，这条路径本身已被 S6.36 修过「不谎报」✓。
