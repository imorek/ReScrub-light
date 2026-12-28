#!/usr/bin/env bash
# ===========================================================================
# test/ci.sh —— 最小 CI（挡住 P0 类回归的那道门）
# ---------------------------------------------------------------------------
# 依次执行：
#   1. node --check  全部前端 js
#   2. test/smoke.js          加载冒烟：真机（jsdom）或零依赖 vm 加载，模块齐全、boot 各阶段成功
#   3. test/formula.assert.js 公式引擎断言
#   4. test/security.assert.js 安全断言（转义、口令不进快照/分享码）
#   5. test/guard.assert.js   加载期防护断言（缺文件必须可见报错）
#   6. history/calc/incremental/scale/stylepool/snapshot/recalc.assert.js 撤销、增量、规模、样式池、流式快照与热数据视图断言
#   7. py_compile             可选后端语法检查
#   8. test/server.assert.py  可选后端接口断言（版本 / Origin 拦截 / 413 上限）
#   9. 30 万行规模基准（每项 3 轮取中位数）：与 test/bench-baseline.json 对比，劣化即失败（阈值可调）
#
# 运行：bash test/ci.sh [--quick]
#       --quick 跳过 30 万行规模基准（省一两分钟）
#
# 环境说明
#   - jsdom 未安装时，smoke.js 自动退到零依赖的 vm 加载器，但 fileio / flow-pre-v2 /
#     auto-save 等真机断言会失败——克隆/解压后先执行：cd test && npm i jsdom
#     （已装在其他目录时可用 NODE_PATH=/path/to/node_modules bash test/ci.sh）；
#   - 本机 PYTHONHOME/PYTHONPATH 异常时，python 步骤会自动用 env -u 重试；
#   - 可选后端未启动时，server.assert.py 会自行拉起临时实例，不需要手工准备。
# ===========================================================================
set -u

# 前置依赖提示（互证报告 §5.3：zip/clone 不带 node_modules，裸跑必现 4 项失败）
if ! node -e "require('jsdom')" 2>/dev/null && [ -z "${NODE_PATH:-}" ] && [ ! -d test/node_modules/jsdom ]; then
  echo "提示：未检测到 jsdom——真机断言会失败。先执行：cd test && npm i jsdom"
  echo "      （或 NODE_PATH=/path/to/node_modules bash test/ci.sh）"
fi
set -o pipefail          # 每一步都管道到 tail，没有它测试失败会被 tail 的退出码掩盖
cd "$(dirname "$0")/.." || exit 2
ROOT="$(pwd)"
FAILED=""

step() { printf '\n=== %s ===\n' "$1"; }
mark_fail() { FAILED="$FAILED $1"; }

# 选一个真的能跑的 python：某些环境里 PYTHONHOME/PYTHONPATH 被设错，直接调用会崩
PY=""
pick_python() {
  local c out
  for c in python3 /usr/bin/python3 python; do
    command -v "$c" >/dev/null 2>&1 || continue
    if "$c" -c 'import sys' >/dev/null 2>&1; then PY="$c"; return 0; fi
    out=$(env -u PYTHONHOME -u PYTHONPATH "$c" -c 'import sys' 2>/dev/null)
    if [ $? -eq 0 ]; then PY="env -u PYTHONHOME -u PYTHONPATH $c"; return 0; fi
  done
  PY=""
  return 1
}
pick_python || true

# ---- 1. 语法检查 ----------------------------------------------------------
step "1/6 node --check 前端脚本"
N=0
for f in js/*.js test/*.js; do
  [ -f "$f" ] || continue
  if node --check "$f" >/dev/null 2>&1; then N=$((N + 1)); else
    echo "  x 语法错误：$f"; node --check "$f" 2>&1 | head -5; mark_fail "syntax"
  fi
done
echo "  通过 $N 个文件"

# ---- 2..5 前端断言 --------------------------------------------------------
run_node() { # $1=标题 $2=脚本
  step "$1"
  if node "$2" 2>&1 | tail -25; then :; else mark_fail "$2"; fi
}
run_node "2/10 加载冒烟"        test/smoke.js
run_node "3/10 公式引擎断言"     test/formula.assert.js
run_node "4/10 安全断言"        test/security.assert.js
run_node "5/10 加载期防护断言"   test/guard.assert.js
step "2/6 撤销、增量、样式、快照、导入、Block、容量扩容、表格工具、记录器与基准基线自检断言"
# 互证报告 §5.1：原为一条 && 长链——任一断言偶发失败即整步失败且后续不再执行。
# 改为逐条独立执行、独立记失败：一处失败不拖垮其余断言的回归防护。
S6_FAIL=0
if node test/history.assert.js 2>&1 | tail -8; then :; else mark_fail "test/history.assert.js"; S6_FAIL=1; fi
if node test/legacy-memo.assert.js 2>&1 | tail -5; then :; else mark_fail "test/legacy-memo.assert.js"; S6_FAIL=1; fi
if node test/calc.assert.js 2>&1 | tail -5; then :; else mark_fail "test/calc.assert.js"; S6_FAIL=1; fi
if node test/incremental.assert.js 2>&1 | tail -6; then :; else mark_fail "test/incremental.assert.js"; S6_FAIL=1; fi
if node test/scale.assert.js 2>&1 | tail -12; then :; else mark_fail "test/scale.assert.js"; S6_FAIL=1; fi
if node test/undo-gate.assert.js 2>&1 | tail -6; then :; else mark_fail "test/undo-gate.assert.js"; S6_FAIL=1; fi
if node test/undo-baseline.assert.js 2>&1 | tail -6; then :; else mark_fail "test/undo-baseline.assert.js"; S6_FAIL=1; fi
if node test/write-mutex.assert.js 2>&1 | tail -6; then :; else mark_fail "test/write-mutex.assert.js"; S6_FAIL=1; fi
if node test/agg-async.assert.js 2>&1 | tail -6; then :; else mark_fail "test/agg-async.assert.js"; S6_FAIL=1; fi
if node test/sort.assert.js 2>&1 | tail -5; then :; else mark_fail "test/sort.assert.js"; S6_FAIL=1; fi
if node test/stylepool.assert.js 2>&1 | tail -12; then :; else mark_fail "test/stylepool.assert.js"; S6_FAIL=1; fi
if node test/snapshot.assert.js 2>&1 | tail -12; then :; else mark_fail "test/snapshot.assert.js"; S6_FAIL=1; fi
if node test/recalc.assert.js 2>&1 | tail -6; then :; else mark_fail "test/recalc.assert.js"; S6_FAIL=1; fi
if node test/stream-import.assert.js 2>&1 | tail -4; then :; else mark_fail "test/stream-import.assert.js"; S6_FAIL=1; fi
if node test/import.assert.js 2>&1 | tail -6; then :; else mark_fail "test/import.assert.js"; S6_FAIL=1; fi
if node test/idb.assert.js 2>&1 | tail -10; then :; else mark_fail "test/idb.assert.js"; S6_FAIL=1; fi
if node test/stream-backend.assert.js 2>&1 | tail -5; then :; else mark_fail "test/stream-backend.assert.js"; S6_FAIL=1; fi
if node test/summary-client.assert.js 2>&1 | tail -8; then :; else mark_fail "test/summary-client.assert.js"; S6_FAIL=1; fi
if node test/block-overflow.assert.js 2>&1 | tail -8; then :; else mark_fail "test/block-overflow.assert.js"; S6_FAIL=1; fi
if node test/block-race.assert.js 2>&1 | tail -6; then :; else mark_fail "test/block-race.assert.js"; S6_FAIL=1; fi
if node test/block-manifest.assert.js 2>&1 | tail -6; then :; else mark_fail "test/block-manifest.assert.js"; S6_FAIL=1; fi
if node test/block-view.assert.js 2>&1 | tail -6; then :; else mark_fail "test/block-view.assert.js"; S6_FAIL=1; fi
if node test/block-shared-str.assert.js 2>&1 | tail -6; then :; else mark_fail "test/block-shared-str.assert.js"; S6_FAIL=1; fi
if node test/gridgrow.assert.js 2>&1 | tail -6; then :; else mark_fail "test/gridgrow.assert.js"; S6_FAIL=1; fi
if node test/gridgrow-io.assert.js 2>&1 | tail -8; then :; else mark_fail "test/gridgrow-io.assert.js"; S6_FAIL=1; fi
if node test/fileio.assert.js 2>&1 | tail -8; then :; else mark_fail "test/fileio.assert.js"; S6_FAIL=1; fi
if node test/recorder-truncate.assert.js 2>&1 | tail -8; then :; else mark_fail "test/recorder-truncate.assert.js"; S6_FAIL=1; fi
if node test/flow-pre-v2.assert.js 2>&1 | tail -5; then :; else mark_fail "test/flow-pre-v2.assert.js"; S6_FAIL=1; fi
if node test/tabletools.assert.js 2>&1 | tail -8; then :; else mark_fail "test/tabletools.assert.js"; S6_FAIL=1; fi
if node test/bench-baseline.assert.js 2>&1 | tail -8; then :; else mark_fail "test/bench-baseline.assert.js"; S6_FAIL=1; fi
if node test/restore-bulk.assert.js 2>&1 | tail -5; then :; else mark_fail "test/restore-bulk.assert.js"; S6_FAIL=1; fi
if node test/snapshot-v2.assert.js 2>&1 | tail -5; then :; else mark_fail "test/snapshot-v2.assert.js"; S6_FAIL=1; fi
if node test/mem-watch.assert.js 2>&1 | tail -5; then :; else mark_fail "test/mem-watch.assert.js"; S6_FAIL=1; fi
if node test/block-batch.assert.js 2>&1 | tail -5; then :; else mark_fail "test/block-batch.assert.js"; S6_FAIL=1; fi
if node test/snapshot-async.assert.js 2>&1 | tail -5; then :; else mark_fail "test/snapshot-async.assert.js"; S6_FAIL=1; fi
if node test/recalc-async.assert.js 2>&1 | tail -5; then :; else mark_fail "test/recalc-async.assert.js"; S6_FAIL=1; fi
if node test/snapshot-diff-parity.assert.js 2>&1 | tail -5; then :; else mark_fail "test/snapshot-diff-parity.assert.js"; S6_FAIL=1; fi
if node test/struct-async.assert.js 2>&1 | tail -5; then :; else mark_fail "test/struct-async.assert.js"; S6_FAIL=1; fi
if RS_DIFF_BATCHES=5 node test/struct-differential.assert.js 2>&1 | tail -5; then :; else mark_fail "test/struct-differential.assert.js"; S6_FAIL=1; fi
if node test/cells-enum.assert.js 2>&1 | tail -5; then :; else mark_fail "test/cells-enum.assert.js"; S6_FAIL=1; fi
if node test/lock-range.assert.js 2>&1 | tail -5; then :; else mark_fail "test/lock-range.assert.js"; S6_FAIL=1; fi
if node test/format-bulk.assert.js 2>&1 | tail -5; then :; else mark_fail "test/format-bulk.assert.js"; S6_FAIL=1; fi
if node test/bulk-writes.assert.js 2>&1 | tail -5; then :; else mark_fail "test/bulk-writes.assert.js"; S6_FAIL=1; fi
if node test/paste-bulk.assert.js 2>&1 | tail -5; then :; else mark_fail "test/paste-bulk.assert.js"; S6_FAIL=1; fi
if node test/calc-nolive.assert.js 2>&1 | tail -5; then :; else mark_fail "test/calc-nolive.assert.js"; S6_FAIL=1; fi
if node test/undo-writeback.assert.js 2>&1 | tail -5; then :; else mark_fail "test/undo-writeback.assert.js"; S6_FAIL=1; fi
if node test/busy-gate.assert.js 2>&1 | tail -5; then :; else mark_fail "test/busy-gate.assert.js"; S6_FAIL=1; fi
if node test/multitab-conflict.assert.js 2>&1 | tail -5; then :; else mark_fail "test/multitab-conflict.assert.js"; S6_FAIL=1; fi
if node test/live-bloat-guard.assert.js 2>&1 | tail -5; then :; else mark_fail "test/live-bloat-guard.assert.js"; S6_FAIL=1; fi
if node test/bulk-fill-parity.assert.js 2>&1 | tail -5; then :; else mark_fail "test/bulk-fill-parity.assert.js"; S6_FAIL=1; fi
if node test/block-idb-tx.assert.js 2>&1 | tail -6; then :; else mark_fail "test/block-idb-tx.assert.js"; S6_FAIL=1; fi
if node test/block-row-move.assert.js 2>&1 | tail -5; then :; else mark_fail "test/block-row-move.assert.js"; S6_FAIL=1; fi
if node test/agg-b4.assert.js 2>&1 | tail -5; then :; else mark_fail "test/agg-b4.assert.js"; S6_FAIL=1; fi
if node test/fill-async.assert.js 2>&1 | tail -5; then :; else mark_fail "test/fill-async.assert.js"; S6_FAIL=1; fi
if node test/action-honesty.assert.js 2>&1 | tail -5; then :; else mark_fail "test/action-honesty.assert.js"; S6_FAIL=1; fi
if node test/dialog-foot.assert.js 2>&1 | tail -5; then :; else mark_fail "test/dialog-foot.assert.js"; S6_FAIL=1; fi
if node test/chart-create.assert.js 2>&1 | tail -5; then :; else mark_fail "test/chart-create.assert.js"; S6_FAIL=1; fi
if node test/html-escape.assert.js 2>&1 | tail -5; then :; else mark_fail "test/html-escape.assert.js"; S6_FAIL=1; fi
if node test/capabilities-matrix.assert.js 2>&1 | tail -5; then :; else mark_fail "test/capabilities-matrix.assert.js"; S6_FAIL=1; fi
if node test/load-order.assert.js 2>&1 | tail -5; then :; else mark_fail "test/load-order.assert.js"; S6_FAIL=1; fi
if node test/write-path-whitelist.assert.js 2>&1 | tail -5; then :; else mark_fail "test/write-path-whitelist.assert.js"; S6_FAIL=1; fi
if node test/actions-registry.assert.js 2>&1 | tail -6; then :; else mark_fail "test/actions-registry.assert.js"; S6_FAIL=1; fi
if node test/doc-staleness.assert.js 2>&1 | tail -8; then :; else mark_fail "test/doc-staleness.assert.js"; S6_FAIL=1; fi
if node test/undo-begin-guard.assert.js 2>&1 | tail -5; then :; else mark_fail "test/undo-begin-guard.assert.js"; S6_FAIL=1; fi
if node test/chart-resize-leak.assert.js 2>&1 | tail -5; then :; else mark_fail "test/chart-resize-leak.assert.js"; S6_FAIL=1; fi
if node test/autofilter-sharding.assert.js 2>&1 | tail -5; then :; else mark_fail "test/autofilter-sharding.assert.js"; S6_FAIL=1; fi
if node test/cold-async-proxy.assert.js 2>&1 | tail -5; then :; else mark_fail "test/cold-async-proxy.assert.js"; S6_FAIL=1; fi
if node test/shared-strings-stream.assert.js 2>&1 | tail -5; then :; else mark_fail "test/shared-strings-stream.assert.js"; S6_FAIL=1; fi
if node test/cross-sheet-ref.assert.js 2>&1 | tail -5; then :; else mark_fail "test/cross-sheet-ref.assert.js"; S6_FAIL=1; fi
if node test/single-file-build.assert.js 2>&1 | tail -5; then :; else mark_fail "test/single-file-build.assert.js"; S6_FAIL=1; fi
if node test/singlefile-sync.assert.js 2>&1 | tail -5; then :; else mark_fail "test/singlefile-sync.assert.js"; S6_FAIL=1; fi
if node test/save-chain.assert.js 2>&1 | tail -5; then :; else mark_fail "test/save-chain.assert.js"; S6_FAIL=1; fi
if node test/auto-save-unify.assert.js 2>&1 | tail -5; then :; else mark_fail "test/auto-save-unify.assert.js"; S6_FAIL=1; fi
if node test/save-real.assert.js 2>&1 | tail -5; then :; else mark_fail "test/save-real.assert.js"; S6_FAIL=1; fi
if node test/calc-worker-probe.assert.js 2>&1 | tail -5; then :; else mark_fail "test/calc-worker-probe.assert.js"; S6_FAIL=1; fi
if node test/aggregate-parity.assert.js 2>&1 | tail -5; then :; else mark_fail "test/aggregate-parity.assert.js"; S6_FAIL=1; fi
if node test/mutator-guard.assert.js 2>&1 | tail -5; then :; else mark_fail "test/mutator-guard.assert.js"; S6_FAIL=1; fi
if RS_DIFF_BATCHES=5 node test/recalc-differential.assert.js 2>&1 | tail -5; then :; else mark_fail "test/recalc-differential.assert.js"; S6_FAIL=1; fi
if RS_DIFF_BATCHES=5 node test/async-snapshot-differential.assert.js 2>&1 | tail -5; then :; else mark_fail "test/async-snapshot-differential.assert.js"; S6_FAIL=1; fi
if node test/sort-async.assert.js 2>&1 | tail -5; then :; else mark_fail "test/sort-async.assert.js"; S6_FAIL=1; fi
if node test/async-ui-wiring.assert.js 2>&1 | tail -5; then :; else mark_fail "test/async-ui-wiring.assert.js"; S6_FAIL=1; fi
if node test/calc-worker.assert.js 2>&1 | tail -5; then :; else mark_fail "test/calc-worker.assert.js"; S6_FAIL=1; fi
if node test/calc-shard.assert.js 2>&1 | tail -5; then :; else mark_fail "test/calc-shard.assert.js"; S6_FAIL=1; fi
if node test/worker-probe.assert.js 2>&1 | tail -5; then :; else mark_fail "test/worker-probe.assert.js"; S6_FAIL=1; fi
if node test/worker-transfer-probe.assert.js 2>&1 | tail -5; then :; else mark_fail "test/worker-transfer-probe.assert.js"; S6_FAIL=1; fi
if node test/nodecanvas-tools.assert.js 2>&1 | tail -5; then :; else mark_fail "test/nodecanvas-tools.assert.js"; S6_FAIL=1; fi
if node test/json-open.assert.js 2>&1 | tail -5; then :; else mark_fail "test/json-open.assert.js"; S6_FAIL=1; fi
if node test/filter-reapply.assert.js 2>&1 | tail -5; then :; else mark_fail "test/filter-reapply.assert.js"; S6_FAIL=1; fi
if node test/lock-persist.assert.js 2>&1 | tail -5; then :; else mark_fail "test/lock-persist.assert.js"; S6_FAIL=1; fi
if node test/sheet-protect.assert.js 2>&1 | tail -5; then :; else mark_fail "test/sheet-protect.assert.js"; S6_FAIL=1; fi
if node test/filter-match.assert.js 2>&1 | tail -5; then :; else mark_fail "test/filter-match.assert.js"; S6_FAIL=1; fi
if node test/replace-local-recalc.assert.js 2>&1 | tail -5; then :; else mark_fail "test/replace-local-recalc.assert.js"; S6_FAIL=1; fi
if node test/heap-evict-trigger.assert.js 2>&1 | tail -5; then :; else mark_fail "test/heap-evict-trigger.assert.js"; S6_FAIL=1; fi
if node test/flow-replay-async.assert.js 2>&1 | tail -5; then :; else mark_fail "test/flow-replay-async.assert.js"; S6_FAIL=1; fi
if node test/range-dep.assert.js 2>&1 | tail -5; then :; else mark_fail "test/range-dep.assert.js"; S6_FAIL=1; fi
if node test/sheet-delete.assert.js 2>&1 | tail -5; then :; else mark_fail "test/sheet-delete.assert.js"; S6_FAIL=1; fi
if node test/menu-anchor.assert.js 2>&1 | tail -5; then :; else mark_fail "test/menu-anchor.assert.js"; S6_FAIL=1; fi
if node test/dialog-anchor.assert.js 2>&1 | tail -5; then :; else mark_fail "test/dialog-anchor.assert.js"; S6_FAIL=1; fi
if node test/node-system-eval.assert.js 2>&1 | tail -5; then :; else mark_fail "test/node-system-eval.assert.js"; S6_FAIL=1; fi
if node test/grid-auto-grow.assert.js 2>&1 | tail -5; then :; else mark_fail "test/grid-auto-grow.assert.js"; S6_FAIL=1; fi
if node test/feature-gaps.assert.js 2>&1 | tail -5; then :; else mark_fail "test/feature-gaps.assert.js"; S6_FAIL=1; fi
if node test/node-enhance.assert.js 2>&1 | tail -5; then :; else mark_fail "test/node-enhance.assert.js"; S6_FAIL=1; fi
if node test/system-optimize.assert.js 2>&1 | tail -5; then :; else mark_fail "test/system-optimize.assert.js"; S6_FAIL=1; fi
if [ "$S6_FAIL" = 1 ]; then mark_fail "history-calc-incremental-scale-stylepool-snapshot-recalc"; fi

# ---- 7. 后端语法 ----------------------------------------------------------
step "3/6 python -m py_compile server/server.py"
if [ -n "$PY" ]; then
  if $PY -m py_compile server/server.py; then echo "  server/server.py 编译通过"; else mark_fail "py_compile"; fi
else echo "  - 未找到可用的 python3，跳过"; fi

# ---- 7. 后端接口 ----------------------------------------------------------
step "4/6 后端接口断言"
if [ -f test/server.assert.py ] && [ -n "$PY" ]; then
  if $PY test/server.assert.py 2>&1 | tail -18; then :; else mark_fail "server.assert"; fi
else echo "  - 环境不足，跳过"; fi

# ---- 8. 规模基准 ----------------------------------------------------------
if [ "${1:-}" = "--quick" ]; then
  step "9/10 规模基准（--quick，跳过）"
else
  step "9/10 30 万行规模基准（每项 3 轮取中位数，与基线对比，劣化即失败）"
  # 基准前等负载沉降（2026-12-22 实测教训）：本机跑 local-executor 子代理时，
  # LM Studio 的 llama-server 会做本地推理并吃满 CPU，此时 sort.product500kMs 判为劣化；
  # 停掉子代理、机器安静后**同一份代码**立刻 PASS。也就是说这类失败是负载伪影，不是回归。
  # 因此在跑基准前先等 1 分钟负载降到「核数 × 0.75」以下；等不到就如实警告（不静默跳过判定）。
  NCPU=$(nproc 2>/dev/null || echo 4)
  LOAD_MAX=$(awk -v n="$NCPU" 'BEGIN{printf "%.2f", n*0.75}')
  for _try in 1 2 3 4 5 6; do
    LOAD1=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)
    if awk -v a="$LOAD1" -v b="$LOAD_MAX" 'BEGIN{exit !(a+0 <= b+0)}'; then break; fi
    echo "  - 负载偏高（1min=$LOAD1 > 阈值 $LOAD_MAX，核数 $NCPU），等 10s 再测基准…（第 $_try/6 次）"
    sleep 10
  done
  LOAD1=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)
  if awk -v a="$LOAD1" -v b="$LOAD_MAX" 'BEGIN{exit !(a+0 > b+0)}'; then
    echo "  ⚠ 负载仍未沉降（1min=$LOAD1 > $LOAD_MAX）：基准结果可能失真。若判为劣化，请先停掉本地子代理/其他重负载后复跑再下结论。"
  else
    echo "  - 负载已沉降（1min=$LOAD1 ≤ $LOAD_MAX），开始基准"
  fi
  BENCH_BASE="test/bench-baseline.json"
  # 30 万行基准需要大堆：默认堆会 OOM，因此固定 --expose-gc 与 3 GB 上限；
  # 基线存在且未显式跳过时走对比路径，缺基线则退化为「只采集、不判定」。
  if [ -f "$BENCH_BASE" ] && [ -z "${BENCH_SKIP_BASELINE:-}" ]; then
    if node --expose-gc --max-old-space-size=3000 test/bench.js --baseline "$BENCH_BASE" >/tmp/rs-bench.log 2>&1; then
    if node --expose-gc --max-old-space-size=3000 test/flow-pre.bench.js >/tmp/rs-flow-pre-bench.log 2>&1; then
      grep -E 'flowPre\.(v1Ms|v2Ms|speedup|sizeRatio|verdict)' /tmp/rs-flow-pre-bench.log | sed 's/^/    /' || true
    else echo "  x 流程快照对照基准执行失败"; tail -5 /tmp/rs-flow-pre-bench.log | sed 's/^/    /'; mark_fail "flow-pre-bench"; fi
      echo "  基准对比 PASS：无显著劣化"
      grep -E '基线：|判定|⚠' /tmp/rs-bench.log | sed 's/^/    /' || true
    else
      # 机器整体负载漂移会让无关指标一起变慢（已知现象，见 docs/bench-baseline.md）。
      # 静置后重跑一次：两次都失败才判定为真实劣化。
      echo "  ... 首次判定未通过，静置 5s 后复测（区分环境抖动与真实劣化）"
      sleep 5
      if node --expose-gc --max-old-space-size=3000 test/bench.js --baseline "$BENCH_BASE" >/tmp/rs-bench.log 2>&1; then
        echo "  基准对比 PASS（复测通过，判定为环境抖动）"
        grep -E '基线：|判定|⚠' /tmp/rs-bench.log | sed 's/^/    /' || true
      else
        echo "  x 基准劣化或执行失败（阈值可用 BENCH_TOLERANCE / BENCH_MIN_DELTA 调整）"
        tail -14 /tmp/rs-bench.log | sed 's/^/    /'; mark_fail "bench-baseline"
      fi
    fi
  else
    if node --expose-gc --max-old-space-size=3000 test/bench.js >/tmp/rs-bench.log 2>&1; then
      echo "  基准已采集（未指定基线，不做劣化判定）"
      grep -E '⚠' /tmp/rs-bench.log | sed 's/^/    /' || true
    else
      echo "  x 基准执行失败"; tail -5 /tmp/rs-bench.log | sed 's/^/    /'; mark_fail "bench"
    fi
  fi
  if node --expose-gc test/import.bench.js >/tmp/rs-import-bench.log 2>&1; then
    echo "  流式导入基准已采集"
    grep -E '首块处理完|合计|峰值 rss' /tmp/rs-import-bench.log | sed 's/^/    /' || true
  else
    echo "  x 流式导入基准执行失败"; tail -5 /tmp/rs-import-bench.log | sed 's/^/    /'; mark_fail "import-bench"
  fi
  if node --expose-gc test/undo-gate.bench.js old >/tmp/rs-undo-gate-old.log 2>&1 && node --expose-gc test/undo-gate.bench.js new >/tmp/rs-undo-gate-new.log 2>&1; then
    echo "  撤销超限短路基准已采集"
    grep -E 'resultOps|baseSize|elapsedMs|heapDeltaMB' /tmp/rs-undo-gate-old.log /tmp/rs-undo-gate-new.log | sed 's/^/    /' || true
  else
    echo "  x 撤销超限基准执行失败";
    # 互证发现：tail -5 同时接两个文件在部分环境下报「option used in invalid context」，
    # 会把真正的失败原因盖掉。改为分别 tail 再合并。
    tail -n 5 /tmp/rs-undo-gate-old.log | sed 's/^/    /'
    tail -n 5 /tmp/rs-undo-gate-new.log | sed 's/^/    /'
    mark_fail "undo-gate-bench"
  fi
  if [ -n "$PY" ] && $PY test/fixtures/make-io-bench.py >/dev/null 2>&1 && node --expose-gc test/fileio.bench.js new >/tmp/rs-fileio-bench.log 2>&1; then
    echo "  文件 I/O 解析基准已采集"
    grep -E 'timesMs|last' /tmp/rs-fileio-bench.log | sed 's/^/    /' || true
  else
    echo "  x 文件 I/O 基准执行失败"; tail -5 /tmp/rs-fileio-bench.log 2>/dev/null | sed 's/^/    /'; mark_fail "fileio-bench"
  fi
  if node test/manifest.bench.js >/tmp/rs-manifest-bench.log 2>&1; then
    echo "  manifest 恢复基准已采集"
    grep -E 'manifestMs|unlistedMs|sample' /tmp/rs-manifest-bench.log | sed 's/^/    /' || true
  else
    echo "  x manifest 恢复基准执行失败"; tail -5 /tmp/rs-manifest-bench.log | sed 's/^/    /'; mark_fail "manifest-bench"
  fi
  if node --expose-gc test/block-overflow.bench.js >/tmp/rs-block-bench.log 2>&1; then
    echo "  Block 溢出基准已采集"
    grep -E 'heapReleasedMB|arrayBufferReleasedMB|coldReadProtected|restored' /tmp/rs-block-bench.log | sed 's/^/    /' || true
  else
    echo "  x Block 溢出基准执行失败"; tail -5 /tmp/rs-block-bench.log | sed 's/^/    /'; mark_fail "block-overflow-bench"
  fi
fi

step "5/6 真实浏览器验证（Chrome 可用时）"
# A1/A2 的真机口径：本机 headless Firefox 的 IndexedDB 内部错误（长期阻塞根因），
# 2026-12-21 起改用系统 Chrome（Playwright executablePath 直连，不下载自带浏览器）。
# 无 Chrome 的环境跳过——环境依赖项不判失败（与 jsdom 缺失同口径）。
CHROME_BIN=""
for cand in "${RS_CHROME_BIN:-}" /opt/google/chrome/chrome /usr/bin/google-chrome /usr/bin/chromium; do
  if [ -x "$cand" ]; then CHROME_BIN="$cand"; break; fi
done
if [ -n "$CHROME_BIN" ] && [ -d node_modules/playwright ]; then
  if RS_CHROME_BIN="$CHROME_BIN" node test/browser-verify-chrome.mjs 2>&1 | tail -20; then :; else mark_fail "browser-chrome"; fi
  if RS_CHROME_BIN="$CHROME_BIN" node test/browser-ui-verify.mjs 2>&1 | tail -20; then :; else mark_fail "browser-ui-verify"; fi
  if RS_CHROME_BIN="$CHROME_BIN" node test/a11y-focus-probe.mjs 2>&1 | tail -6; then :; else mark_fail "a11y-focus"; fi
else
  echo "  - 本机无 Chrome 或未装 playwright，跳过（环境依赖项）"
fi


step "6/6 文档索引与命名规范（docs/README.md 由脚本生成，漂移即失败）"
if node tools/gen-docs-index.js --check 2>&1 | tail -3; then :; else mark_fail "docs-index"; fi
# 命名规范：docs/ js/ test/ 下不得有中文或空格文件名（项目规范：小写、连字符、无空格）
if node -e 'const fs=require("fs"),p=require("path");let bad=[];for(const d of ["docs","js","test"]){for(const f of fs.readdirSync(d)){const fp=p.join(d,f);if(!fs.statSync(fp).isFile())continue;if(/[^\x20-\x7e]/.test(f)||/ /.test(f))bad.push(fp);}}if(bad.length){console.log("  ✗ 违反命名规范（中文/空格文件名）：");bad.forEach(b=>console.log("      "+b));process.exit(1);}console.log("  ✓ docs/ js/ test/ 无中文或空格文件名（"+"规范：小写、连字符）");'; then :; else mark_fail "naming"; fi

# ---- 汇总 -----------------------------------------------------------------
printf '\n========== CI 汇总 ==========\n'
if [ -z "$FAILED" ]; then
  echo "全部通过"
  exit 0
fi
echo "失败项：$FAILED"
exit 1