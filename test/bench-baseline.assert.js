#!/usr/bin/env node
/* ===========================================================================
 * test/bench-baseline.assert.js —— S5 回归门禁自检（不跑 30 万行，可进 --quick）
 * ---------------------------------------------------------------------------
 * 干什么
 *   验证「基准基线 + 劣化检出」这套门禁机制真的有效，而不是只把基线文件摆着：
 *     A 基线文件本身：存在、JSON 合法、meta 记录规模 / Node / 机型 / 采样口径、覆盖全部指标组；
 *     B 链路：--save 建基线后，同规模 --baseline 自比在宽容差下 PASS（不误报）；
 *     C 检出：把「旧基线」伪造成远优于当前（值缩小 10 倍）→ 默认容差下必须 FAIL 且标 ⚠；
 *     D 可调可回滚：放宽阈值后同一份伪造基线放行；收紧阈值后 5% 的确定差异也被拦住；
 *     E 跨规模保护：基线与运行规模不同时给出提示，避免拿 30 万基线判 2000 行。
 *
 * 为什么用小规模
 *   30 万行一次要 45 秒，全量门禁已经贵；机制自检用 BENCH_ROWS=2000 的几次运行就能
 *   覆盖全部逻辑，几秒完成。真实 30 万行对比是 CI 第 9 步的职责，二者分工不重叠。
 *
 * 运行：node test/bench-baseline.assert.js
 * 依赖：仅 Node 标准库（spawn 本目录 bench.js）
 * =========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, 'test', 'bench-baseline.json');
const TMP = path.join(os.tmpdir(), 'rs-bench-assert');
let pass = 0, fail = 0;
const bad = [];
const ok = (name, cond) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; bad.push(name); console.log('  ✗ ' + name); } };

/* 小规模跑一次基准：把环境固定成 2000 行，几秒内完成 */
function runBench(args, env) {
  if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });
  return spawnSync('node', ['--expose-gc', 'test/bench.js'].concat(args), {
    /* 中位数采样让每次基准运行耗时约为单次采样的 SAMPLES 倍，这里留足 120s */
    cwd: ROOT, encoding: 'utf8', timeout: 120 * 1000,
    env: Object.assign({}, process.env, { BENCH_ROWS: '2000', BENCH_FORMULAS: '2000' }, env || {})
  });
}
const flatAll = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
  typeof v === 'object' && v !== null ? flatAll(v, p + k + '.') : [[p + k, v]]);
/* 与 bench.js 的判定口径一致：内存与字节量只记录、不判劣化 */
const isMemKey = k => /MB$|Bytes\d*$/.test(k);

console.log('\n=== S5 基准基线机制自检（小规模，不跑 30 万行）===');

/* ---------------- A. 基线文件本身 ---------------- */
let base = null;
try { base = JSON.parse(fs.readFileSync(BASE, 'utf8')); } catch (e) { /* 缺失或损坏 */ }
ok('A1 基线文件存在且为合法 JSON', base !== null);
if (base) {
  const m = base.meta || {};
  ok('A2 meta 记录规模（30 万行 × 4 列）', m.rows === 300000 && m.cols === 4);
  ok('A3 meta 记录 Node 版本与采集时间', typeof m.node === 'string' && typeof m.at === 'string');
  ok('A4 meta 记录机型信息（跨机型复用前可核对）',
    typeof m.platform === 'string' && typeof m.cpu === 'string' && m.cpu.length > 0);
  /* 采样口径随基线锚定：换了轮数等于换了口径，判定前必须先对齐 */
  ok('A5 meta 记录采样口径（轮数与聚合方式）',
    Number.isInteger(m.samples) && m.samples >= 1 && m.aggregate === 'median');
  const groups = new Set(flatAll(base).map(([k]) => k.split('.')[0]));
  const need = ['store', 'undo', 'undoDiff', 'calc', 'viewport', 'sort', 'storeTyped', 'snapshotStream'];
  ok('A6 基线覆盖 bench.js 全部指标组', need.every(g => groups.has(g)));
}

/* ---------------- B. 链路：save → baseline（同规模、宽容差） ---------------- */
const f1 = path.join(TMP, 'base.json');
const f2 = path.join(TMP, 'mutated.json');
const rSave = runBench(['--save', f1], {});
ok('B1 --save 生成基线文件且退出 0', rSave.status === 0 && fs.existsSync(f1));
const rSelf = runBench(['--baseline', f1], { BENCH_TOLERANCE: '10' });
ok('B2 同规模自比在宽容差下 PASS（正常不误报）',
  rSelf.status === 0 && /基准对比：PASS/.test(rSelf.stdout || ''));

/* ---------------- C. 劣化必须被检出 ---------------- */
const j = JSON.parse(fs.readFileSync(f1, 'utf8'));
for (const [k, v] of flatAll(j)) {
  if (typeof v !== 'number' || isMemKey(k) || k.startsWith('meta.')) continue;
  const parts = k.split('.');
  let holder = j;
  for (let i = 0; i < parts.length - 1; i++) holder = holder[parts[i]];
  holder[parts[parts.length - 1]] = v / 10;   /* 「旧基线」伪造成远优于当前，等价 10 倍劣化 */
}
fs.writeFileSync(f2, JSON.stringify(j, null, 2));
const rBad = runBench(['--baseline', f2], { BENCH_TOLERANCE: '1.35' });
ok('C1 10 倍劣化在默认容差下 FAIL（退出 1）',
  rBad.status === 1 && /基准对比：FAIL/.test(rBad.stdout || ''));
ok('C2 劣化项以 ⚠ 标出并给出比值', /⚠/.test(rBad.stdout || '') && /×\d/.test(rBad.stdout || ''));

/* ---------------- D. 阈值可调、可回滚 ---------------- */
const rLoose = runBench(['--baseline', f2], { BENCH_TOLERANCE: '100' });
ok('D1 放宽阈值到 100% 后同一份伪造基线放行（一次误报可回滚）',
  rLoose.status === 0 && /基准对比：PASS/.test(rLoose.stdout || ''));
/* 收紧阈值：拿一份「劣化 5%」的基线，阈值 1.01 下必须拦住它。
   这里用人工构造的确定差异，而不是两次运行的自然波动——中位数采样后波动很小，
   自然差异可能恰好为 0，会让这条检查偶发漏检。 */
const j2 = JSON.parse(fs.readFileSync(f1, 'utf8'));
j2.calc.closure10kMs = j2.calc.closure10kMs / 1.05;
const f3 = path.join(TMP, 'tight.json');
fs.writeFileSync(f3, JSON.stringify(j2, null, 2));
const rTight = runBench(['--baseline', f3], { BENCH_TOLERANCE: '1.01', BENCH_MIN_DELTA: '0' });
ok('D2 收紧阈值到 1% 后 5% 的确定差异也被检出', rTight.status === 1);

/* ---------------- E. 跨规模保护 ---------------- */
const rScale = runBench(['--baseline', BASE], {});
ok('E1 基线与运行规模不同时给出「规模不同」提示',
  /基线与本次规模不同/.test(rScale.stdout || ''));

console.log('\n=== S5 基准基线机制自检汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (bad.length) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
