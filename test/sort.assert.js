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
for (const f of ['js/model.js', 'js/formula.js']) {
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

console.log('\n=== 排序键与比较器断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：' + bad.join('；'));
process.exit(fail ? 1 : 0);