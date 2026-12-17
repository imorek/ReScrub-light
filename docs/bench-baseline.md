# 基准基线与劣化检出（S5 回归门禁）

> 目标：把 `docs/optimization-plan.md` 已经达标的性能指标钉住，防止后续改动
> 悄悄把某条已经优化好的路径拖慢——**快过的地方不能再退回去**。

## 一、这道门禁补的是什么

S1~S4 把重算、撤销、视口、导入几条热路径都优化到了目标值以内。可现行 CI 只能回答
「断言是否通过」，回答不了「是否变慢」：把 `recalcAll()` 改慢一倍、断言照样全绿。

S5 做的就是给性能加一道可量化、可回滚的闸：以一份**基线文件**记录当前水位，每次改完
与它逐项比对，任何一项超出容差就失败退出，并明确打印是哪个键、从多少变到多少、倍率几何。

## 二、文件清单

| 文件 | 作用 |
|---|---|
| `test/bench.js` | 30 万行规模基准，`--save` 建基线、`--baseline` 比劣化 |
| `test/bench-baseline.json` | 权威基线（30 万行 × 4 列 = 120 万格），随机器锚定 |
| `test/bench-baseline.assert.js` | 机制自检：文件、链路、劣化检出、阈值可调、跨规模保护，共 13 条 |
| `test/rebuild-bench-baseline.sh` | 同机型重建基线 |
| `test/verify-bench-stability.js` | 连续稳定性验证：串行 N 次判定，汇总逐项最小 / 最大与相对基线的最大比值 |

## 三、判定口径

- **每项时间指标跑 3 轮取中位数**（`--samples` 可调，默认 3）。单次采样在共享机器上摆动
  可达 ±45%，正好落进 35% 容差里，会把正常抖动误判成劣化；3 轮中位数能压掉单次 GC 尖峰，
  又不像「取最小值」那样系统性低估。**基线与判定必须同一口径**，基线 `meta` 记着 `samples`，
  两边轮数不一致时 `--baseline` 会提示「采样轮数不同」。
- 逐项取**本次实测 / 基线值**的比值，**超过容差**且**绝对增量 ≥2 ms** 才算劣化；
  两个条件同时满足，避免亚毫秒项的抖动造成误报。
- 默认容差 **35%**（`TOLERANCE = 1.35`），绝对增量门槛 **2 ms**（`MIN_DELTA = 2`）。
- 内存与字节量（键名以 `MB` 结尾或 `Bytes<数字>` 结尾）**只记录、不判劣化**——它们受
  GC 时机影响，波动大且不代表真实峰值；真实峰值用隔离进程量（`test/snapshot.peak.js`）。
- 元数据（规模 / 容差 / 采样轮数）不是性能指标，同样不参与判定。当前基线在 30 万行下
  判定 **17 项**、忽略 **20 项**（14 项内存 / 字节指标 + 6 项元数据）。

## 四、阈值可调、可回滚

阈值既能从命令行传，也能从环境变量传，两者随时可放宽或收紧：

```bash
# 命令行
node --expose-gc --max-old-space-size=3000 test/bench.js --baseline test/bench-baseline.json --tolerance 1.5
# 环境变量（同一组默认值的两种改法）
BENCH_TOLERANCE=1.5 BENCH_MIN_DELTA=5 node --expose-gc --max-old-space-size=3000 test/bench.js --baseline test/bench-baseline.json
```

- **放宽即放行**：某次判定因机型或环境差异误报，临时调宽容差即可让门禁恢复绿，不必回滚代码。
- **收紧即更高门槛**：想抓更小的劣化，把容差调到 1.05 甚至 1.01。
- **整段跳过**：`BENCH_SKIP_BASELINE=1 bash test/ci.sh` 只采集不判定。
- `--quick` 下第 9 步整段不跑，因此本地快速迭代不受影响。

## 五、基线随机器锚定

基线文件 `meta` 记录采集时的机器画像，跨机型复用前先核对这三项：

```json
"meta": {
  "rows": 300000, "cols": 4, "formulas": 300000,
  "node": "v20.20.2", "at": "2026-12-17T06:45:10.540Z",
  "platform": "linux/x64", "cpu": "Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz",
  "samples": 3, "aggregate": "median",
  "tolerance": 1.35, "minDelta": 2
}
```

- 运行机型与基线 `cpu` 不同时，`--baseline` 会打印「基线机型与本次不同」的提示；
  规模对不上时提示「基线与本次规模不同」；采样轮数对不上时提示「采样轮数不同」。
  这些提示不改变退出码，只提醒你别误读数字。
- 换机器、换 Node 大版本，或改了 `--samples` 之后，用 `bash test/rebuild-bench-baseline.sh`
  在同机型重建基线，不要拿跨机型或不同轮数的基线直接判劣化。

## 六、CI 接入

`test/ci.sh` 第 9 步：

```bash
BENCH_BASE="test/bench-baseline.json"
node --expose-gc --max-old-space-size=3000 test/bench.js --baseline "$BENCH_BASE"
```

- 基线存在且未设 `BENCH_SKIP_BASELINE` 时走对比路径，劣化或执行失败都会 `mark_fail`。
- 基线不存在时退化为「只采集、不判定」，门禁不会因缺基线而失效。
- 30 万行基准需要大堆：默认堆会 OOM，因此固定 `--expose-gc` 与 `--max-old-space-size=3000`，
  与 `rebuild-bench-baseline.sh` 的参数一致，两边口径相同。

## 七、实测数字（本机基线，3 轮取中位数）

环境：v20.20.2，`linux/x64`，Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz；规模 30 万行 × 4 列 = 120 万格。

| 指标 | 基线值（v20.20.2 · Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz） | 目标 |
|---|---|---|
| `undo.snapshotMs` snapshot() 整簿序列化 | 1045 ms |
| `undo.restoreMs` JSON.parse 快照（V8 参照） | 1323 ms |
| `undo.restoreWriteMs` restore() 写入列块（S6.2 优化项） | 1566 ms | ≤1900 ✓ |
| `undoDiff.baseMs` structOfSheets() 建基线 | 1692 ms |
| `undoDiff.opMs` 单格编辑（含记脏） | 0.034 ms |
| `undoDiff.settleMs` 结算（脏集 → 差分） | 0.152 ms |
| `undoDiff.applyMs` applyCellOps() 撤销一次 | 0.149 ms |
| `calc.recalcMs` recalcAll() 全量重算 | 1303 ms |
| `calc.edit1Ms` 单格编辑（增量闭包） | 0.315 ms |
| `calc.closure10kMs` 1 万格闭包重算 | 106 ms |
| `viewport.layoutMs` layout() 建前缀和 | 0.131 ms |
| `viewport.visRowsLinearMs` visRows() 线性扫描 | 32.004 ms |
| `viewport.visRowsBinaryMs` visRows() 二分查找 | 0.021 ms |
| `sort.oldPipelineMs` 排序管线：旧式 | 456 ms |
| `sort.productMs` 排序管线：产品 | 332 ms |
| `sort.product50kMs` 排序管线：产品 @ 5 万键 | 58.823 ms |
| `sort.productNumericMs` 排序管线：产品 @ 30 万数值键 | 184 ms |
| `storeTyped.buildMs` 列式存储构建（120 万格） | 1492 ms |
| `snapshotV2.writeMs` 快照 v2 写出（紧凑格式） | 673 ms | ≤1200 ✓ |
| `snapshotV2.parseMs` 快照 v2 JSON.parse（V8，参照） | 227 ms | ≤700 ✓ |
| `snapshotV2.jsonMB` 快照 v2 体积 | 12.7 MB | （v1 约 61 MB） |
| `snapshotStream.streamMs` 流式快照 | 924 ms |
| `snapshotStream.legacyMs` 旧 toPlain 物化快照 | 3938 ms |

> 基线由 `bash test/rebuild-bench-baseline.sh` 在本机生成（v20.20.2 / linux/x64 / Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz，采样 3 轮 median）。跨机型或换 Node 大版本后必须重建，
> 不要拿别台机器的绝对值判劣化——`--baseline` 会在机型 / 规模 / 轮数不一致时给出提示。
>
> 排序两行是 S6.1 的口径（提取 + 比较整条管线），`sort.product50kMs` 挂着 ≤100 ms 的门禁；
> 30 万行合成键只作压力参考，不设门槛。
>
> 带「未达标」的项本就超目标，属 `docs/optimization-plan.md` 已登记的待优化项；
> S5 管的是它们**不再变慢**，而不是要求它们此刻达标。

- 只有一项比值超过 35% 容差：`viewport.visRowsBinaryMs` ×1.36，其绝对增量仅 0.01 ms，
  远低于 2 ms 门槛，被拦下不判劣化；`viewport.layoutMs` ×1.27 未超容差，绝对增量也只有
  0.04 ms——两项都是亚毫秒指标，正是「比值 + 绝对增量」双条件要处理的抖动情形。
- 其余 15 项最大比值都在 ×1.06 以内，离 35% 容差留有明显余量，同一份代码不再时绿时红。

验证脚本 `test/verify-bench-stability.js` 直接给出这张表：串行跑 N 次判定，逐项汇总
最小 / 最大与相对基线的最大比值。常规用法 `node test/verify-bench-stability.js --runs 3`；
单条命令有时限的环境按 `--runs 1` 分次执行。小规模（2 万行）实跑 3/3 全绿、退出码 0，
确认脚本链路可用。它不进 `--quick`，也不挂进 `test/ci.sh`——CI 第 9 步跑单次判定即可。

## 八、机制自检（13 条）

`test/bench-baseline.assert.js` 用小规模（2000 行）在几十秒内验证整套机制，可进 `--quick`：

- A1~A6：基线文件存在且合法、`meta` 记录规模 / Node / 机型 / 采样口径、覆盖全部 8 个指标组。
- B1~B2：`--save` 建基线后同规模 `--baseline` 自比在宽容差下 PASS（正常不误报）。
- C1~C2：把「旧基线」伪造成远优于当前（值缩小 10 倍），默认容差下必须 FAIL 并标 ⚠。
- D1~D2：放宽阈值后同一份伪造基线放行（一次误报可回滚）；收紧阈值到 1% 后，5% 的**确定差异**
  也被拦住（用人工构造的差异而非自然波动，避免中位数采样后波动恰好为 0 造成漏检）。
- E1：基线与运行规模不同时给出提示。

真机全量验证：30 万行 `--baseline test/bench-baseline.json` → **判定 23 项、忽略 21 项、
基准对比 PASS**；自检 13/13。

## 九、已知限制

- 基线是**绝对毫秒值**，只在同机型、同 Node 大版本、同采样轮数下可比；跨机型或换轮数必须重建。
- 内存 / 字节类指标不参与判定，防劣化只覆盖时间类指标。
- 采样轮数属于口径的一部分：改了 `--samples` 必须重建基线，否则基线数字与本次不可比。
- 3 轮中位数把整次基准耗时抬到单次采样的约 3 倍（约两三分钟），因此第 9 步不进 `--quick`。
- 自检用小规模跑，其数字波动比 30 万行大，因此自检里对自比显式用宽容差；这与「30 万行
  真实对比用 35% 默认容差」是两件事，不要互相套用。
- 机制不改变任何热路径代码，纯门禁；关掉它只需删基线文件或设 `BENCH_SKIP_BASELINE=1`。
