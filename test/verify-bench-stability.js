#!/usr/bin/env node
/* ===========================================================================
 * test/verify-bench-stability.js —— 30 万行规模基准的「连续稳定性」验证
 * ---------------------------------------------------------------------------
 * 干什么
 *   S5 门禁的判定口径是「每项时间指标 3 轮取中位数」，但门禁本身仍可能因环境抖动
 *   误报。这个脚本连续跑 N 次（默认 3 次）`bench.js --baseline`，**串行**执行
 *   （并行会互相争抢 CPU，反而把读数搅乱），逐次报告退出码，并汇总每个判定项在
 *   N 次里的最小值、最大值与相对基线的最大比值，用真机数据回答两个问题：
 *     「同一份代码连续判定，是不是稳定全绿？」「离容差还有多少余量？」
 *
 * 什么时候用它
 *   换机器、换 Node 大版本、重建基线前后，或想验证「中位数口径是否消除了单次采样的
 *   时绿时红」时，用它取稳定性证据。日常改代码跑 CI 第 9 步的单次判定即可。
 *
 * 运行
 *   node test/verify-bench-stability.js                     默认 3 次
 *   node test/verify-bench-stability.js --runs 5            连跑 5 次
 *   node test/verify-bench-stability.js --keep /tmp/rs-vb   保留每次日志便于排查
 *   环境变量：BENCH_VERIFY_RUNS / BENCH_SAMPLES / BENCH_ROWS / BENCH_BASELINE
 *
 * 退出码
 *   0 = N 次全部 PASS；1 = 任一次 FAIL 或执行失败（劣化项一并打印）
 *
 * 耗时
 *   每次 30 万行基准约 102~112 秒（每项 3 轮取中位数），3 次约 5 分钟。因此它不进
 *   `--quick`，也不挂进 `test/ci.sh`——CI 第 9 步跑单次判定即可。
 *   若运行环境的单条命令有时限（如在线沙箱约 120 秒），整串 3 次会被切断：此时用
 *   `--runs 1` 分三次执行，逐次记下退出码，等价于本脚本的 3 次串行判定
 *   （见 docs/bench-baseline.md 第七节 30 万行连续复核）。
 * =========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
};

const RUNS = Math.max(1, parseInt(process.env.BENCH_VERIFY_RUNS || arg('runs', '3'), 10));
const SAMPLES = Math.max(1, parseInt(process.env.BENCH_SAMPLES || arg('samples', '3'), 10));
const BASE_REL = process.env.BENCH_BASELINE || arg('baseline', 'test/bench-baseline.json');
const KEEP = arg('keep', '');
const ROWS = parseInt(process.env.BENCH_ROWS || '300000', 10);

const ROOT = path.resolve(__dirname, '..');
const BENCH = path.join(ROOT, 'test', 'bench.js');
const BASE = path.resolve(ROOT, BASE_REL);
const LOGDIR = KEEP ? path.resolve(KEEP) : path.join(os.tmpdir(), 'rs-bench-verify');

/* 判定项：日志标签 → 基线 JSON 键。与 bench.js 里 flat() 的调用一一对应。
   内存 / 字节类指标（键名以 MB 或 Bytes<数字> 结尾）与元数据不参与判定，故不在此表。
   标签必须与 bench.js 中的写法逐字一致——改 bench.js 的标签时要同步改这里。 */
const METRICS = [
  ['undo.snapshotMs', 'snapshot() 整簿序列化'],
  ['undo.restoreMs', 'restore() 整簿还原（低频路径）'],
  ['undoDiff.baseMs', 'structOfSheets() 建基线（仅首次）'],
  ['undoDiff.opMs', '单格编辑（含记脏）'],
  ['undoDiff.settleMs', '结算（脏集 → 差分）'],
  ['undoDiff.applyMs', 'applyCellOps() 撤销一次'],
  ['calc.recalcMs', 'recalcAll() 全量重算（S3 依赖递归一遍）'],
  ['calc.edit1Ms', '单格编辑（增量重算闭包）'],
  ['calc.closure10kMs', '1 万格闭包重算'],
  ['viewport.layoutMs', 'layout() 建前缀和'],
  ['viewport.visRowsLinearMs', 'visRows() 线性扫描全表'],
  ['viewport.visRowsBinaryMs', 'visRows() 二分查找'],
  ['sort.oldPipelineMs', '排序管线：旧式（asNum + localeCompare）'],
  ['sort.productMs', '排序管线：产品（sortValOf + Collator）'],
  ['sort.product50kMs', '排序管线：产品 @ 5 万键（默认容量全表）'],
  ['sort.productNumericMs', '排序管线：产品 @ 30 万数值键'],
  ['storeTyped.buildMs', '列式存储构建（120 万格）'],
  ['snapshotStream.streamMs', '整簿快照（S4.1 流式，真实路径）'],
  ['snapshotStream.legacyMs', '整簿快照（旧 toPlain 物化）'],
];

const flatAll = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
  typeof v === 'object' && v !== null ? flatAll(v, p + k + '.') : [[p + k, v]]);

function parseMetrics(stdout) {
  /* 只取指标表里的值：与 bench.js 的 flat() 同口径——标签之后的字符串取「首段数字」。
     值段可能带「（原实现 …）」这类说明，取首段数字可避免把说明里的数字读进来。 */
  const got = {};
  const lines = stdout.split('\n');
  for (const [key, label] of METRICS) {
    for (const line of lines) {
      const t = line.replace(/^\s+/, '');
      if (!t.startsWith(label)) continue;
      const rest = t.slice(label.length).trim();
      const num = parseFloat(rest.split(' ')[0].replace(/[^0-9.]/g, ''));
      if (!isNaN(num)) { got[key] = num; break; }
    }
  }
  return got;
}

function parseVerdict(stdout) {
  const idx = stdout.lastIndexOf('与基线对比');
  const tail = idx >= 0 ? stdout.slice(idx) : '';
  const pass = /基准对比：PASS/.test(tail);
  const fail = /基准对比：FAIL/.test(tail);
  const degraded = [];
  for (const line of tail.split('\n')) {
    if (line.includes('⚠') && /^[\s]*⚠\s+[a-z]/.test(line)) degraded.push(line.trim());
  }
  return { pass, fail, degraded };
}

/* ---- 前置检查 ---- */
for (const f of [BENCH, BASE]) {
  if (!fs.existsSync(f)) { console.error('缺少文件：' + f); process.exit(1); }
}
const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const baseFlat = Object.fromEntries(flatAll(base));
const bm = base.meta || {};
/* 展示用的容差与 bench.js 同源：优先环境变量，其次基线 meta，最后默认 1.35。
   正常不设 BENCH_TOLERANCE 时即基线里的 1.35，与判定口径一致。 */
const BASE_TOL = parseFloat(process.env.BENCH_TOLERANCE || bm.tolerance || 1.35);
/* 绝对增量门槛：与 bench.js 同口径——比值超容差「且」绝对增量 ≥ 此值才算劣化，
   用它拦住亚毫秒项的抖动（如 viewport.layoutMs 比值可超容差，但绝对增量远不足 2 ms）。 */
const MIN_DELTA = parseFloat(process.env.BENCH_MIN_DELTA || arg('min-delta', bm.minDelta != null ? String(bm.minDelta) : '2'));

console.log('===== ReScrub-light 30 万行基准连续稳定性验证 =====');
console.log('基线：' + BASE_REL + '（' + (bm.rows ? bm.rows.toLocaleString() + ' 行 × ' + bm.cols + ' 列' : '规模未知') +
  '，采样 ' + (bm.samples || '?') + ' 轮 ' + (bm.aggregate || '') + '，容差 ' + Math.round((BASE_TOL - 1) * 100) + '%）');
console.log('命令：node --expose-gc --max-old-space-size=3000 test/bench.js --baseline ' + BASE_REL + ' --samples ' + SAMPLES);
console.log('计划：连续 ' + RUNS + ' 次判定（串行执行，避免互相争抢 CPU 干扰读数）');
if (bm.samples && bm.samples !== SAMPLES) {
  console.log('  ⚠ 基线与本次采样轮数不同（基线 ' + bm.samples + ' 轮 / 本次 ' + SAMPLES + ' 轮），口径不一致，判定会失真');
}
if (bm.rows && bm.rows !== ROWS) {
  console.log('  ⚠ 基线与本次规模不同（基线 ' + bm.rows + ' / 本次 ' + ROWS + ' 行），请对齐规模');
}
console.log('日志目录：' + LOGDIR + (KEEP ? '（保留）' : '（临时）'));
console.log('');

fs.mkdirSync(LOGDIR, { recursive: true });

/* ---- 串行跑 N 次 ---- */
const runs = [];
for (let i = 1; i <= RUNS; i++) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [
    '--expose-gc', '--max-old-space-size=3000', BENCH,
    '--baseline', BASE, '--samples', String(SAMPLES),
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const stdout = r.stdout || '';
  fs.writeFileSync(path.join(LOGDIR, 'run' + i + '.log'), stdout + (r.stderr ? '\n[stderr]\n' + r.stderr : ''));
  const v = parseVerdict(stdout);
  const metrics = parseMetrics(stdout);
  const ok = r.status === 0 && v.pass && !v.fail;
  runs.push({ i, code: r.status, secs, ok, metrics, degraded: v.degraded, stdout });
  console.log('[' + i + '/' + RUNS + '] ' + (ok ? 'PASS' : 'FAIL') + '  exit=' + r.status + '  耗时 ' + secs + ' s' +
    (ok ? '' : '  执行异常或判定失败'));
  if (!ok && v.degraded.length) for (const d of v.degraded) console.log('      ' + d);
}
console.log('');

/* ---- 汇总波动 ---- */
const judgedKeys = METRICS.map(m => m[0]).filter(k => typeof baseFlat[k] === 'number');
const col = (s, w) => String(s).padEnd(w);
console.log(col('指标（判定 ' + judgedKeys.length + ' 项）', 30) + col('基线值', 11) + col('最小', 11) + col('最大', 11) + '最大比值');
console.log('-'.repeat(74));

let worstRatio = 0, worstKey = '';
let triggerCount = 0, worstTriggerRatio = 0, worstTriggerKey = '';
let missing = 0;
for (const [key] of METRICS) {
  if (typeof baseFlat[key] !== 'number') continue;
  const vals = runs.map(r => r.metrics[key]).filter(v => typeof v === 'number');
  if (!vals.length) { console.log(col('  ' + key, 30) + col(baseFlat[key].toFixed(2), 11) + col('—', 11) + col('—', 11) + '（未采集到）'); missing++; continue; }
  const min = Math.min(...vals), max = Math.max(...vals);
  const ratio = max / baseFlat[key];
  if (ratio > worstRatio) { worstRatio = ratio; worstKey = key; }
  let flag = '';
  if (ratio > BASE_TOL) {
    if ((max - baseFlat[key]) > MIN_DELTA) {
      triggerCount++;
      if (ratio > worstTriggerRatio) { worstTriggerRatio = ratio; worstTriggerKey = key; }
      flag = ' ⚠ 触发判定';
    } else {
      flag = ' （比值超容差但绝对增量 < ' + MIN_DELTA + ' ms，不判劣化）';
    }
  }
  console.log(col('  ' + key, 30) + col(baseFlat[key].toFixed(2), 11) + col(min.toFixed(2), 11) + col(max.toFixed(2), 11) +
    '×' + ratio.toFixed(2) + flag);
}
console.log('-'.repeat(74));

const passCount = runs.filter(r => r.ok).length;
console.log('连续判定：' + passCount + '/' + RUNS + ' 全绿' + (passCount === RUNS ? '' : '（存在 FAIL）'));
if (!missing) {
  console.log('判定触发项：' + triggerCount + ' 项' + (triggerCount
    ? '（最紧 ' + worstTriggerKey + ' ×' + worstTriggerRatio.toFixed(2) + '）'
    : '；比值最紧的 ' + worstKey + ' ×' + worstRatio.toFixed(2) + ' 因绝对增量不足 ' + MIN_DELTA +
      ' ms 被门槛拦截，与 bench.js 判定口径一致'));
}
console.log('结论：' + (passCount === RUNS
  ? '同一份代码连续 ' + RUNS + ' 次判定稳定全绿，未出现单次采样时代的时绿时红'
  : '存在判定失败，见上方劣化项与日志'));
console.log('日志：' + path.join(LOGDIR, 'run<N>.log'));

process.exit(passCount === RUNS ? 0 : 1);
