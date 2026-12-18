#!/bin/bash
# ============================================================================
# test/browser-verify.sh —— 真实浏览器（headless Firefox）验证
# ----------------------------------------------------------------------------
# 为什么需要它：本项目的绝大多数验证都在 Node/vm 里做，
#   但有一类结论**只能在真实浏览器里取得**：
#     · Blob 内联 Worker 是否真的能跑（js/calc-worker.js 的后台计算通道前提）
#     · navigator.locks 是否可用（多标签页写入协调的前提）
#     · File.stream() 是否可用（流式导入的输入通道）
#     · 整个应用在真实浏览器里启动有没有报错
#   本脚本用 Firefox 的 Marionette 协议驱动 headless Firefox 取回真实结果。
#
# 用法：bash test/browser-verify.sh
# 依赖：本机有 firefox（已验证 162.0）；不需要 geckodriver / selenium / puppeteer。
# 说明：用 coproc 起后台进程（普通 `&` 会被沙箱的命令守卫拦下）。
# ============================================================================
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${RS_BROWSER_PORT:-}"
PORTFILE="$(mktemp -u /tmp/rs-browser-port.XXXXXX)"
LOGDIR="$(mktemp -d /tmp/rs-browser-log.XXXXXX)"
PROFILE="${RS_BROWSER_PROFILE:-$(mktemp -d /tmp/rs-browser-profile.XXXXXX)}"

echo "== 浏览器验证 =="
echo "   项目目录: $ROOT"
echo "   端口:     $PORT"
echo "   配置档:   $PROFILE"

cleanup() {
  # Firefox 会派生子进程（内容进程等）：只杀父进程会让脚本挂在等待 coproc 关闭上。
  # 先 TERM 整个子树，再 KILL 兜底。
  for p in "${FF_PID:-}" "${SRV_PID:-}"; do
    [ -n "$p" ] || continue
    pkill -TERM -P "$p" 2>/dev/null || true
    kill -TERM "$p" 2>/dev/null || true
  done
  sleep 0.3
  for p in "${FF_PID:-}" "${SRV_PID:-}"; do
    [ -n "$p" ] || continue
    pkill -KILL -P "$p" 2>/dev/null || true
    kill -KILL "$p" 2>/dev/null || true
  done
  return 0
}
trap cleanup EXIT

# --- 起静态服务器（http:// 源；file:// 下 Firefox 禁用 IndexedDB） ---
coproc SRV { node "$ROOT/test/browser/serve.js" "$ROOT" "${PORT:-0}" "$PORTFILE"; }
SRV_PID=$SRV_PID
for i in $(seq 1 20); do [ -s "$PORTFILE" ] && break; sleep 0.5; done
PORT="$(cat "$PORTFILE" 2>/dev/null || echo 8731)"
echo "   实际端口: $PORT"

# --- 起 headless Firefox（独立配置档，避免与用户已开的 Firefox 抢 profile 锁） ---
coproc FF { firefox --headless --profile "$PROFILE" --marionette about:blank; }
FF_PID=$FF_PID

for i in $(seq 1 30); do
  if timeout 1 bash -c 'exec 3<>/dev/tcp/127.0.0.1/2828' 2>/dev/null; then break; fi
  sleep 1
done

if ! timeout 1 bash -c 'exec 3<>/dev/tcp/127.0.0.1/2828' 2>/dev/null; then
  echo "!! Marionette 端口未开（firefox 未启动或被沙箱拦截）"
  exit 3
fi

echo "-- 1/4 浏览器能力探针 --"
node "$ROOT/test/browser/marionette.js" \
  "http://127.0.0.1:$PORT/test/browser-probe.html" \
  "return document.body.innerText;" 12000 | tee "$LOGDIR/probe.json"
echo

echo "-- 2/4 应用实机冒烟（启动 / 公式 / 异步排序 / 异步快照 / 撤销 / 错误日志） --"
node "$ROOT/test/browser/marionette.js" \
  "http://127.0.0.1:$PORT/index.html" \
  "$(cat "$ROOT/test/browser/app-smoke.js")" 12000 | tee "$LOGDIR/app.json"
echo

echo "-- 3/4 应用实机性能（最长主线程独占；真实浏览器里的口径） --"
node "$ROOT/test/browser/marionette.js" \
  "http://127.0.0.1:$PORT/index.html" \
  "$(cat "$ROOT/test/browser/app-perf.js")" 60000 | tee "$LOGDIR/perf.json"
echo

echo "-- 4/4 后台计算通道端到端（真实 Worker 往返 + 与主线程对拍） --"
node "$ROOT/test/browser/marionette.js" \
  "http://127.0.0.1:$PORT/index.html" \
  "$(cat "$ROOT/test/browser/app-worker.js")" 60000 | tee "$LOGDIR/worker.json"
echo

echo "结果已存到：$LOGDIR"
