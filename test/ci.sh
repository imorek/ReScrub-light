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
#   - jsdom 未安装时，smoke.js 自动退到零依赖的 vm 加载器，门禁不会失效；
#   - 本机 PYTHONHOME/PYTHONPATH 异常时，python 步骤会自动用 env -u 重试；
#   - 可选后端未启动时，server.assert.py 会自行拉起临时实例，不需要手工准备。
# ===========================================================================
set -u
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
step "1/10 node --check 前端脚本"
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
step "6/10 撤销、增量、样式、快照、导入、Block、容量扩容、表格工具、记录器与基准基线自检断言"
if node test/history.assert.js 2>&1 | tail -8 && node test/legacy-memo.assert.js 2>&1 | tail -5 && node test/calc.assert.js 2>&1 | tail -5 && node test/incremental.assert.js 2>&1 | tail -6 && node test/scale.assert.js 2>&1 | tail -12 && node test/undo-gate.assert.js 2>&1 | tail -6 && node test/undo-baseline.assert.js 2>&1 | tail -6 && node test/write-mutex.assert.js 2>&1 | tail -6 && node test/agg-async.assert.js 2>&1 | tail -6 && node test/sort.assert.js 2>&1 | tail -5 && node test/stylepool.assert.js 2>&1 | tail -12 && node test/snapshot.assert.js 2>&1 | tail -12 && node test/recalc.assert.js 2>&1 | tail -6 && node test/stream-import.assert.js 2>&1 | tail -4 && node test/import.assert.js 2>&1 | tail -6 && node test/idb.assert.js 2>&1 | tail -10 && node test/stream-backend.assert.js 2>&1 | tail -5 && node test/summary-client.assert.js 2>&1 | tail -8 && node test/block-overflow.assert.js 2>&1 | tail -8 && node test/block-race.assert.js 2>&1 | tail -6 && node test/block-manifest.assert.js 2>&1 | tail -6 && node test/block-view.assert.js 2>&1 | tail -6 && node test/block-shared-str.assert.js 2>&1 | tail -6 && node test/gridgrow.assert.js 2>&1 | tail -6 && node test/gridgrow-io.assert.js 2>&1 | tail -8 && node test/fileio.assert.js 2>&1 | tail -8 && node test/recorder-truncate.assert.js 2>&1 | tail -8 && node test/flow-pre-v2.assert.js 2>&1 | tail -5 && node test/tabletools.assert.js 2>&1 | tail -8 && node test/bench-baseline.assert.js 2>&1 | tail -8 && node test/restore-bulk.assert.js 2>&1 | tail -5 && node test/snapshot-v2.assert.js 2>&1 | tail -5 && node test/mem-watch.assert.js 2>&1 | tail -5 && node test/block-batch.assert.js 2>&1 | tail -5 && node test/snapshot-async.assert.js 2>&1 | tail -5 && node test/recalc-async.assert.js 2>&1 | tail -5 && node test/snapshot-diff-parity.assert.js 2>&1 | tail -5 && node test/struct-async.assert.js 2>&1 | tail -5 && RS_DIFF_BATCHES=5 node test/struct-differential.assert.js 2>&1 | tail -5 && node test/cells-enum.assert.js 2>&1 | tail -5 && node test/lock-range.assert.js 2>&1 | tail -5 && node test/format-bulk.assert.js 2>&1 | tail -5 && node test/bulk-writes.assert.js 2>&1 | tail -5 && node test/paste-bulk.assert.js 2>&1 | tail -5 && node test/calc-nolive.assert.js 2>&1 | tail -5 && node test/undo-writeback.assert.js 2>&1 | tail -5 && node test/busy-gate.assert.js 2>&1 | tail -5 && node test/multitab-conflict.assert.js 2>&1 | tail -5 && node test/live-bloat-guard.assert.js 2>&1 | tail -5 && node test/bulk-fill-parity.assert.js 2>&1 | tail -5 && node test/block-idb-tx.assert.js 2>&1 | tail -6 && node test/block-row-move.assert.js 2>&1 | tail -5 && node test/agg-b4.assert.js 2>&1 | tail -5 && node test/fill-async.assert.js 2>&1 | tail -5 && node test/action-honesty.assert.js 2>&1 | tail -5 && node test/dialog-foot.assert.js 2>&1 | tail -5 && node test/chart-create.assert.js 2>&1 | tail -5 && node test/html-escape.assert.js 2>&1 | tail -5 && node test/capabilities-matrix.assert.js 2>&1 | tail -5 && node test/load-order.assert.js 2>&1 | tail -5 && node test/write-path-whitelist.assert.js 2>&1 | tail -5 && node test/single-file-build.assert.js 2>&1 | tail -5 && node test/singlefile-sync.assert.js 2>&1 | tail -5 && node test/save-chain.assert.js 2>&1 | tail -5 && node test/auto-save-unify.assert.js 2>&1 | tail -5 && node test/save-real.assert.js 2>&1 | tail -5 && node test/calc-worker-probe.assert.js 2>&1 | tail -5 && node test/aggregate-parity.assert.js 2>&1 | tail -5 && node test/mutator-guard.assert.js 2>&1 | tail -5 && RS_DIFF_BATCHES=5 node test/recalc-differential.assert.js 2>&1 | tail -5 && RS_DIFF_BATCHES=5 node test/async-snapshot-differential.assert.js 2>&1 | tail -5 && node test/sort-async.assert.js 2>&1 | tail -5 && node test/async-ui-wiring.assert.js 2>&1 | tail -5 && node test/calc-worker.assert.js 2>&1 | tail -5 && node test/calc-shard.assert.js 2>&1 | tail -5 && node test/worker-probe.assert.js 2>&1 | tail -5 && node test/worker-transfer-probe.assert.js 2>&1 | tail -5 && node test/nodecanvas-tools.assert.js 2>&1 | tail -5 && node test/json-open.assert.js 2>&1 | tail -5 && node test/filter-reapply.assert.js 2>&1 | tail -5 && node test/lock-persist.assert.js 2>&1 | tail -5 && node test/sheet-protect.assert.js 2>&1 | tail -5 && node test/filter-match.assert.js 2>&1 | tail -5 && node test/replace-local-recalc.assert.js 2>&1 | tail -5 && node test/heap-evict-trigger.assert.js 2>&1 | tail -5 && node test/flow-replay-async.assert.js 2>&1 | tail -5 && node test/range-dep.assert.js 2>&1 | tail -5; then :; else mark_fail "history-calc-incremental-scale-stylepool-snapshot-recalc"; fi

# ---- 7. 后端语法 ----------------------------------------------------------
step "7/10 python -m py_compile server/server.py"
if [ -n "$PY" ]; then
  if $PY -m py_compile server/server.py; then echo "  server/server.py 编译通过"; else mark_fail "py_compile"; fi
else echo "  - 未找到可用的 python3，跳过"; fi

# ---- 7. 后端接口 ----------------------------------------------------------
step "8/10 后端接口断言"
if [ -f test/server.assert.py ] && [ -n "$PY" ]; then
  if $PY test/server.assert.py 2>&1 | tail -18; then :; else mark_fail "server.assert"; fi
else echo "  - 环境不足，跳过"; fi

# ---- 8. 规模基准 ----------------------------------------------------------
if [ "${1:-}" = "--quick" ]; then
  step "9/10 规模基准（--quick，跳过）"
else
  step "9/10 30 万行规模基准（每项 3 轮取中位数，与基线对比，劣化即失败）"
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

step "10/10 真实浏览器验证（Chrome 可用时）"
# A1/A2 的真机口径：本机 headless Firefox 的 IndexedDB 内部错误（长期阻塞根因），
# 2026-12-21 起改用系统 Chrome（Playwright executablePath 直连，不下载自带浏览器）。
# 无 Chrome 的环境跳过——环境依赖项不判失败（与 jsdom 缺失同口径）。
CHROME_BIN=""
for cand in "${RS_CHROME_BIN:-}" /opt/google/chrome/chrome /usr/bin/google-chrome /usr/bin/chromium; do
  if [ -x "$cand" ]; then CHROME_BIN="$cand"; break; fi
done
if [ -n "$CHROME_BIN" ] && [ -d node_modules/playwright ]; then
  if RS_CHROME_BIN="$CHROME_BIN" node test/browser-verify-chrome.mjs 2>&1 | tail -20; then :; else mark_fail "browser-chrome"; fi
else
  echo "  - 本机无 Chrome 或未装 playwright，跳过（环境依赖项）"
fi

# ---- 汇总 -----------------------------------------------------------------
printf '\n========== CI 汇总 ==========\n'
if [ -z "$FAILED" ]; then
  echo "全部通过"
  exit 0
fi
echo "失败项：$FAILED"
exit 1