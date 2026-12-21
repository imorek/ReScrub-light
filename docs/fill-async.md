# C3 · 填充异步化（S6.55，2026-12-21）

## 问题

`fillExec` 的填充循环是同步 `plan.forEach`——大选区填充（如选区 1 行 × 30 万行
向下复制）独占主线程数秒，界面完全冻结。此前排在 C 系列低优先级，阻塞点是
「异步化会引入取数窗口，需先定义快照期间发生编辑怎么办」。

## 口径（沿用 B2，无新增一致性问题）

大填充走 `rsRunWrite('fill', …)`——**调用即置闸 + FIFO promise 链串行**：
- 排队等待期间闸门为真，其他写命令被拒（`rsIsBusy`）——不存在「填充取数期间
  编辑交错」的窗口，与 sort/structure/recalc 的异步口径完全一致；
- 写入顺序与同步版逐格一致（任务序 × 目标序），结果零漂移；
- `pushUndo` 在 rsRunWrite 的 fn 内、写入前执行——撤销基线拍在填充前；
- recalc/render/toast 在 promise 完成后执行（填充柄的模式切换弹窗同样延后）。

## 阈值与结构

- `FILL_ASYNC_MIN = 8192`：目标格超此数走异步；小填充保持同步（常见场景零风险）；
- `FILL_SLICE_MS = 8`：分片让出预算，与 B3 区间求值同口径；
- 同步/异步共用 `fillTaskGen`（取值生成）与 `fillWriteDst`（单格写入），
  写入语义只有一份实现。

## 顺带修复的潜伏 bug

S6.23 putBulkOverride 重构时，「目标格为完全空 → 从 cells 视图移除」一行遗留了
旧实现的变量名 `t`（未定义）——**每次真实填充**走到该行都抛
`ReferenceError: t is not defined`（填充菜单路径全断，仅未被单测覆盖而长期
存活）。修复为按写入结果判定：`v === '' && !sNew && 无批注`。

## 验证

`test/fill-async.assert.js`（15 条）：基础填充回归（t bug）、小填充同步路径、
大填充三种模式（auto/copy/formula）与同步参考逐格一致、忙碌闸置/放、
异步后撤销可回退、让出确实发生（自定义 yieldTo 计数）、两个大填充串行排队。

## CI 补漏

S6.55 核查发现 `agg-b4` / `block-idb-tx` / `block-row-move` 三个断言文件
从未接入 `test/ci.sh` 第 6 步（此前「CI 全绿」不含它们）——一并补上，
现 71 个断言文件全部接入。
