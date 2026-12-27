#!/bin/bash
# ============================================================================
# test/chrome-verify.sh —— 真实浏览器（headless Chrome）验证
# ----------------------------------------------------------------------------
# 为什么需要它（在已有 browser-verify.sh / Firefox 之外再加一个）：
#   本机 headless **Firefox 的 IndexedDB 后台进程报内部错误**（PBackgroundIDBFactory），
#   file:// / http:// / xfs / tmpfs 全都失败 → 于是两条重要路径一直只有假 IDB 覆盖：
#     · 冷存储换出/换入（js/block-overflow.js）
#     · S6.38 多标签页写入协调（写锁 + 快照基线冲突判定）
#   Chrome 的 IndexedDB 正常，因此用它把这两条路径**在真实存储上**跑一遍。
#
# 与 Firefox 侧的差别：Chrome 没有 Marionette，改用「页面自己 POST 结果回来」——
#   test/browser/serve.js 收 POST 并落盘到 RESULT_DIR，本脚本轮询结果文件。
#
# 用法：bash test/chrome-verify.sh
# 依赖：本机有 google-chrome-stable（已验证 144.0.7559.109）；不需要 puppeteer/CDP 客户端。
# 说明：Chrome 用普通后台 + 显式 PID；**不能**用 coproc —— Chrome 派生的子进程会继承
#       coproc 的管道，脚本结束时 bash 一直等管道关闭而挂死。
#       同理**不要**加 --virtual-time-budget：它把定时器虚拟快进，而 IndexedDB 是真实
#       异步 I/O，两者混用会让 await IDB 永不返回（实测卡死）。
#       也**不要**加 --timeout=N：headless 的 --timeout 会在页面跑完前直接终止浏览器
#       （实测：加了就没有任何结果回传；去掉后正常）。本脚本自己用轮询 + trap 控制生命周期。
# ============================================================================
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORTFILE="$(mktemp -u /tmp/rs-chrome-port.XXXXXX)"
RESULT_DIR="$(mktemp -d /tmp/rs-chrome-result.XXXXXX)"
PROFILE="$(mktemp -d /tmp/rs-chrome-profile.XXXXXX)"
CHROME="${RS_CHROME:-google-chrome-stable}"

cleanup() {
  # Chrome 会派生大量子进程：只杀父进程会留下孤儿占着 profile 锁。
  [ -n "${CHR_PID:-}" ] && kill "$CHR_PID" >/dev/null 2>&1
  pkill -f "user-data-dir=$PROFILE" >/dev/null 2>&1
  [ -n "${SRV_PID:-}" ] && kill "$SRV_PID" >/dev/null 2>&1
  rm -rf "$PROFILE" "$PORTFILE" >/dev/null 2>&1
}
trap cleanup EXIT

if ! command -v "$CHROME" >/dev/null 2>&1; then
  echo "SKIP: 找不到 $CHROME（可用 RS_CHROME=<路径> 指定）"
  exit 0
fi

export RESULT_DIR
# 0 = 让内核挑一个空闲端口，实际端口写进 PORTFILE
node "$ROOT/test/browser/serve.js" "$ROOT" 0 "$PORTFILE" >/dev/null 2>&1 &
SRV_PID=$!

# 等服务器就绪
for i in $(seq 1 50); do
  [ -s "$PORTFILE" ] && break
  sleep 0.1
done
if [ ! -s "$PORTFILE" ]; then echo "FAIL: 静态服务器没起来"; exit 1; fi
PORT="$(cat "$PORTFILE")"
# serve.js 把探针注入**真实的 index.html**（另写极简页会因缺 DOM 让 bootstrap 提前失败）
URL="http://127.0.0.1:$PORT/chrome-run"
echo "=== Chrome 实机验证：$URL ==="
echo "结果目录：$RESULT_DIR"

"$CHROME" \
  --headless=new --disable-gpu --no-first-run --no-default-browser-check \
  --disable-dev-shm-usage --disable-extensions --disable-background-networking \
  --user-data-dir="$PROFILE" --window-size=1400,900 \
  "$URL" >/dev/null 2>&1 &
CHR_PID=$!

# 轮询：三个结果文件都到齐，或超时
DEADLINE=$(( $(date +%s) + 90 ))
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  if [ -f "$RESULT_DIR/chrome-done.txt" ]; then break; fi
  sleep 0.5
done

echo
echo "--- 启动与能力探测（chrome-boot） ---"
cat "$RESULT_DIR/chrome-boot.txt" 2>/dev/null || echo "(缺)"
echo; echo "--- 应用冒烟（chrome-app-smoke） ---"
cat "$RESULT_DIR/chrome-app-smoke.txt" 2>/dev/null || echo "(缺)"
echo; echo "--- IndexedDB / 多标签页协调（chrome-idb-probe） ---"
cat "$RESULT_DIR/chrome-idb-probe.txt" 2>/dev/null || echo "(缺)"
echo; echo "--- 汇总（chrome-done） ---"
cat "$RESULT_DIR/chrome-done.txt" 2>/dev/null || echo "(缺)"
echo

# 退出码：以「结果是否到齐且无致命错误」为准，不看 Chrome 自身的退出码
# （headless Chrome 常以非 0 退出，那是它的正常行为）
node -e '
const fs=require("fs"),path=require("path");
const dir=process.env.RESULT_DIR;
function rd(n){try{return JSON.parse(fs.readFileSync(path.join(dir,n+".txt"),"utf8"));}catch(e){return null;}}
const boot=rd("chrome-boot"), smoke=rd("chrome-app-smoke"), idb=rd("chrome-idb-probe");
let bad=[];
if(!boot) bad.push("chrome-boot 缺失");
if(!smoke) bad.push("chrome-app-smoke 缺失");
if(!idb) bad.push("chrome-idb-probe 缺失");
if(boot && boot.errors && boot.errors.length) bad.push("启动期错误 "+boot.errors.length+" 条: "+boot.errors.slice(0,3).join(" | "));
if(boot && !boot.sheetsReady) bad.push("应用未初始化（sheets 为空）—— 后续探针无意义");
if(boot && !boot.hasGridDom) bad.push("真实 DOM 未加载（找不到 gcanvas）");
if(idb){
  if(idb.error) bad.push("idb 探针异常 @"+idb.failedAt+": "+idb.error);
  if(idb.rawIDB!=="ok") bad.push("原始 IndexedDB 不可用: "+idb.rawIDB);
  if(idb.saveWhere!=="indexeddb") bad.push("保存未落到 IndexedDB: "+idb.saveWhere);
  if(!idb.conflictDetected) bad.push("多标签页冲突未被检测到（真实 IDB）");
  if(!idb.conflictDidNotOverwrite) bad.push("冲突时仍然覆盖了磁盘快照");
  if(!idb.forceDidOverwrite) bad.push("force=true 未能覆盖");
  if(!idb.lockIsExclusive) bad.push("写锁不是排他的: "+idb.lockOrder);
  if(!idb.roundTripValuesOk) bad.push("冷存储换出/换入后值不一致（真实 IDB 往返失败）");
  if(!idb.coldReadRejected) bad.push("换出后同步读**没有**被拒绝（coldBlock 保护失效）");
  if(idb.adapterIsMemory) bad.push("冷存储退化成了 memory 适配器 —— 没真正走 IndexedDB");
}
if(bad.length){console.log("FAIL:\n  - "+bad.join("\n  - "));process.exit(1);}
console.log("PASS: Chrome 实机验证全部通过");
console.log("  · IndexedDB 可用（rawIDB=ok），保存落到 indexeddb");
console.log("  · 冷存储：适配器="+idb.adapterName+"（非 memory="+(!idb.adapterIsMemory)+"）换出后同步读被拒绝="+idb.coldReadRejected+" loadAll 往返值一致="+idb.roundTripValuesOk);
console.log("  · S6.38 冲突判定在真实 IDB 下生效: 检测到冲突="+idb.conflictDetected+" 未覆盖="+idb.conflictDidNotOverwrite+" force 可覆盖="+idb.forceDidOverwrite);
console.log("  · 写锁排他顺序: "+idb.lockOrder);
console.log("  · 应用冒烟无致命错误: "+(smoke.error?("有: "+smoke.error):"是"));
'
RC=$?
echo "RESULT_DIR=$RESULT_DIR"
exit $RC
