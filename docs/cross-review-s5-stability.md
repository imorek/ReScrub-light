# S5 基准稳定性双树互证报告

## 1. 范围

- 权威基线：`/home/mouzn/Item/ReScrub-light`，提交 `474f4a6`。
- 只读对照：`/home/mouzn/Downloads/ReScrub-light-s5-stability/ReScrub-light`。
- 对照树范围：把 30 万行基准从「只采集」升级为「3 轮中位数 + 基线锚定 + 劣化即失败 + 阈值可调 + 连续稳定性验证」。

## 2. 合并前的问题

- CI 第 9 步跑 `node test/bench.js`（单次采样、默认堆）：内存读数为近似值、30 万行档有 OOM 风险；
- 断言全绿不代表没有性能回归——把 `recalcAll()` 改慢一倍，门禁照样通过；
- 对照文档自述单次采样在共享机器上摆动可达 ±45%，正好落进 35% 容差，会把正常抖动误判成劣化。

## 3. 合并内容

1. `test/bench.js`：每个时间指标跑 3 轮取中位数（`--samples` 可调），新增 `--save` / `--baseline`、`BENCH_TOLERANCE` / `BENCH_MIN_DELTA`，机型与采样口径随基线记录；
2. 劣化判定口径：比值 > 35% **且**绝对增量 ≥ 2 ms；内存 / 字节量与元数据只记录不判定；
3. `test/bench-baseline.json`：**在本机重建**（对照树基线采自 AMD EPYC / Node 24，与当前 Intel i7 / Node 20 不可比，直接复用会把 `undo.restoreMs` 误判为 ×1.45 劣化）；
4. `test/bench-baseline.assert.js` 13 条机制自检进入 CI 第 6 步（可进 `--quick`）；
5. `test/verify-bench-stability.js` 连续稳定性证据（不进 CI）；
6. `test/rebuild-bench-baseline.sh` 同机型重建；
7. CI 第 9 步改为带 `--expose-gc --max-old-space-size=3000` 的基线对比，缺基线时退化为只采集。

## 4. 适配与修正（不是照搬）

- **`test/bench.js` 排序小节保留本方 S6.1 口径**：对照树分支点早于 S6.1，其基线与指标表都是旧比较器的两个键（`sort.localeCompareMs` / `sort.plainKeyMs`）。合并时以对照树 bench.js 为底，重新应用本方四条排序管线行，并把 `verify-bench-stability.js` 的硬编码指标表改到新键（否则四项排序指标会被静默漏出表外）。
- **基线必须本机重建**：首次用对照树基线直接判定即 FAIL（`undo.restoreMs` 936.8 → 1358.7，×1.45），随后按 `rebuild-bench-baseline.sh` 重新锚定，自比 19 项 PASS。
- **文档实测表换成本机数字**：`docs/bench-baseline.md` 第七节原表是 AMD 机型的绝对毫秒值，已按新基线重写，并保留「跨机型必须重建」的口径说明。

## 5. 验证

- `test/bench-baseline.assert.js`：**13/13**（A 基线文件 / B 链路 / C 检出 / D 阈值可调 / E 跨规模保护）；
- `bash test/ci.sh`：**全部通过**；第 9 步输出「基准对比 PASS：无显著劣化，判定 19 项、忽略 20 项」；
- `node test/verify-bench-stability.js --runs 1`：**1/1 全绿**，比值最紧项为 `undoDiff.opMs` ×1.07（绝对增量不足 2 ms 被门槛拦截，与判定口径一致）；
- S6.1 门禁仍生效：`sort.product50kMs` 基线 58.8 ms ≤ 100 ms 目标。

## 6. 价值与边界

这道门禁把「已优化好的路径不能再退回去」变成可量化、可回滚的检查；但它管的是**不再变慢**，不要求未达标项（快照、全量重算等）此刻达标。基线是绝对毫秒值，只在同机型、同 Node 大版本、同采样轮数下可比；跨机型复用前必须重建。