#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/sort.assert.js —— S6.1 排序键与比较器断言
 * ---------------------------------------------------------------------------
 * 覆盖 model.js 的 sortValOf / sortValCmp（扁平键：数值或字符串）的语义边界，
 * 与旧实现（asNum + String().localeCompare）逐条对齐，并给出排序管线成本量级。
 * 运行：node test/sort.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const c = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat
});
for (const f of ['js/model.js', 'js/formula.js', 'js/calc-kernel.js']) {
  /* calc-kernel.js 是互证引入的后台计算内核；未落地时跳过内核相关断言 */
  if (f === 'js/calc-kernel.js' && !fs.existsSync(path.join(ROOT, f))) continue;
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f });
}
const run = src => vm.runInContext(src, c, { filename: 'sort.assert(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(good, name, detail) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
/* 用产品的扁平键与比较器排一遍，返回排序后的「原始值」序列（空值位置为 null） */
function sorted(values, desc) {
  const pairs = run('(function(){var pairs=' + JSON.stringify(values) +
    '.map(function(v,k){return [v,sortValOf(v)];});' +
    'pairs.sort(function(a,b){return sortValCmp(a[1],b[1],' + (desc ? 'true' : 'false') + ')});' +
    'return pairs.map(function(p){return p[0]===null?null:p[0];});})()');
  return pairs;
}
const flat = a => JSON.stringify(a);

/* ---- 1. 空值恒在最后（与升降序无关） ---- */
ok(flat(sorted(['b', '', null, 'a'], false)) === flat(['a', 'b', '', null]),
  '升序空值排在最后', sorted(['b', '', null, 'a'], false));
ok(flat(sorted(['b', '', null, 'a'], true)) === flat(['b', 'a', '', null]),
  '降序空值仍在最后', sorted(['b', '', null, 'a'], true));

/* ---- 2. 数值列走数值通道（不是文本序） ---- */
ok(flat(sorted(['10', '9', '100', '2'], false)) === flat(['2', '9', '10', '100']),
  '数值按大小排序而非字典序', sorted(['10', '9', '100', '2'], false));
ok(flat(sorted(['10', '9', '100', '2'], true)) === flat(['100', '10', '9', '2']),
  '数值降序', sorted(['10', '9', '100', '2'], true));
ok(run('sortValOf(\"12.5\")') === 12.5 && run('sortValOf(\"abc\")') === 'abc',
  'sortValOf 区分数值与文本键');

/* ---- 3. 文本通道委托给默认 Collator（不假定本地化规则，只校验一致性与 desc） ---- */
{
  const pairs = [['乙', '甲'], ['甲', '丙'], ['丙', '乙'], ['a', 'B'], ['A', 'a']];
  let same = true, descOk = true;
  for (const pr of pairs) {
    const x = JSON.stringify(pr[0]), y = JSON.stringify(pr[1]);
    const want = Math.sign(new Intl.Collator().compare(pr[0], pr[1]));
    const got = Math.sign(run('sortValCmp(sortValOf(' + x + '),sortValOf(' + y + '),false)'));
    const gotDesc = Math.sign(run('sortValCmp(sortValOf(' + x + '),sortValOf(' + y + '),true)'));
    if (want !== got) same = false;
    if (got !== -gotDesc) descOk = false;
  }
  ok(same, '文本通道与默认 Intl.Collator 逐对一致', pairs);
  ok(descOk, 'desc 对文本通道取反', pairs);
  const zh = sorted(['乙', '甲', '丙'], false);
  ok(zh.length === 3, '中文键排序不丢项', zh);
}

/* ---- 4. 混合列：数与文本之间不互相转换后比较 ---- */
{
  const got = sorted(['10', '甲', '9', '乙'], false);
  ok(got[0] === '9' && got[1] === '10', '混合列中数值彼此按数值序', got);
  ok(got.indexOf('甲') > 1 && got.indexOf('乙') > 1, '混合列中文本排在数值之后', got);
}

/* ---- 5. 与旧实现的取值口径逐条对齐 ---- */
ok(flat(sorted(['1,000', '999', '2'], false)) === flat(['2', '999', '1,000']),
  '千分位文本按数值通道解析', sorted(['1,000', '999', '2'], false));
ok(flat(sorted(['￥30', '￥9'], false)) === flat(['￥9', '￥30']),
  '货币符号按数值通道解析', sorted(['￥30', '￥9'], false));
ok(flat(sorted(['-5', '3', '-10'], false)) === flat(['-10', '-5', '3']),
  '负数按数值排序', sorted(['-5', '3', '-10'], false));
ok(run('sortValOf(\"\")') === null && run('sortValOf(null)') === null,
  '空字符串与 null 都是空值键');

/* ---- 5b. 布尔、NaN 与前导零的归属（与 asNum 口径对齐；互证时补上的缺口） ---- */
ok(run('sortValOf(true)') === 1 && run('sortValOf(false)') === 0,
  '布尔键折成 0 / 1（公式结果的 TRUE / FALSE 不掉进文本通道）',
  [run('sortValOf(true)'), run('sortValOf(false)')]);
ok(run('sortValOf("007")') === 7 && run('sortValOf(0)') === 0,
  '前导零文本与 0 都走数值通道', [run('sortValOf("007")'), run('sortValOf(0)')]);
ok(typeof run('sortValOf(NaN)') === 'string',
  'NaN 折成文本键（原先在数值通道里会制造无序）', run('sortValOf(NaN)'));
{
  /* 布尔混排时不该被当成文本排到字母后面 */
  const got = sorted(['b', true, 'a', false], false);
  ok(got[0] === false || got[1] === false, '布尔值按 0/1 参与数值序，不落到文本段', got);
}

/* ---- 6. 排序管线成本量级（防劣化，不设门槛） ---- */
{
  const mixed = [], numeric = [];
  for (let i = 0; i < 100000; i++) { mixed.push(i % 2 ? '行' + i : String(i)); numeric.push(String(i)); }
  const cost = run('(function(){var keys=' + JSON.stringify(mixed) + '.map(sortValOf);' +
    'var t=Date.now();keys.sort(function(x,y){return sortValCmp(x,y,false);});return Date.now()-t;})()');
  const numericCost = run('(function(){var keys=' + JSON.stringify(numeric) + '.map(sortValOf);' +
    'var t=Date.now();keys.sort(function(x,y){return sortValCmp(x,y,false);});return Date.now()-t;})()');
  ok(cost >= 0 && numericCost >= 0, '混合列与数值列各 10 万键排序可完成', { cost, numericCost });
  console.log('    · 混合列 10 万键 ' + cost + ' ms；数值列 10 万键 ' + numericCost + ' ms（量级参考，非门槛）');
  ok(numericCost < cost, '数值通道明显快于混合列', { numeric: numericCost, mixed: cost });
}

/* ---- 7. 跨实现对拍：内核比较器 vs model.js sortValCmp 逐元素一致 ----
   内核要注入 Worker，必须自包含、不能引用 model.js，所以两侧各写一份同口径实现。
   同一批随机键分别走两份实现，次序必须逐元素相同——这是「后台排 + 前台排结果一致」的根据。 */
{
  const hasKernel = run('typeof calcKernel') === 'function';
  if (!hasKernel) {
    console.log('  - 跳过跨实现对拍（js/calc-kernel.js 尚未落地）');
  } else {
    let mism = 0, cases = 0;
    const R = (() => { let s = 20261217; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; })();
    for (let t = 0; t < 300; t++) {
      const n = 1 + ((R() * 30) | 0), raw = [];
      for (let i = 0; i < n; i++) {
        const k = R();
        if (k < 0.30) raw.push((R() * 1000) | 0);
        else if (k < 0.48) raw.push(String((R() * 1000) | 0));
        else if (k < 0.64) raw.push('s' + ((R() * 50) | 0));
        else if (k < 0.72) raw.push('');
        else if (k < 0.80) raw.push(null);
        else if (k < 0.88) raw.push(undefined);
        else if (k < 0.94) raw.push(true);
        else raw.push(false);
      }
      const desc = R() < 0.5;
      const d = desc ? 'true' : 'false';
      const viaModel = run('(function(raw){var keys=raw.map(sortValOf);var idx=raw.map(function(_,i){return i;});' +
        'idx.sort(function(a,b){var r=sortValCmp(keys[a],keys[b],' + d + ');return r!==0?r:a-b;});' +
        'return idx;})(' + JSON.stringify(raw) + ')');
      const viaKernel = run('(function(raw){var keys=raw.map(sortValOf);return calcKernel().sortIndex(keys, ' + d + ');})(' + JSON.stringify(raw) + ')');
      cases++;
      if (JSON.stringify(viaModel) !== JSON.stringify(viaKernel)) mism++;
    }
    ok(mism === 0, '内核比较器与 sortValCmp 随机 ' + cases + ' 组逐元素一致', mism + '/' + cases);
  }
}

console.log('\n=== 排序键与比较器断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：' + bad.join('；'));
process.exit(fail ? 1 : 0);