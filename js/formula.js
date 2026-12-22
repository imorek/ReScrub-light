/* ===========================================================================
 * formula.js —— 公式引擎
 * ---------------------------------------------------------------------------
 * 手写的公式解析与求值实现，包含：
 *   - tokenize(src) 词法分析：数字、字符串、区域引用、运算符、函数名、括号
 *   - evalFormula(text, stack) 递归下降语法分析（优先级：& < 比较 < +- < *÷ < ^）
 *   - 单元格 / 区域取值：refValue / rangeValues / cellValue（含循环引用保护 stack）
 *   - matchCriteria(v, crit) 条件匹配（供 COUNTIF/SUMIF 使用）
 *   - 内置函数表 FN：SUM/AVERAGE/COUNT/COUNTA/MAX/MIN/IF/AND/OR/ROUND/ABS/
 *     LEN/LEFT/RIGHT/MID/TODAY/NOW/COUNTIF/SUMIF/VLOOKUP 等，callFn 统一分发
 *   - computeCell(r,c) 计算单格；recalcAll() 全表重算（迭代 4 次处理依赖）
 *   - setCellInput(r,c,text) 写入原始输入（以 = 开头视为公式）
 * 新增函数：在 FN 中加入 { 函数名: function(args, ctx){...} } 即可。
 * 依赖：model.js
 * =========================================================================== */
function tokenize(src) {
  const t = []; let i = 0; const s = src;
  while (i < s.length) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n') { i++; continue; }
    if (ch === '"') { let j = i + 1, v = ''; while (j < s.length && s[j] !== '"') { v += s[j]; j++; } t.push({ t: 'str', v: v }); i = j + 1; continue; }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      let j = i, v = ''; while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) { v += s[j]; j++; }
      t.push({ t: 'num', v: parseFloat(v) }); i = j; continue;
    }
    const refM = /^\$?[A-Za-z]{1,3}\$?[0-9]+/.exec(s.slice(i));
    if (refM) {
      const len = refM[0].length;
      const rngM = /^:\$?[A-Za-z]{1,3}\$?[0-9]+/.exec(s.slice(i + len));
      if (rngM) { t.push({ t: 'range', v: refM[0] + rngM[0] }); i += len + rngM[0].length; continue; }
      t.push({ t: 'ref', v: refM[0] }); i += len; continue;
    }
    /* W13：跨表引用 Sheet2!A1 / Sheet2!A1:B2（此前词法直接不认，=SUM(Sheet2!A1:A3) 报语法错） */
    /* 互证吸收（08323c1 W13 补强）：表名支持单引号包裹（'My Sheet'!A1，Excel 规范
       形态）与中文/Unicode 表名（销售表!A1）——引号内允许空格等任意非引号字符。
       保留我方 xcell token / CROSS_DEP 架构，只扩词法覆盖面。 */
    const xM = /^('[^']+'|[A-Za-z_][A-Za-z0-9_.]*|[A-Za-z0-9_.\u4e00-\u9fff]+)!(\$?[A-Za-z]{1,3}\$?[0-9]+)(:\$?[A-Za-z]{1,3}\$?[0-9]+)?/.exec(s.slice(i));
    if (xM) { const snm = xM[1].charAt(0) === "'" ? xM[1].slice(1, -1) : xM[1]; t.push({ t: 'xcell', sheet: snm, v: xM[2] + (xM[3] || '') }); i += xM[0].length; continue; }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i, v = ''; while (j < s.length && /[A-Za-z0-9_.]/.test(s[j])) { v += s[j]; j++; }
      t.push({ t: 'name', v: v.toUpperCase() }); i = j; continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') { t.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&%(),<>='.indexOf(ch) >= 0) { t.push({ t: 'op', v: ch }); i++; continue; }
    /* 不静默丢弃未知字符：交给解析器报语法错误，避免 =@1 / =1@ 被当成 1。
       词法阶段只保留 bad token，不在预扫描中直接抛出。 */
    t.push({ t: 'bad', v: ch }); i++;
  }
  return t;
}
function throwErr(code) { const e = new Error(code); e.fnErr = code; throw e; }
/* 语法错误不是单元格求值错误，IFERROR 不应把残缺公式捕获成正常值。 */
function syntaxError(message) { const e = new Error(message || '公式语法错误'); e.syntaxErr = true; throw e; }
/* 延迟函数的参数数量约束由运行时与 dry-run 验证器共享，避免两套语义漂移。 */
function checkDeferredArity(name, count) {
  if (name === 'IF' && (count < 2 || count > 3)) syntaxError('IF 需要 2 或 3 个参数');
  if (name === 'IFERROR' && count !== 2) syntaxError('IFERROR 需要两个参数');
  if ((name === 'ROW' || name === 'COLUMN') && count > 1) syntaxError(name + ' 最多接受一个参数');
}
/* Excel 日期序列号 / 日期字符串 → JS Date（1900 日期系统：25569 = 1970-01-01）*/
function toDate(v) {
  if (v && v.range) v = v.values[0];
  if (v && v.str !== undefined) v = v.str;
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isNaN(v) ? null : new Date(Math.round((v - 25569) * 86400000));
  const d = new Date(String(v).replace(/[-.]/g, '/'));
  return isNaN(d.getTime()) ? null : d;
}
function datePart(a, k) {
  const has = a && a.length && a[0] !== '' && a[0] != null;
  const d = (has ? toDate(a[0]) : null) || new Date(Date.now());
  if (k === 'y') return d.getFullYear();
  if (k === 'm') return d.getMonth() + 1;
  return d.getDate();
}
/* 将解析器包装值还原为标量：字符串字面量是 {str}，区域取首值。
   IS* 等检查函数必须先解包，不能把包装对象本身当作单元格值。 */
function unwrap(v) {
  if (v && v.range) return v.values[0];
  if (v && v.str !== undefined) return v.str;
  return v;
}
/* ISNUMBER 的值判定：公式里的字符串字面量始终是文本；但直接录入单元格的
   数字在当前模型中以字符串保存，必须按数值可解析性识别。区域取首值。 */
function isNumericValue(v) {
  if (v && v.str !== undefined) return false;
  const value = v && v.range ? v.values[0] : v;
  return typeof value === 'number' ||
    (typeof value === 'string' && value.trim() !== '' && asNum(value) != null);
}
function asNum(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(String(v).replace(/[￥,，%]/g, ''));
  return isNaN(n) ? null : n;
}
function numOf(v) {
  if (v && v.range) { const n = asNum(v.values[0]); return n == null ? 0 : n; }
  if (v && v.str !== undefined) { const n = asNum(v.str); return n == null ? 0 : n; }
  const n = asNum(v); return n == null ? 0 : n;
}
function strOf(v) {
  if (v && v.str !== undefined) return v.str;
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  return String(v);
}
function toNums(args) {
  const arr = [];
  args.forEach(a => {
    if (a && a.range) { a.values.forEach(v => { const n = asNum(v); if (n != null) arr.push(n); }); }
    else { const n = asNum(a && a.str !== undefined ? a.str : a); if (n != null) arr.push(n); }
  });
  return arr;
}
function toArr(args, skipEmpty) {
  const arr = [];
  args.forEach(a => { if (a && a.range) { a.values.forEach(v => { if (!skipEmpty || (v !== '' && v != null)) arr.push(v); }); } else if (!skipEmpty || (a !== '' && a != null)) arr.push(a && a.str !== undefined ? a.str : a); });
  return arr;
}
function cmpVal(a, b) {
  const na = asNum(a), nb = asNum(b);
  if (na != null && nb != null) return na - nb;
  return String(strOf(a)).localeCompare(String(strOf(b)));
}
function matchCriteria(v, crit) {
  if (crit == null) return false;
  let c = crit && crit.str !== undefined ? crit.str : crit;
  if (typeof c === 'number') return asNum(v) === c;
  c = String(c);
  const m = /^([<>]=?|<>)(.+)$/.exec(c);
  if (m) {
    const op = m[1], target = m[2];
    const a = asNum(v), b = asNum(target);
    const cmp = (a != null && b != null) ? (a - b) : String(strOf(v)).localeCompare(target);
    if (op === '>') return cmp > 0; if (op === '<') return cmp < 0;
    if (op === '>=') return cmp >= 0; if (op === '<=') return cmp <= 0;
    if (op === '<>') return cmp !== 0;
    return cmp === 0;
  }
  if (c.indexOf('*') >= 0) {
    const re = new RegExp('^' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\?/g, '.') + '$', 'i');
    return re.test(String(strOf(v)));
  }
  return String(strOf(v)).toLowerCase() === c.toLowerCase();
}
/* S6.44：可「边读边规约」的函数：它们只关心数值统计，不需要保留区间里每个值。
   融合后不必为区间分配 values 数组（26 000 格的 SUM 实测：数组分配 + GC 占大头）。 */
const AGG_FN = { SUM: 1, AVERAGE: 1, AVG: 1, MAX: 1, MIN: 1, COUNT: 1, COUNTA: 1, COUNTBLANK: 1, PRODUCT: 1 };
/* 当前正在求值的函数名：区间取值据此决定是否走融合规约（求值期间有效）。 */
let evalAggName = null;
/* 只有这些函数接收 {value, ref} 延迟实参；其余函数仍收急切求值后的值。 */
const DEFERRED_FN = { IF: 1, IFERROR: 1, ROW: 1, COLUMN: 1 };
/* S6.44：融合规约的汇总器。
   语义必须与未融合路径（toNums / toArr）**完全一致**：
     · 数值口径：asNum（空串 / 非数字文本不计；布尔按 1/0；带千分位与货币符号可解析）；
     · 非空口径：v !== '' && v != null（与 toArr(a, true) 一致）。
   实参里只要有一个**未融合**的区间（例如嵌套函数返回的区间），就整体退回旧路径。 */
function aggSummary(args) {
  let sum = 0, count = 0, mn = Infinity, mx = -Infinity, nonEmpty = 0, product = 1, len = 0, allFused = true;
  for (let i = 0; i < args.length; i++) {
    const x = args[i];
    if (x && x.range) {
      if (!x.agg) { allFused = false; break; }
      const g = x.agg;
      sum += g.sum; count += g.count; nonEmpty += g.nonEmpty; product *= g.product; len += g.len;
      if (g.count) { if (g.min < mn) mn = g.min; if (g.max > mx) mx = g.max; }
      continue;
    }
    const raw = x && x.str !== undefined ? x.str : x;
    if (raw !== '' && raw != null) nonEmpty++;
    const n = asNum(raw);
    if (n != null) { sum += n; count++; if (n < mn) mn = n; if (n > mx) mx = n; product *= n; }
  }
  if (!allFused) return null;
  return { sum: sum, count: count, min: count ? mn : 0, max: count ? mx : 0, nonEmpty: nonEmpty, product: product, len: len };
}
const FN = {
  SUM: a => { const g = aggSummary(a); return g ? g.sum : toNums(a).reduce((x, y) => x + y, 0); },
  AVERAGE: a => { const g = aggSummary(a); if (g) return g.count ? g.sum / g.count : 0; const n = toNums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
  AVG: a => { const g = aggSummary(a); if (g) return g.count ? g.sum / g.count : 0; const n = toNums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
  MAX: a => { const g = aggSummary(a); if (g) return g.count ? g.max : 0; const n = toNums(a); return n.length ? Math.max.apply(null, n) : 0; },
  MIN: a => { const g = aggSummary(a); if (g) return g.count ? g.min : 0; const n = toNums(a); return n.length ? Math.min.apply(null, n) : 0; },
  COUNT: a => { const g = aggSummary(a); return g ? g.count : toNums(a).length; },
  COUNTA: a => { const g = aggSummary(a); return g ? g.nonEmpty : toArr(a, true).length; },
  COUNTBLANK: a => { const g = aggSummary(a); if (g) return g.len - g.nonEmpty; const all = a[0] && a[0].range ? a[0].values.length : 0; return all - toArr(a, true).length; },
  PRODUCT: a => { const g = aggSummary(a); return g ? g.product : toNums(a).reduce((x, y) => x * y, 1); },
  SUMPRODUCT: a => { const lists = a.map(x => x && x.range ? x.values : [x]); const len = lists[0].length; let s = 0; for (let i = 0; i < len; i++) { let p = 1; lists.forEach(l => { if (l[i] !== undefined) p *= (asNum(l[i]) || 0); }); s += p; } return s; },
  SUMIF: a => { const rng = a[0] && a[0].range ? a[0].values : [a[0]]; const sumRng = a[2] && a[2].range ? a[2].values : (a[2] !== undefined ? [a[2]] : rng); let s = 0; for (let i = 0; i < rng.length; i++) if (matchCriteria(rng[i], a[1])) s += (asNum(sumRng[i]) || 0); return s; },
  COUNTIF: a => { const rng = a[0] && a[0].range ? a[0].values : [a[0]]; let n = 0; rng.forEach(v => { if (matchCriteria(v, a[1])) n++; }); return n; },
  AVERAGEIF: a => { const rng = a[0] && a[0].range ? a[0].values : [a[0]]; const av = a[2] && a[2].range ? a[2].values : rng; let s = 0, n = 0; for (let i = 0; i < rng.length; i++) if (matchCriteria(rng[i], a[1])) { s += (asNum(av[i]) || 0); n++; } return n ? s / n : 0; },
  IF: a => {
    checkDeferredArity('IF', a.length);
    for (let i = 0; i < a.length; i++) if (a[i].empty) syntaxError('IF 参数不能为空');
    const cond = numOf(a[0].value());
    if (cond) return a[1].value();
    return a.length > 2 ? a[2].value() : 0;
  },
  AND: a => toNums(a).every(x => x) ? 1 : 0,
  OR: a => toNums(a).some(x => x) ? 1 : 0,
  NOT: a => (numOf(a[0]) ? 0 : 1),
  /* 延迟实参：第一参求值失败时才求第二参，避免 1/0 在进入函数前已抛出。 */
  IFERROR: a => {
    checkDeferredArity('IFERROR', a.length);
    if (a[0].empty || a[1].empty) syntaxError('IFERROR 参数不能为空');
    try { return a[0].value(); }
    catch (e) { if (e && e.syntaxErr) throw e; return a[1].value(); }
  },
  ABS: a => Math.abs(numOf(a[0])),
  INT: a => Math.floor(numOf(a[0])),
  ROUND: a => { const d = a.length > 1 ? numOf(a[1]) : 0; const f = Math.pow(10, d); return Math.round(numOf(a[0]) * f) / f; },
  ROUNDUP: a => { const d = a.length > 1 ? numOf(a[1]) : 0; const f = Math.pow(10, d); return Math.ceil(numOf(a[0]) * f) / f; },
  ROUNDDOWN: a => { const d = a.length > 1 ? numOf(a[1]) : 0; const f = Math.pow(10, d); return Math.floor(numOf(a[0]) * f) / f; },
  MOD: a => { const d = numOf(a[1]); if (d === 0) throwErr('#DIV/0!'); return numOf(a[0]) % d; },
  POWER: a => Math.pow(numOf(a[0]), numOf(a[1])),
  SQRT: a => { const n = numOf(a[0]); if (n < 0) throwErr('#NUM!'); return Math.sqrt(n); },
  SIGN: a => Math.sign(numOf(a[0])),
  MEDIAN: a => { const n = toNums(a).sort((x, y) => x - y); if (!n.length) return 0; const m = Math.floor(n.length / 2); return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; },
  LARGE: a => { const n = toNums(a).sort((x, y) => y - x); return n[numOf(a[1]) - 1] || 0; },
  SMALL: a => { const n = toNums(a).sort((x, y) => x - y); return n[numOf(a[1]) - 1] || 0; },
  LEN: a => strOf(a[0]).length,
  LEFT: a => strOf(a[0]).substr(0, a.length > 1 ? numOf(a[1]) : 1),
  RIGHT: a => { const n = a.length > 1 ? numOf(a[1]) : 1; const st = strOf(a[0]); return st.substr(Math.max(0, st.length - n)); },
  MID: a => strOf(a[0]).substr(numOf(a[1]) - 1, numOf(a[2])),
  UPPER: a => strOf(a[0]).toUpperCase(),
  LOWER: a => strOf(a[0]).toLowerCase(),
  PROPER: a => strOf(a[0]).replace(/\w+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase()),
  TRIM: a => strOf(a[0]).trim(),
  CONCATENATE: a => a.map(x => strOf(x)).join(''),
  CONCAT: a => toArr(a, false).map(strOf).join(''),
  TEXTJOIN: a => { const d = strOf(a[0]); const skipEmp = !!numOf(a[1]); const parts = []; a.slice(2).forEach(x => { if (x && x.range) { x.values.forEach(v => { const s = strOf(v); if (!skipEmp || s !== '') parts.push(s); }); } else { const s = strOf(x); if (!skipEmp || s !== '') parts.push(s); } }); return parts.join(d); },
  REPT: a => strOf(a[0]).repeat(Math.max(0, numOf(a[1]) || 0)),
  SUBSTITUTE: a => strOf(a[0]).split(strOf(a[1])).join(strOf(a[2] === undefined ? '' : a[2])),
  FIND: a => strOf(a[1]).indexOf(strOf(a[0])) + 1,
  VALUE: a => numOf(a[0]),
  TEXT: a => strOf(a[0]),
  TODAY: () => Math.round(Date.now() / 86400000) + 25569,
  NOW: () => (Math.round(Date.now() / 86400000) + 25569 + (Date.now() % 86400000) / 86400000),
  YEAR: a => datePart(a, 'y'),
  MONTH: a => datePart(a, 'm'),
  DAY: a => datePart(a, 'd'),
  DAYS: a => Math.round(numOf(a[0]) - numOf(a[1])),
  VLOOKUP: a => {
    const tbl = a[1] && a[1].range ? a[1].values : [];
    const cols = a[1] && a[1].cols ? a[1].cols : 1;
    const idx = numOf(a[2]) - 1;
    for (let i = 0; i + idx < tbl.length; i += cols) { if (String(strOf(tbl[i])) === String(strOf(a[0]))) return tbl[i + idx]; }
    throwErr('#N/A');
  },
  ISBLANK: a => { const v = unwrap(a[0]); return (v === '' || v == null) ? 1 : 0; },
  ISNUMBER: a => (isNumericValue(a[0]) ? 1 : 0),
  ISTEXT: a => {
    /* 字面量（包括 ""）一定是文本；空白单元格不是文本。数值型单元格
       即使底层保存为字符串，也不能同时被 ISTEXT 判为文本。 */
    if (a[0] && a[0].str !== undefined) return 1;
    const v = unwrap(a[0]);
    return typeof v === 'string' && v !== '' && !isNumericValue(v) ? 1 : 0;
  },
  RANK: a => { const n = toNums(a[1]); return n.filter(x => x > numOf(a[0])).length + 1; },
  STDEV: a => { const n = toNums(a); if (n.length < 2) return 0; const m = n.reduce((x, y) => x + y, 0) / n.length; return Math.sqrt(n.reduce((x, y) => x + Math.pow(y - m, 2), 0) / (n.length - 1)); },
  ROW: (a, ctx) => {
    checkDeferredArity('ROW', a.length);
    if (!a.length) return ctx && ctx.at ? ctx.at.r + 1 : 0;
    if (a[0].ref && refIsBad(a[0].ref)) throwErr('#REF!');
    const pos = a[0].ref ? refPosition(a[0].ref) : null;
    return pos ? pos.r + 1 : 0;
  },
  COLUMN: (a, ctx) => {
    checkDeferredArity('COLUMN', a.length);
    if (!a.length) return ctx && ctx.at ? ctx.at.c + 1 : 0;
    if (a[0].ref && refIsBad(a[0].ref)) throwErr('#REF!');
    const pos = a[0].ref ? refPosition(a[0].ref) : null;
    return pos ? pos.c + 1 : 0;
  },
  ROWS: a => (a[0] && a[0].rows ? a[0].rows : 1), COLUMNS: a => (a[0] && a[0].cols ? a[0].cols : 1)
};
function callFn(name, args, ctx) {
  const f = FN[name];
  if (!f) { const e = new Error('未知函数'); e.fnErr = '#NAME?'; throw e; }
  try { const r = f(args, ctx); return r === undefined ? 0 : r; }
  catch (err) { if (err && (err.fnErr || err.syntaxErr)) throw err; const e = new Error('函数错误'); e.fnErr = '#VALUE!'; throw e; }
}
/* 只解析地址，不读取单元格值；供 ROW/COLUMN 的延迟引用参数使用。 */
function refPosition(ref) {
  const first = String(ref).replace(/\$/g, '').split(':')[0];
  const m = /^([A-Za-z]{1,3})([0-9]+)$/.exec(first);
  return m ? { r: parseInt(m[2], 10) - 1, c: colIndex(m[1]) } : null;
}
/* 仅供 ROW/COLUMN 的冷路径显式引用校验；普通引用在 refValue/rangeValues
   实际取值时直接校验，不做词法阶段的二次边界计算。 */
function refIsBad(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?([0-9]+)(?::\$?([A-Za-z]{1,3})\$?([0-9]+))?$/.exec(ref);
  if (!m) return true;
  const r1 = parseInt(m[2], 10) - 1, c1 = colIndex(m[1]);
  const r2 = m[4] ? parseInt(m[4], 10) - 1 : r1, c2 = m[3] ? colIndex(m[3]) : c1;
  return r1 < 0 || c1 < 0 || r2 < 0 || c2 < 0 || r1 >= MAXR || c1 >= MAXC || r2 >= MAXR || c2 >= MAXC;
}
function refValue(ref, ctx) {
  const clean = ref.replace(/\$/g, '');
  const m = /^([A-Za-z]{1,3})([0-9]+)$/.exec(clean);
  if (!m) throwErr('#REF!');
  const c = colIndex(m[1]), r = parseInt(m[2], 10) - 1;
  if (r < 0 || c < 0 || r >= MAXR || c >= MAXC) throwErr('#REF!');
  return cellValue(r, c, ctx.stack || []);
}
function rangeValues(ref, ctx) {
  const parts = ref.replace(/\$/g, '').split(':');
  const a = /^([A-Za-z]{1,3})([0-9]+)$/.exec(parts[0]);
  const b = /^([A-Za-z]{1,3})([0-9]+)$/.exec(parts[1]);
  if (!a || !b) throwErr('#REF!');
  const c1 = colIndex(a[1]), r1 = parseInt(a[2], 10) - 1, c2 = colIndex(b[1]), r2 = parseInt(b[2], 10) - 1;
  if (r1 < 0 || c1 < 0 || r1 >= MAXR || c1 >= MAXC ||
      r2 < 0 || c2 < 0 || r2 >= MAXR || c2 >= MAXC) throwErr('#REF!');
  const values = [];
  const stack = ctx.stack || [];
  const rLo = Math.min(r1, r2), rHi = Math.max(r1, r2), cLo = Math.min(c1, c2), cHi = Math.max(c2, c1);
  /* S6.44：融合规约分支。SUM/MAX/… 只需要数值统计，不必保留每个值，
     因此这里**不分配 values 数组**，改为边读边累加 { sum, count, min, max, nonEmpty, product, len }。
     副作用（好事）：MAX/MIN 不再走 Math.max.apply(null, 大数组) ——
     实测 26 万个数会抛 RangeError（实参上限），导致 MAX(A1:Z10000) 得出错误的 #VALUE!。 */
  /* S6.44：块级直读。原实现逐格走 cellValue → 每格要过 readF + existsRC + readV
     三层存储读（还要各调一次方法），26 000 格的 SUM 实测 37 ms（其中取数 18 ms）。
     这里改成：每列缓存当前列块，每格只读一次类型化数组；
     只有「含公式的格」与「live 覆盖的格」才回落到 cellValue（语义完全一致）。 */
  const sh = buildingSheet || CS(), st = sh._store;
  /* S6.44：live 里的格**优先于**列块（读路径语义）。因此：
     · live 里没有落在本区间的格 → 列块直读完全等价 ✓（融合规约可用 ✓）；
     · live 里有落在本区间的格 → 列块直读后**按位置覆盖**这些格 ✓（顺序不变 ✓），
       但融合规约（只累加统计量）不便回退 → 该情形走「保留 values 数组」的直读路径 ✓。 */
  const liveHits = [];
  if (st.live.size > 0) {
    st.live.forEach(function (o, idx) {
      const r = (idx / st.maxc) | 0, c = idx - r * st.maxc;
      if (r >= rLo && r <= rHi && c >= cLo && c <= cHi) liveHits.push({ r: r, c: c, o: o });
    });
  }
  /* 区间内有 live 格时不能用融合规约（只累加统计量，无法按位置覆盖） */
  const fused = !legacyMode && evalAggName && AGG_FN[evalAggName] === 1 && liveHits.length === 0;
  const fast = !legacyMode && typeof st.readBlock === 'function' && typeof blkOcc === 'function';
  if (!fast) {
    for (let r = rLo; r <= rHi; r++)
      for (let c = cLo; c <= cHi; c++)
        values.push(cellValue(r, c, stack));
  } else {
    const nCols = cHi - cLo + 1;
    const blkCache = new Array(nCols).fill(null), blkAt = new Array(nCols).fill(-1);
    if (fused) {
      /* 融合规约：只累加统计量，**不保留每个值**（省掉大数组的分配与 GC）。
         B4（S6.53）：单列区间按 (列, 块) 缓存摘要 {sum,count,min,max,nonEmpty,product}——
         整块覆盖且命中 → O(1)/块；重算风暴里多区间重叠时收益最大（大区间 O(格数)→O(块数)）。
         一致性口径（与 B3 同级承诺）：
           · 仅单列区间用摘要——多列区间保留行外层逐格，浮点累加顺序与 legacy 逐位一致；
           · 失效三源：块内任一格脏（aggDirtyBlocks，写入漏斗同步维护）、块内有公式格
             （值随递归/环依赖变化）、纪元 +1（dirtyKeys 清空＝快照恢复等整簿重置）；
           · 摘要命中仍按格登记依赖（curRefs），与逐格路径同集合。 */
      let sum = 0, count = 0, mn = Infinity, mx = -Infinity, nonEmpty = 0, product = 1;
      const summable = (cLo === cHi) && typeof aggBlockDirty === 'function' && typeof aggEpoch !== 'undefined';
      if (summable) {
        if (!st._aggSum) st._aggSum = new Map();
        const aggName = buildingSheet ? buildingSheet.name : CS().name;
        for (let c = cLo; c <= cHi; c++) {
          const bLo = (rLo / STORE_BLK) | 0, bHi = (rHi / STORE_BLK) | 0;
          for (let b = bLo; b <= bHi; b++) {
            const ci = c - cLo;
            const bStart = b * STORE_BLK, bEnd = bStart + STORE_BLK;
            const full = (bStart >= rLo && bEnd <= rHi + 1);   /* 整块被区间完整覆盖 */
            const ck = c + ':' + b;
            const cached = st._aggSum.get(ck);
            const stale = full && (!cached || cached.epoch !== aggEpoch ||
              aggDirtyBlocks.has(aggName + '\u0001' + c + ':' + b));
            /* 需要块本体的情形：未命中/失效（建摘要）、边界块（逐格） */
            let blk = null;
            if (stale || !full) {
              if (blkAt[ci] !== b) { blkAt[ci] = b; blkCache[ci] = st.readBlock(c, b); }
              blk = blkCache[ci];
            }
            let s = cached;
            if (stale && full && blk) {
              s = { sum: 0, count: 0, min: Infinity, max: -Infinity, nonEmpty: 0, product: 1, hasF: false, epoch: aggEpoch };
              for (let i = 0; i < STORE_BLK; i++) if (blk.f !== null && blk.f[i] >= 0) { s.hasF = true; break; }
              if (!s.hasF) {
                for (let i = 0; i < STORE_BLK; i++) {
                  const tag = blk.tag[i];
                  const v = tag === 1 ? blk.num[i] : (tag === 2 ? st.strTab[blk.vstr[i]] : '');
                  if (v !== '' && v != null) s.nonEmpty++;
                  const n = asNum(v);
                  if (n != null) { s.sum += n; s.count++; if (n < s.min) s.min = n; if (n > s.max) s.max = n; s.product *= n; }
                }
                st._aggSum.set(ck, s);
              }
            }
            if (s && !s.hasF && full) {
              /* 命中（或刚建好）：依赖按格登记，与逐格路径一致；**不读块本体** */
              if (curRefs !== null) for (let i = 0; i < STORE_BLK; i++) curRefs.push((bStart + i) * st.maxc + c);
              sum += s.sum; count += s.count; nonEmpty += s.nonEmpty; product *= s.product;
              if (s.count) { if (s.min < mn) mn = s.min; if (s.max > mx) mx = s.max; }
            } else {
              /* 边界块或块内有公式格：逐格（公式格走 cellValue：依赖登记 + 递归） */
              for (let r = Math.max(bStart, rLo); r < Math.min(bEnd, rHi + 1); r++) {
                const i = r - b * STORE_BLK;
                let v = '';
                if (blk) {
                  const tag = blk.tag[i];
                  if (blk.f !== null && blk.f[i] >= 0) v = cellValue(r, c, stack);
                  else {
                    v = tag === 1 ? blk.num[i] : (tag === 2 ? st.strTab[blk.vstr[i]] : '');
                    if (curRefs !== null) curRefs.push(r * st.maxc + c);
                  }
                }
                if (v !== '' && v != null) nonEmpty++;
                const n = asNum(v);
                if (n != null) { sum += n; count++; if (n < mn) mn = n; if (n > mx) mx = n; product *= n; }
              }
            }
          }
        }
      } else {
        for (let r = rLo; r <= rHi; r++) {
          const bIdx = (r / STORE_BLK) | 0;
          for (let c = cLo; c <= cHi; c++) {
            const ci = c - cLo;
            if (blkAt[ci] !== bIdx) { blkAt[ci] = bIdx; blkCache[ci] = st.readBlock(c, bIdx); }
            const blk = blkCache[ci];
            let v = '';
            if (blk) {
              const i = r - bIdx * STORE_BLK;
              const tag = blk.tag[i];
              if (blk.f !== null && blk.f[i] >= 0) v = cellValue(r, c, stack);
              else {
                v = tag === 1 ? blk.num[i] : (tag === 2 ? st.strTab[blk.vstr[i]] : '');
                if (curRefs !== null) curRefs.push(r * st.maxc + c);
              }
            }
            if (v !== '' && v != null) nonEmpty++;
            const n = asNum(v);
            if (n != null) { sum += n; count++; if (n < mn) mn = n; if (n > mx) mx = n; product *= n; }
          }
        }
      }

      return { range: true, agg: { sum: sum, count: count, min: count ? mn : 0, max: count ? mx : 0, nonEmpty: nonEmpty, product: product, len: (rHi - rLo + 1) * nCols }, rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
    }
    for (let r = rLo; r <= rHi; r++) {
      const bIdx = (r / STORE_BLK) | 0;
      for (let c = cLo; c <= cHi; c++) {
        const ci = c - cLo;
        if (blkAt[ci] !== bIdx) { blkAt[ci] = bIdx; blkCache[ci] = st.readBlock(c, bIdx); }
        const blk = blkCache[ci];
        if (!blk) { values.push(''); continue; }
        const i = r - bIdx * STORE_BLK;
        const tag = blk.tag[i];
        /* 公式格必须走 cellValue：它要登记依赖（curRefs）并处理递归 / 环 */
        if (blk.f !== null && blk.f[i] >= 0) { values.push(cellValue(r, c, stack)); continue; }
        /* S6.44：依赖图是**按格**登记的（_ref / _dep）。直读路径绕过了 cellValue，
           若不补登记，SUM(A1:A3) 这类区域依赖就断了 —— 改 A1 不会触发重算。
           （增量重算的用例正是靠这条守住语义 ✓） */
        if (curRefs !== null) curRefs.push(r * st.maxc + c);
        /* 值：tag 0 → 空串。原实现是 existsRC ? readV : ''，
           而「存在但值为空」的格 readV 同样返回 '' → 两条路径结果一致，
           所以这里不必再查存在性（省掉每格一次 blkOcc 调用）。 */
        values.push(tag === 1 ? blk.num[i] : (tag === 2 ? st.strTab[blk.vstr[i]] : ''));
      }
    }
    /* live 覆盖：live 里的格优先于列块，按位置改写（顺序不变 ✓） */
    for (let h = 0; h < liveHits.length; h++) {
      const hit = liveHits[h];
      const pos = (hit.r - rLo) * nCols + (hit.c - cLo);
      if (hit.o && hit.o.f) values[pos] = cellValue(hit.r, hit.c, stack);
      else {
        values[pos] = hit.o ? hit.o.v : '';
        if (curRefs !== null) curRefs.push(hit.r * st.maxc + hit.c);
      }
    }
  }
  return { range: true, values: values, rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
}
/* S6.47（B3）：大区间单聚合公式的**异步切分**求值。与同步融合规约逐语义等价：
   遍历顺序完全一致（行外层、列内层），只在线程块边界让出 → 浮点累加顺序不变，
   SUM 末位与同步路径逐位一致。live 命中与公式格回落规则与同步版相同。 */
async function rangeValuesAsync(ref, ctx, opts) {
  const o = opts || {};
  const parts = ref.replace(/\$/g, '').split(':');
  const a = /^([A-Za-z]{1,3})([0-9]+)$/.exec(parts[0]);
  const b = /^([A-Za-z]{1,3})([0-9]+)$/.exec(parts[1]);
  if (!a || !b) throwErr('#REF!');
  const c1 = colIndex(a[1]), r1 = parseInt(a[2], 10) - 1, c2 = colIndex(b[1]), r2 = parseInt(b[2], 10) - 1;
  if (r1 < 0 || c1 < 0 || r1 >= MAXR || c1 >= MAXC || r2 < 0 || c2 < 0 || r2 >= MAXR || c2 >= MAXC) throwErr('#REF!');
  const stack = ctx.stack || [];
  const rLo = Math.min(r1, r2), rHi = Math.max(r1, r2), cLo = Math.min(c1, c2), cHi = Math.max(c2, c1);
  const sh = buildingSheet || CS(), st = sh._store;
  /* W14：冷块异步代理——区间跨到的冷块先 await 换入，避免同步读空（此前只有
     recalcAllAsync 的全表 loadAll 前置保护，直接被 UI 异步路径调用的区间读会踩空） */
  const coldJobs = [];
  for (let c = cLo; c <= cHi; c++) for (let b = 0; b <= (rHi / STORE_BLK) | 0; b++) if (st.coldAt(c, b)) coldJobs.push(st.loadBlock(c, b));
  if (coldJobs.length) await Promise.all(coldJobs);
  if (!evalAggName || AGG_FN[evalAggName] !== 1) {
    /* 非聚合区间：B3 只管 AGG，退回同步路径（口径完全一致） */
    return Promise.resolve(rangeValues(ref, ctx));
  }
  /* live 命中：与同步版一致——live 里的格优先，按位置改写；live 覆盖的区间不融合 */
  const liveHits = [];
  st.live.forEach(function (cell, idx) {
    const r = (idx / st.maxc) | 0, cc = idx - r * st.maxc;
    if (r >= rLo && r <= rHi && cc >= cLo && cc <= cHi) liveHits.push({ r: r, c: cc, cell: cell });
  });
  if (liveHits.length) return rangeValues(ref, ctx);
  const nCols = cHi - cLo + 1;
  const blkCache = new Array(nCols).fill(null), blkAt = new Array(nCols).fill(-1);
  let sum = 0, count = 0, mn = Infinity, mx = -Infinity, nonEmpty = 0, product = 1;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 8;
  const signal = o.signal || null;
  let t0 = Date.now();
  for (let r = rLo; r <= rHi; r++) {
    const bIdx = (r / STORE_BLK) | 0;
    for (let c = cLo; c <= cHi; c++) {
      const ci = c - cLo;
      if (blkAt[ci] !== bIdx) { blkAt[ci] = bIdx; blkCache[ci] = st.readBlock(c, bIdx); }
      const blk = blkCache[ci];
      let v = '';
      if (blk) {
        const i = r - bIdx * STORE_BLK;
        const tag = blk.tag[i];
        if (blk.f !== null && blk.f[i] >= 0) v = cellValue(r, c, stack);
        else {
          v = tag === 1 ? blk.num[i] : (tag === 2 ? st.strTab[blk.vstr[i]] : '');
          if (curRefs !== null) curRefs.push(r * st.maxc + c);
        }
      }
      if (v !== '' && v != null) nonEmpty++;
      const n = asNum(v);
      if (n != null) { sum += n; count++; if (n < mn) mn = n; if (n > mx) mx = n; product *= n; }
      if (Date.now() - t0 > sliceMs) { if (signal && signal.aborted) throw new Error('区间求值已取消'); await yieldTo(); t0 = Date.now(); }
    }
  }
  return { range: true, agg: { sum: sum, count: count, min: count ? mn : 0, max: count ? mx : 0, nonEmpty: nonEmpty, product: product, len: (rHi - rLo + 1) * nCols }, rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
}
/* 大区间单聚合公式判定：单一 AGG(range) 且格数超阈值（无 live 命中）才走异步切分 */
const BIG_AGG_RE = /^\s*(SUM|AVERAGE|AVG|MAX|MIN|COUNT|COUNTA|COUNTBLANK|PRODUCT)\s*\(\s*\$?([A-Za-z]{1,3})\$?([0-9]+)\s*:\s*\$?([A-Za-z]{1,3})\$?([0-9]+)\s*\)\s*$/i;
function evalWindowIsBigAgg(fml, st) {
  const m = BIG_AGG_RE.exec(String(fml || '').replace(/^=/, ''));
  if (!m || !AGG_FN[m[1].toUpperCase()]) return false;
  const r1 = parseInt(m[3], 10) - 1, r2 = parseInt(m[5], 10) - 1;
  const c1 = colIndex(m[2]), c2 = colIndex(m[4]);
  const rLo = Math.min(r1, r2), rHi = Math.max(r1, r2), cLo = Math.min(c1, c2), cHi = Math.max(c2, c1);
  if (rLo < 0 || cLo < 0 || rHi >= MAXR || cHi >= MAXC) return false;
  const cells = (rHi - rLo + 1) * (cHi - cLo + 1);
  return cells > 4096 && st.live.size === 0;
}
async function evalWindowBigAggAsync(idx, st, opts) {
  const r = (idx / st.maxc) | 0, c = idx - r * st.maxc;
  const fml = st.readF(r, c);
  if (!fml) return;
  const m = BIG_AGG_RE.exec(String(fml).replace(/^=/, ''));
  const ref = m[2].toUpperCase() + m[3] + ':' + m[4].toUpperCase() + m[5];
  const outer = curRefs, refs = [];
  curRefs = refs;
  const outerAgg = evalAggName; evalAggName = m[1].toUpperCase();   /* 与 evalFormula 同口径的融合窗口 */
  let v = '', err = null;
  try {
    const res = await rangeValuesAsync(ref, {}, { yieldTo: (opts && opts.yieldTo) || defaultYieldToMain, signal: (opts && opts.signal) || null });
    v = FN[m[1].toUpperCase()]([res]);
  } catch (e) { v = ''; err = e.fnErr || '#ERROR!'; }
  evalAggName = outerAgg;
  curRefs = outer;
  st.writeV(r, c, v); st.writeErr(r, c, err);
  st.setWin(idx, recalcWin); st.setDone(idx, recalcWin);
  if (buildingSheet) {
    markDirtyKey(buildingSheet.name, r + '_' + c);
    setCellRefs(idx, refs, buildingSheet._ref, buildingSheet._dep);
  }
}
/* ===========================================================================
 * S3 计算层：依赖图 + 值缓存 + 拓扑增量求值
 * ---------------------------------------------------------------------------
 * 原实现有两个致命开销：
 *   1. cellValue() 对每个被引用公式格都递归重新 parse + 求值，同一个上游被多个下游
 *      引用时重复计算，链越深越慢；
 *   2. recalcAll() 固定对全部公式格扫 4 轮，任何一次单格编辑都付全表 4 轮代价
 *      （30 万公式格实测约 5.6 s）。
 * 这里替换为：
 *   · 依赖图：静态扫描公式 token 抽出引用格，建 _ref（该公式格引用了谁）与 _dep
 *     （谁引用了该格）；未使用分支的引用也一并登记，属保守依赖（只多算、不漏算）；
 *   · 值缓存：公式格把上次结果缓存在 ct.v / ct.err，引用格直读缓存 O(1)；
 *   · 拓扑增量：编辑一格只标脏「该格 + 依赖它的闭包」，按拓扑序一遍求值即收敛；
 *   · 循环引用：拓扑 DFS 检出回边，环内格沿用「不死循环」的统一占位值 0；
 *   · recalcAll() 退化为「显式全算入口」：全表重建图 + 拓扑一遍，供导入 / 粘贴 /
 *     填充 / 结构变更后兜底。
 * 依赖图挂在工作表对象上的 _ref / _dep，下划线前缀使其不进快照、也不进元数据。
 * =========================================================================== */
/* 旧版递归求值（legacyMode）仍以 "行_列" 字符串作栈键，保留解析助手；
   图模式（evalWindow / cellValue / 依赖图 / 求值窗口）已全部改用存储下标 idx。 */
function splitCellKey(k) { const i = k.indexOf('_'); return { r: parseInt(k.slice(0, i), 10), c: parseInt(k.slice(i + 1), 10) }; }
/* 图失效：任何「不经公式引擎直接改 cells.f」的路径（撤销 / 结构变更 / 批量导入）都要调用；
   下一次编辑或 recalcAll 会自动重建。 */
function invalidateGraph() { for (let i = 0; i < sheets.length; i++) { sheets[i]._ref = null; sheets[i]._dep = null; sheets[i]._volatile = null; } }
/* 重算窗口状态：recalcWin 每开一个窗口自增；写进单元格的 _win/_done（下划线前缀，
   不进快照也不进差分），_win = 已接管、_done = 已算完，两者不同即处于求值环上；
   curRefs 是当前求值格的引用收集器（求值顺带建图，免去二次扫描 token）；
   buildingSheet / pendingSet 只在窗口内有效。 */
let recalcWin = 0, curRefs = null, buildingSheet = null, pendingSet = null, legacyMode = false;
/* 旧版（环路兜底）求值的按轮记忆表：每轮清空，见 cellValue 的 legacyMode 分支。 */
const legacyMemo = new Map();
/* 增量维护某公式格的入边：先撤旧边、再建新边。refs 为数组（可能含重复，闭包侧用 seen 去重）。
   S4.2.2 起图的键统一是【存储下标 idx = r * maxc + c】而不是 "行_列" 字符串：
   全量重算里每一格都要按引用关系读写这张图，字符串键要先拼再按内容求哈希，
   30 万格就是几十万次无谓的字符串分配与哈希；下标是整数，等价但零分配。 */
function setCellRefs(idx, refs, ref, dep) {
  const old = ref.get(idx);
  if (old) for (let i = 0; i < old.length; i++) {
    const o = old[i];
    if (o && o.x) {
      /* 跨表边：从 CROSS_DEP 摘掉 */
      const si = sheetIndexOf(o.sheet);
      if (si >= 0) { const arr = CROSS_DEP.get(crossKey(si, refIndexOf(o.sheet, o.ref))); if (arr) { const j = arr.findIndex(function (d) { return d.sh === curSheet && d.idx === idx; }); if (j >= 0) arr.splice(j, 1); if (!arr.length) CROSS_DEP.delete(crossKey(si, refIndexOf(o.sheet, o.ref))); } }
    } else { const set = dep.get(o); if (set) { const j = set.indexOf(idx); if (j >= 0) set.splice(j, 1); if (!set.length) dep.delete(o); } }
  }
  for (let i = 0; i < refs.length; i++) {
    const rk = refs[i];
    if (rk && rk.x) {
      const si = sheetIndexOf(rk.sheet);
      if (si >= 0) {
        const key = crossKey(si, refIndexOf(rk.sheet, rk.ref));
        let arr = CROSS_DEP.get(key);
        if (!arr) { arr = []; CROSS_DEP.set(key, arr); }
        if (!arr.some(function (d) { return d.sh === curSheet && d.idx === idx; })) arr.push({ sh: curSheet, idx: idx });
      }
    } else { let arr = dep.get(rk); if (!arr) { arr = []; dep.set(rk, arr); } arr.push(idx); }
  }
  if (refs.length) ref.set(idx, refs); else ref.delete(idx);
}
/* 引用串 → 本表下标（仅单格形态；跨表边在登记时已解析成下标） */
function refIndexOf(sheetName, refStr) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(refStr);
  if (!m) return -1;
  const si = sheetIndexOf(sheetName);
  if (si < 0) return -1;
  const c = colIndex(m[1]), r = parseInt(m[2], 10) - 1;
  return r * sheets[si]._store.maxc + c;
}
/* 某格不再是公式：从图中摘掉它的全部入边 */
function removeCellRefs(idx, ref, dep) {
  const old = ref.get(idx);
  if (!old) return;
  for (let i = 0; i < old.length; i++) { const set = dep.get(old[i]); if (set) { const j = set.indexOf(idx); if (j >= 0) set.splice(j, 1); if (!set.length) dep.delete(old[i]); } }
  ref.delete(idx);
}
/* 把一个依赖格加入闭包集合（编码去重；跨表用 sh*1e7+idx） */
function addDependent(set, seen, queue, sh, idx) {
  if (sh === curSheet) {
    if (seen.has(idx)) return;
    seen.add(idx); set.add(idx); queue.push({ sh: sh, idx: idx });
    return;
  }
  const enc = (sh + 1) * 10000000 + idx;
  if (seen.has(enc)) return;
  seen.add(enc); set.add(enc); queue.push({ sh: sh, idx: idx });
}
/* 从起始下标沿 _dep 求「依赖它的公式格」闭包（BFS，含传递依赖） */
function closureOf(startIdxs, dep) {
  const seen = new Set(), out = [];
  for (let i = 0; i < startIdxs.length; i++) { const arr = dep.get(startIdxs[i]); if (arr) for (let j = 0; j < arr.length; j++) { const x = arr[j]; if (!seen.has(x)) { seen.add(x); out.push(x); } } }
  for (let i = 0; i < out.length; i++) { const arr = dep.get(out[i]); if (arr) for (let j = 0; j < arr.length; j++) { const x = arr[j]; if (!seen.has(x)) { seen.add(x); out.push(x); } } }
  return out;
}
/* 求值单个公式格并重建其入边。被引用到、且属于本窗口待算范围的公式格会由 cellValue
   就地递归（深度优先天然保证依赖先算），因此不需要显式拓扑排序；环上的格由 cellValue
   统一返回 0（沿用「不死循环」语义）。同一窗口内每格只求值一次。 */
/* W13：跨表依赖图：被引用表的 idx → 依赖它的公式格 [{sh, idx}]。
   与单表 _dep 并存：增量重算时先走本表 _dep，再查 CROSS_DEP 拼跨表闭包。 */
const CROSS_DEP = new Map();
function crossKey(sheetIdx, idx) { return (sheetIdx + 1) * 10000000 + idx; }
function sheetIndexOf(name) {
  for (let i = 0; i < sheets.length; i++) if (sheets[i].name === name) return i;
  return -1;
}
/* 跨表取值：工作表名 + 引用串。公式递归求值时临时摘掉 curRefs，
   避免把别的表的下标混进本表的依赖收集。 */
function xcellValue(sheetName, ref, stack) {
  const si = sheetIndexOf(sheetName);
  if (si < 0) throwErr('#REF!');
  const sh = sheets[si], st = sh._store;
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)(:\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(ref);
  if (!m) throwErr('#REF!');
  const c1 = colIndex(m[1]), r1 = parseInt(m[2], 10) - 1;
  const hasRange = !!m[3];
  const c2 = hasRange ? colIndex(m[4]) : c1, r2 = hasRange ? parseInt(m[5], 10) - 1 : r1;
  if (r1 < 0 || c1 < 0 || r2 < 0 || c2 < 0 || r1 >= MAXR || c1 >= MAXC || r2 >= MAXR || c2 >= MAXC) throwErr('#REF!');
  if (hasRange) {
    const rLo = Math.min(r1, r2), rHi = Math.max(r1, r2), cLo = Math.min(c1, c2), cHi = Math.max(c1, c2);
    const vals = [];
    for (let r = rLo; r <= rHi; r++) for (let c = cLo; c <= cHi; c++) {
      const lv = st.live.get(r * st.maxc + c);
      const f = st.readF(r, c) || (lv ? lv.f : '');
      if (f) {
        const outer = curRefs; curRefs = null;
        try { vals.push(evalFormula(String(f), null, { r: r, c: c }, tokenize(String(f)))); }
        catch (e) { vals.push(''); }
        curRefs = outer;
      } else {
        if (lv && lv.v !== undefined) { vals.push(lv.v); continue; }
        const bIdx = (r / STORE_BLK) | 0, i = r - bIdx * STORE_BLK;
        const blk = st.readBlock(c, bIdx);
        const tag = blk ? blk.tag[i] : 0;
        vals.push(tag === 1 ? (blk ? blk.num[i] : '') :
          tag === 2 ? (blk ? st.strTab[blk.vstr[i]] : '') : '');
      }
    }
    return { range: true, values: vals, rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
  }
  const idx1 = r1 * st.maxc + c1;
  const live1 = st.live.get(idx1);
  const f = st.readF(r1, c1) || (live1 ? live1.f : '');
  if (f) {
    const outer = curRefs; curRefs = null;
    try { return evalFormula(String(f), null, { r: r1, c: c1 }, tokenize(String(f))); }
    catch (e) { if (e && e.syntaxErr) throw e; return ''; }
    finally { curRefs = outer; }
  }
  if (live1 && live1.v !== undefined) return live1.v;
  const blk = st.readBlock(c1, (r1 / STORE_BLK) | 0);
  const bIdx = (r1 / STORE_BLK) | 0, i = r1 - bIdx * STORE_BLK;
  const tag = blk ? blk.tag[i] : 0;
  if (tag === 1) return blk ? blk.num[i] : '';
  if (tag === 2) return blk ? st.strTab[blk.vstr[i]] : '';
  return '';
}
function evalWindow(idx, st) {
  const r = (idx / st.maxc) | 0, c = idx - r * st.maxc;
  const fml = st.readF(r, c);
  if (!fml || st.winOf(idx) === recalcWin) return;
  st.setWin(idx, recalcWin);
  let src = String(fml).trim();
  if (src.charAt(0) === '=') src = src.slice(1);
  const toks = tokenize(src);
  const outer = curRefs, refs = [];
  curRefs = refs;
  try {
    /* 第 2 个参数是旧版递归求值的 stack，仅 legacyMode 会读它；
       图模式下一律为 null，省掉每格一个数组。 */
    st.writeV(r, c, evalFormula(src, null, { r: r, c: c }, toks)); st.writeErr(r, c, null);
  } catch (e) { st.writeV(r, c, ''); st.writeErr(r, c, e.fnErr || '#ERROR!'); }
  curRefs = outer;
  st.setDone(idx, recalcWin);
  /* 重算写回的是真实发生变化的格子，必须补记脏键，否则撤销看不到下游的连带变化。
     撤销的脏键仍按 "行_列" 字符串登记（那是它对外的契约），只在真正写回时才拼一次。
     易失函数单独登记，任何后续编辑都使其缓存失效，不能因依赖图为空而停在旧日期。 */
  if (buildingSheet) {
    markDirtyKey(buildingSheet.name, r + '_' + c);
    setCellRefs(idx, refs, buildingSheet._ref, buildingSheet._dep);
    if (/(^|[^A-Za-z_])(TODAY|NOW)\s*\(/i.test(fml)) buildingSheet._volatile.add(idx);
    else buildingSheet._volatile.delete(idx);
  }
}
/* 从一组起始键做增量重算（编辑路径用）。图失效时退化为一次全量自愈。 */
function recalcFrom(startKeys) {
  const s = CS();
  if (s._store.hasCold()) { recalcAll(); return; }
  if (!s._ref || !s._dep) { recalcAll(); return; }
  const starts = startKeys.slice();
  if (s._volatile) s._volatile.forEach(k => starts.push(k));
  const clo = closureOf(starts, s._dep);
  /* W13：跨表闭包。本表用裸下标，别的表用编码 key（sh*1e7+idx，本表下标 < 1e7 不撞）。 */
  const set = new Set(clo);
  const queue = [];
  for (let i = 0; i < starts.length; i++) queue.push({ sh: curSheet, idx: starts[i] });
  const seen = new Set(starts);
  while (queue.length) {
    const cur = queue.shift();
    const deps = cur.sh === curSheet ? closureOf([cur.idx], s._dep) : null;
    if (deps) for (let i = 0; i < deps.length; i++) { if (!seen.has(deps[i])) { seen.add(deps[i]); set.add(deps[i]); queue.push({ sh: curSheet, idx: deps[i] }); } }
    const arr = CROSS_DEP.get(crossKey(cur.sh, cur.idx));
    if (arr) for (let i = 0; i < arr.length; i++) { if (!seen.has(arr[i].idx)) { seen.add(arr[i].idx); set.add(crossKey(arr[i].sh, arr[i].idx)); queue.push({ sh: arr[i].sh, idx: arr[i].idx }); } }
  }
  for (let i = 0; i < starts.length; i++) set.add(starts[i]);
  if (!set.size) return;
  recalcWin++;
  pendingSet = set;                 /* 本窗口只重算这个闭包；窗口外引用直接读缓存 */
  buildingSheet = s;
  const st = s._store;
  set.forEach(function (k) {
    if (typeof k === "number" && k >= 10000000) {
      const sh = sheets[Math.floor(k / 10000000) - 1];
      const prevBS = buildingSheet; buildingSheet = sh;
      evalWindow(k % 10000000, sh._store);
      buildingSheet = prevBS;
    } else evalWindow(k, st);
  });
  set.forEach(function (k) { if (typeof k === "number" && k >= 10000000) set.delete(k); });
  buildingSheet = null;
  pendingSet = null;
  if (s._hasCycle) recalcAllLegacy();
}
function cellValue(r, c, stack) {
  if (r < 0 || c < 0 || r >= MAXR || c >= MAXC) return 0;
  /* 直读存储、不经 getCell：求值会扫过大量被引用格，若登记进脏集会让差分范围失控；
     若再走 cells 的对象视图，还会为整表物化出几十万个临时对象，失去 S2 的存储收益。 */
  const sh = buildingSheet || CS(), st = sh._store;
  const idx = r * st.maxc + c;                 /* 图与闭包共用这一个下标，不再拼字符串键 */
  const fml = st.readF(r, c);
  if (legacyMode) {
    if (!fml && !st.existsRC(r, c)) return '';
    if (fml) {
      const legacyKey = r + ',' + c;
      /* S6.30：按轮次记忆化。旧实现每次引用到公式格都**重新求值**（stack 只挡住
         同一条路径上的环），区间公式彼此重叠时求值树呈指数增长：
         20 个 SUM 区间公式的重算实测 3.6 s、24 个直接跑不完。
         记忆化后每个格每轮只算一次 → 线性。
         记忆表在每轮开始时清空，四轮收敛的语义不变。 */
      if (legacyMemo.has(legacyKey)) return legacyMemo.get(legacyKey);
      if ((stack || []).indexOf(legacyKey) >= 0) return 0;
      const v = evalFormula(fml, (stack || []).concat(legacyKey), { r: r, c: c });
      legacyMemo.set(legacyKey, v);
      return v;
    }
    return st.readV(r, c);
  }
  if (curRefs !== null) {
    curRefs.push(idx);   /* 顺带收集引用 → 建图（下标即键） */
    /* 窗口内、且属于待算范围的公式格若尚未求值，就地递归（深度优先保证依赖先算） */
    if (fml && st.winOf(idx) !== recalcWin && (pendingSet === null || pendingSet.has(idx))) evalWindow(idx, st);
  }
  if (!fml) return st.existsRC(r, c) ? st.readV(r, c) : '';
  /* 引用到正在求值、尚未算完的格 → 处于环上，统一返回 0（不死循环）；
     否则直读缓存值；缓存错误通过 throw 沿原异常通道传播，
     #ERROR! 属语法错误、不会被 IFERROR 捕获。 */
  if (st.winOf(idx) === recalcWin && st.doneOf(idx) !== recalcWin) {
    if (buildingSheet) buildingSheet._hasCycle = true;
    return 0;
  }
  const err = st.readErr(r, c);
  if (err) { const e = new Error(err); e.fnErr = err; if (err === '#ERROR!') e.syntaxErr = true; throw e; }
  return st.readV(r, c);
}
function evalFormula(text, stack, at, preToks) {
  let src = String(text).trim();
  if (src.charAt(0) === '=') src = src.slice(1);
  if (src === '') return '';
  /* preToks：调用方已用同一份原文做过词法分析时直接复用，避免每格两次 tokenize */
  const toks = preToks || tokenize(src);
  let p = 0;
  /* 仅 checkArgSyntax 内局部启用 dry 模式，复用同一套语法规则；正常求值恒为 false。 */
  let dry = false;
  function peek() { return toks[p]; }
  function eat(v) { const tk = toks[p]; if (tk && tk.t === 'op' && tk.v === v) { p++; return true; } return false; }
  function primary() {
    const tk = toks[p];
    if (!tk) syntaxError('表达式不完整');
    if (tk.t === 'num') { p++; return tk.v; }
    if (tk.t === 'str') { p++; return { str: tk.v }; }
    if (tk.t === 'ref' || tk.t === 'range' || tk.t === 'xcell') {
      p++;
      /* 先确认引用后的语法边界，再取值：避免 A600 2 之类残缺公式先抛 #REF!，
         随后被 IFERROR 当成普通求值错误吞掉。运算符、逗号和右括号是合法后继。 */
      const next = toks[p];
      if (next && (next.t !== 'op' || next.v === '(')) syntaxError('引用后存在多余内容');
      if (dry) return 0;
      if (tk.t === 'xcell') {
        if (dry) return 0;
        const xres = xcellValue(tk.sheet, tk.v, stack);
        /* 依赖登记：跨表引用记进全局 CROSS_DEP（键=被引用表的下标），
           本表 _ref 里记一个标记，撤销/重算据此找到跨表边 */
        if (curRefs !== null) curRefs.push({ x: 1, sheet: tk.sheet, ref: tk.v });
        return xres;
      }
      return tk.t === 'ref' ? refValue(tk.v, { stack: stack }) : rangeValues(tk.v, { stack: stack });
    }
    if (tk.t === 'name') {
      p++;
      if (peek() && peek().t === 'op' && peek().v === '(') {
        p++; const args = [];
        if (!(peek() && peek().t === 'op' && peek().v === ')')) {
          if (DEFERRED_FN[tk.v]) {
            /* 只扫描实参 token 区间，不在扫描阶段求值。该逻辑内联在冷分支里，
               避免普通公式为 deferredArgs() 额外创建一个闭包。 */
            do {
              const from = p;
              let depth = 0;
              while (p < toks.length) {
                const argTk = toks[p];
                if (argTk.t === 'op' && argTk.v === '(') depth++;
                else if (argTk.t === 'op' && argTk.v === ')') { if (depth === 0) break; depth--; }
                else if (argTk.t === 'op' && argTk.v === ',' && depth === 0) break;
                p++;
              }
              const to = p;
              const ref = to === from + 1 && (toks[from].t === 'ref' || toks[from].t === 'range') ? toks[from].v : null;
              args.push({
                ref: ref,
                empty: to === from,
                value: function () {
                  const saved = p;
                  p = from;
                  try {
                    const value = expr();
                    if (p !== to) syntaxError('函数参数存在多余内容');
                    return value;
                  } finally { p = saved; }
                }
              });
              checkArgSyntax(from, to);
              if (!eat(',')) break;
            } while (p < toks.length);
          } else {
            /* S6.44：求实参期间记住函数名，让区间取值知道是否要融合规约。
               嵌套调用靠「保存 / 恢复」保证内层不会污染外层。 */
            const savedAgg = evalAggName;
            evalAggName = tk.v;
            try { args.push(expr()); while (eat(',')) args.push(expr()); }
            finally { evalAggName = savedAgg; }
          }
        }
        if (!eat(')')) syntaxError('函数缺少右括号');
        if (dry) {
          checkDeferredArity(tk.v, args.length);
          for (let i = 0; i < args.length; i++) if (args[i] && args[i].empty) syntaxError('函数参数不能为空');
          return 0;
        }
        return callFn(tk.v, args, { stack: stack, at: at });
      }
      if (tk.v === 'TRUE') return 1;
      if (tk.v === 'FALSE') return 0;
      if (dry) return 0;
      const e = new Error('未定义名称'); e.fnErr = '#NAME?'; throw e;
    }
    if (tk.t === 'op' && tk.v === '(') { p++; const v = expr(); if (!eat(')')) syntaxError('括号不成对'); return v; }
    if (tk.t === 'op' && (tk.v === '-' || tk.v === '+')) { p++; const v = primary(); return tk.v === '-' ? -numOf(v) : numOf(v); }
    syntaxError('语法错误');
  }
  /* 复用当前解析器做局部 dry-run：不取值、不调用函数、不抛求值错误，
     只要求参数语法能够恰好消费到 to。游标和 dry 均在 finally 恢复。 */
  function checkArgSyntax(from, to) {
    if (to <= from) return;
    const savedP = p, savedDry = dry;
    p = from; dry = true;
    try {
      expr();
      if (p !== to) syntaxError('函数参数存在多余内容');
    } finally { p = savedP; dry = savedDry; }
  }
  function power() { let a = primary(); while (peek() && peek().t === 'op' && peek().v === '^') { p++; a = Math.pow(numOf(a), numOf(primary())); } return a; }
  /* 后缀百分号：50% → 0.5（Excel 语义） */
  function postfix() { let a = power(); while (peek() && peek().t === 'op' && peek().v === '%') { p++; a = numOf(a) / 100; } return a; }
  function mul() {
    let a = postfix();
    while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/')) {
      const o = peek().v; p++;
      const b = numOf(postfix());
      if (o === '/') { if (b === 0 && !dry) throwErr('#DIV/0!'); a = numOf(a) / b; }
      else a = numOf(a) * b;
    }
    return a;
  }
  function add() {
    let a = mul();
    while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const o = peek().v; p++; const b = numOf(mul());
      a = o === '+' ? numOf(a) + b : numOf(a) - b;
    }
    return a;
  }
  function cat() { let a = add(); while (peek() && peek().t === 'op' && peek().v === '&') { p++; a = strOf(a) + strOf(add()); } return a; }
  function expr() {
    let a = cat();
    const tk = peek();
    if (tk && tk.t === 'op' && ['<', '>', '<=', '>=', '<>', '='].indexOf(tk.v) >= 0) {
      const o = tk.v; p++; const b = cat();
      const cv = cmpVal(a, b);
      if (o === '<') a = cv < 0 ? 1 : 0; else if (o === '>') a = cv > 0 ? 1 : 0;
      else if (o === '<=') a = cv <= 0 ? 1 : 0; else if (o === '>=') a = cv >= 0 ? 1 : 0;
      else if (o === '<>') a = cv !== 0 ? 1 : 0; else a = cv === 0 ? 1 : 0;
    }
    return a;
  }
  const v = expr();
  if (p !== toks.length) syntaxError('公式末尾存在多余内容');
  if (v && v.range) return numOf(v.values[0]);
  if (v && v.str !== undefined) return v.str;
  return v;
}
/* 单元格公式计算与全表重算。引用边界在 refValue/rangeValues 实际执行时校验，
   未使用分支不做全局预检，也不再重复 tokenize。 */
/* 单元格公式计算：重建该格入边后求值。下游重算由调用方决定（增量走 recalcFrom，
   全量走 recalcAll）；这样 charts / 填充等批量路径外层的 recalcAll 仍能兜底。 */
function computeCell(r, c) {
  const s = CS(), st = s._store;
  /* S6.22：改用 readF 读公式，不再用 getCell——后者只是为了判断「有没有公式」，
     却会把该格**物化成 live 活对象**（粘贴一整片公式时，每个公式格都进 live）。
     readF 直接读列块，不物化。
     脏键登记照旧（旧实现由 getCell 顺带登记，这里显式补上）。 */
  const fml = st.readF(r, c);
  if (!fml) return;
  markDirtyKey(s.name, r + '_' + c);
  recalcFrom([r * st.maxc + c]);
}
/* 显式全量重算：重建整张表的依赖图，再按依赖深度优先一遍求值（替代原固定 4 轮全表扫）。
   仍只处理当前工作表，与原实现一致；每格只做一次词法分析，引用由求值顺带收集。 */
function recalcGraphAll() {
  const s = CS(), st = s._store;
  s._ref = new Map(); s._dep = new Map(); s._volatile = new Set(); s._hasCycle = false;
  recalcWin++;
  pendingSet = null;                /* 全量：窗口内所有公式格都要算 */
  buildingSheet = s;
  /* 窗口号自增就让上一轮的窗口状态整体失效（状态存在列块的 Uint32Array 上，初值 0
     表示「未被任何窗口接管」），因此不再需要清空一个 30 万条目的 Map。
     eachFormula 只挑公式格、不物化单元格对象，避免为 30 万格白造临时对象。 */
  st.eachFormula(function (r, c) { evalWindow(r * st.maxc + c, st); });
  buildingSheet = null;
}
/* S6.9 异步分片全量重算：与 recalcGraphAll 等价，但按时间预算切片让出主线程。
   实测 30 万公式格的同步 recalcAll() 独占主线程 1775 ms，是目前最长的一条阻塞。
   依赖求值仍在 evalWindow 内部递归完成（cellValue → evalWindow），
   因此切片边界不会破坏拓扑顺序：每次外层 evalWindow 调用都是自洽的。 */
/* 互证发现：并发两次异步重算会互相污染——后一轮把全局 buildingSheet 换掉后，
   前一轮继续求值时 evalWindow 记的是**后一轮那张表**的 _ref / _dep，
   于是前一轮的引用关系被记到了错误的表上（实测 A 表 300 条引用全进了 B 表的图）。
   详见下方 recalcAllAsync 的串行化说明。 */
async function recalcGraphAllAsync(opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const maxUnits = o.chunkUnits > 0 ? o.chunkUnits : 64;
  const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const s = CS(), st = s._store;
  s._ref = new Map(); s._dep = new Map(); s._volatile = new Set(); s._hasCycle = false;
  recalcWin++;
  pendingSet = null;
  buildingSheet = s;
  /* S6.47（B3）：大区间单聚合公式先收集、游标排干后按块切分异步求值，
     其余公式格仍走同步 evalWindow（区间格数 > 4096 且无 live 命中才切分） */
  const bigAggs = [];
  const cursor = st.eachFormulaCursor(function (r, c) {
    const idx = r * st.maxc + c;
    if (evalWindowIsBigAgg(st.readF(r, c), st)) bigAggs.push(idx); else evalWindow(idx, st);
  });
  let units = 0, sliceStart = Date.now();
  try {
    while (cursor.step()) {
      units++;
      if (units >= maxUnits || Date.now() - sliceStart >= sliceMs) {
        units = 0;
        if (onProgress) onProgress({ done: units, phase: 'recalc' });
        if (signal && signal.aborted) throw new Error('重算已取消');
        await yieldTo();
        sliceStart = Date.now();
      }
    }
    for (let i = 0; i < bigAggs.length; i++) {
      if (signal && signal.aborted) throw new Error('重算已取消');
      await evalWindowBigAggAsync(bigAggs[i], st, { yieldTo: yieldTo, signal: signal });
      units++;
      if (units >= maxUnits || Date.now() - sliceStart >= sliceMs) {
        units = 0;
        if (onProgress) onProgress({ done: units, phase: 'recalc' });
        await yieldTo();
        sliceStart = Date.now();
      }
    }
  } finally {
    /* 只有仍是最新的一轮才清理全局窗口状态 */
    buildingSheet = null; pendingSet = null;
  }
  /* 循环依赖仍走旧版 4 轮递归（同步、罕见路径），语义与 recalcAll 保持一致 */
  if (s._hasCycle) recalcAllLegacy();
  return { cancelled: false, superseded: false, cells: 0 };
}
/* 互证发现：并发两次异步重算会互相污染——计算层用**全局**窗口状态
   （buildingSheet / curRefs / pendingSet / recalcWin），两次重算重叠时后一轮
   会把 buildingSheet 换掉，前一轮继续求值就把引用记到了**错的表**上
   （实测 A 表 300 条引用全进了 B 表的依赖图，后续增量重算随之失真）。
   对照树用「世代号」让旧轮自我终止，但那样旧表的依赖图会停在半途
   （实测 A 表只记了 100/300 条），后续增量重算同样不可靠。
   这里改用**串行化**：重算排队，前一轮结束才跑下一轮——
   全局窗口状态因此始终独占，依赖图也必然完整。 */
let recalcChain = Promise.resolve();
/* 异步全量重算：冷块先预加载，再分片重算。 */
async function recalcAllAsync(opts) {
  const task = function () { return recalcAllAsyncInner(opts); };
  const p = recalcChain.then(task, task);
  recalcChain = p.then(function () {}, function () {});
  return p;
}
async function recalcAllAsyncInner(opts) {
  const s = CS();
  s._recalcPending = false;
  if (s._store.hasCold()) {
    /* 用独立字段，避免与同步 recalcAll 的 _recalcLoading 互相覆盖 */
    if (!s._recalcLoadingAsync) {
      s._recalcLoadingAsync = s._store.loadAll().then(function () { s._recalcLoadingAsync = null; },
        function (e) { s._recalcLoadingAsync = null; throw e; });
    }
    await s._recalcLoadingAsync;
    if (CS() !== s) { s._recalcPending = true; return; }
  }
  await recalcGraphAllAsync(opts);
}
/* 多工作表异步重算：与 recalcWorkbookAll 一样必须顺序逐表执行，
   不能并发污染 buildingSheet / curRefs 等全局窗口状态。 */
async function recalcWorkbookAllAsync(opts) {
  const original = curSheet;
  try {
    for (let i = 0; i < sheets.length; i++) {
      curSheet = i;
      await recalcAllAsync(opts);
      if (curSheet !== i) { curSheet = i; await recalcAllAsync(opts); }
    }
  } finally { curSheet = original; }
}
/* 循环依赖统一回退到旧版 4 轮递归求值，避免 DFS 入口顺序改变既有循环结果。
   仅检测到回边时走这里；普通 DAG 始终使用上面的单遍缓存路径。 */
function recalcAllLegacy() {
  const s = CS(), st = s._store, keys = [];
  st.eachFormula(function (r, c) { keys.push(r + '_' + c); }, true);
  legacyMode = true;
  try {
    for (let i = 0; i < 4; i++) {
      legacyMemo.clear();   /* 每轮重新求值：记忆只在轮内生效，四轮收敛语义不变 */
      keys.forEach(k => {
        const p = splitCellKey(k), r = p.r, c = p.c, fml = st.readF(r, c);
        if (!fml) return;
        try { st.writeV(r, c, evalFormula(fml, [r + ',' + c], { r: r, c: c })); st.writeErr(r, c, null); }
        catch (e) { st.writeV(r, c, ''); st.writeErr(r, c, e.fnErr || '#ERROR!'); }
        markDirtyKey(s.name, k);
      });
    }
  } finally { legacyMode = false; s._hasCycle = false; legacyMemo.clear(); }
}
function recalcPendingIfNeeded() {
  const s = CS();
  if (s._recalcPending) { s._recalcPending = false; return recalcAll(); }
  return null;
}
function recalcAll() {
  const s = CS();
  s._recalcPending = false;
  if (s._store.hasCold()) {
    if (!s._recalcLoading) {
      s._recalcLoading = s._store.loadAll().then(function () {
        s._recalcLoading = null;
        if (CS() === s) recalcAll();
        else s._recalcPending = true;
      }).catch(function (e) {
        s._recalcLoading = null;
        if (typeof window !== 'undefined' && window.RSLog) window.RSLog.error('Block 存储', e.message || e);
        throw e;
      });
    }
    return s._recalcLoading;
  }
  recalcGraphAll();
  if (s._hasCycle) recalcAllLegacy();
}
/* 多工作表导入后的统一重算：公式求值使用 buildingSheet/curRefs 等全局窗口状态，
   必须顺序逐表执行，不能 Promise.all 并发污染。每个 recalcAll 也负责自身冷块预加载。 */
async function recalcWorkbookAll() {
  const original = curSheet;
  try {
    for (let i = 0; i < sheets.length; i++) {
      curSheet = i;
      const pending = recalcAll();
      if (pending && typeof pending.then === 'function') await pending;
      /* 若等待期间用户切表，仍把本表该次导入重算完成，不让它停在旧缓存。 */
      if (curSheet !== i) { curSheet = i; recalcAll(); }
    }
  } finally { curSheet = original; }
}

/* 写入原始输入：以 = 开头视为公式。写入后立即增量重算「该格 + 依赖它的闭包」，
   不再要求调用方额外 recalcAll —— 这是单格编辑 ≤16ms 的关键。 */
function setCellInput(r, c, text) {
  /* S6.11：全表异步操作进行中时拒绝编辑（否则会被排序/写回覆盖） */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  /* S6.18：锁定格拒改——此前「锁定单元格」只往一个只写不读的表里塞键，
     实际既没锁住任何东西，又在全选时生成 3000 万个键（内存炸弹）。
     现在锁定以区域表示并且真正生效。 */
  /* W7 第二段：工作表保护开启后，锁定格一律拦截编辑（撤销走 unprotectSheet 输入密码）。
     allow 清单为 Excel 语义里的「允许动作」，本演示只实现编辑拦截一种，其余动作暂不区分。 */
  if (CS().protect && CS().protect.on && typeof isCellLocked === 'function' && isCellLocked(r, c)) {
    toast('工作表已保护：' + (CS().protect.pwd ? '该单元格受密码保护' : '该单元格已锁定') + '，请先撤销保护');
    return;
  }
  if (typeof isCellLocked === 'function' && isCellLocked(r, c)) { toast('该单元格已锁定，请先解锁'); return; }
  const s = CS();
  if (r >= MAXR && typeof ensureGridRows === 'function') ensureGridRows(r + 1, c + 1);
  const st = s._store;
  const ct = ensureCell(r, c);
  const idx = r * st.maxc + c, txt = String(text);
  if (txt.charAt(0) === '=') ct.f = txt;
  else { ct.f = ''; ct.err = null; ct.v = txt; if (s._ref && s._dep) removeCellRefs(idx, s._ref, s._dep); if (s._volatile) s._volatile.delete(idx); }
  recalcFrom([idx]);
}
