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
/* 只有这些函数接收 {value, ref} 延迟实参；其余函数仍收急切求值后的值。 */
const DEFERRED_FN = { IF: 1, IFERROR: 1, ROW: 1, COLUMN: 1 };
const FN = {
  SUM: a => toNums(a).reduce((x, y) => x + y, 0),
  AVERAGE: a => { const n = toNums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
  AVG: a => { const n = toNums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
  MAX: a => { const n = toNums(a); return n.length ? Math.max.apply(null, n) : 0; },
  MIN: a => { const n = toNums(a); return n.length ? Math.min.apply(null, n) : 0; },
  COUNT: a => toNums(a).length,
  COUNTA: a => toArr(a, true).length,
  COUNTBLANK: a => { const all = a[0] && a[0].range ? a[0].values.length : 0; return all - toArr(a, true).length; },
  PRODUCT: a => toNums(a).reduce((x, y) => x * y, 1),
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
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++)
      values.push(cellValue(r, c, ctx.stack || []));
  return { range: true, values: values, rows: Math.abs(r2 - r1) + 1, cols: Math.abs(c2 - c1) + 1 };
}
function cellValue(r, c, stack) {
  if (r < 0 || c < 0 || r >= MAXR || c >= MAXC) return 0;
  /* 直读 cells、不经 getCell：求值会扫过大量被引用格，若登记进脏集会让差分范围失控 */
  const ct = CS().cells[r + '_' + c];
  if (!ct) return '';
  /* 公式错误通过重新求值沿原异常通道传播，不在正常引用热路径上增加
     ct.err 分支或 throw 调用；ct.v 只是显示缓存，不能作为引用求值依据。 */
  if (ct.f) {
    const key = r + ',' + c;
    if ((stack || []).indexOf(key) >= 0) return 0;
    return evalFormula(ct.f, (stack || []).concat(key), { r: r, c: c });
  }
  return ct.v;
}
function evalFormula(text, stack, at) {
  let src = String(text).trim();
  if (src.charAt(0) === '=') src = src.slice(1);
  if (src === '') return '';
  const toks = tokenize(src);
  /* 全量重算最后一轮复用本次 tokenize 建依赖索引，不再为建图二次扫描。 */
  if (at && CS()._collectDeps) addDepsTokens(at.r, at.c, toks);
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
    if (tk.t === 'ref' || tk.t === 'range') {
      p++;
      /* 先确认引用后的语法边界，再取值：避免 A600 2 之类残缺公式先抛 #REF!，
         随后被 IFERROR 当成普通求值错误吞掉。运算符、逗号和右括号是合法后继。 */
      const next = toks[p];
      if (next && (next.t !== 'op' || next.v === '(')) syntaxError('引用后存在多余内容');
      if (dry) return 0;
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
          } else { args.push(expr()); while (eat(',')) args.push(expr()); }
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
function computeCell(r, c) {
  const ct = getCell(r, c);
  if (!ct || !ct.f) return;
  try {
    const v = evalFormula(ct.f, [r + ',' + c], { r: r, c: c });
    ct.v = v; ct.err = null;
  } catch (e) { ct.v = ''; ct.err = e.fnErr || '#ERROR!'; }
}
/* ======================================================================
   依赖图与增量重算（P3-S3）
   依赖登记使用公式 token，覆盖 IF/IFERROR 全部分支；只有求值保持惰性。
   批量直接改 cells 的旧代码通过 recalcAll() 后重建索引避免漂移。
   ====================================================================== */
const CALC_RANGE_MAX = 2000;
const calcDirty = new Set();
function calcRefBounds(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?([0-9]+)(?::\$?([A-Za-z]{1,3})\$?([0-9]+))?$/.exec(ref);
  if (!m) return null;
  return { r1: parseInt(m[2], 10) - 1, c1: colIndex(m[1]), r2: m[4] ? parseInt(m[4], 10) - 1 : parseInt(m[2], 10) - 1, c2: m[3] ? colIndex(m[3]) : colIndex(m[1]) };
}
function invalidateDeps() {
  const s = CS();
  s._depsReady = false; s._depsFull = false;
}
function addDepsTokens(r, c, toks) {
  const s = CS(), key = r + '_' + c, upstream = [];
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t === 'name' && (tk.v === 'TODAY' || tk.v === 'NOW')) s._volatile.add(key);
    if (tk.t !== 'ref' && tk.t !== 'range') continue;
    const b = calcRefBounds(tk.v);
    if (!b) continue;
    const r1 = Math.min(b.r1, b.r2), r2 = Math.max(b.r1, b.r2), c1 = Math.min(b.c1, b.c2), c2 = Math.max(b.c1, b.c2);
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > CALC_RANGE_MAX) { s._depsFull = true; continue; }
    for (let rr = r1; rr <= r2; rr++) for (let cc = c1; cc <= c2; cc++) {
      const up = rr + '_' + cc;
      if (upstream.indexOf(up) < 0) upstream.push(up);
    }
  }
  s._deps[key] = upstream;
  upstream.forEach(up => {
    if (!s._dependents[up]) s._dependents[up] = [];
    const down = s._dependents[up];
    if (down.indexOf(key) < 0) down.push(key);
  });
}
function addDepsFor(r, c) {
  const ct = CS().cells[r + '_' + c];
  if (ct && ct.f) addDepsTokens(r, c, tokenize(ct.f));
}
function removeDepsFor(r, c) {
  const s = CS(), key = r + '_' + c, old = s._deps[key];
  if (old) old.forEach(up => {
    const down = s._dependents[up];
    if (down) { const ix = down.indexOf(key); if (ix >= 0) down.splice(ix, 1); if (!down.length) delete s._dependents[up]; }
  });
  delete s._deps[key]; s._volatile.delete(key);
}
function rebuildDeps() {
  const s = CS();
  s._deps = Object.create(null); s._dependents = Object.create(null); s._volatile = new Set(); s._depsFull = false;
  for (const k in s.cells) {
    const ct = s.cells[k];
    if (!ct.f) continue;
    const p = k.split('_'); addDepsFor(+p[0], +p[1]);
  }
  s._depsReady = true;
}
function ensureDeps() { if (!CS()._depsReady) rebuildDeps(); }
function recalcDirty() {
  const s = CS();
  ensureDeps();
  if (!calcDirty.size && !s._volatile.size) return;
  if (s._depsFull) { recalcAll(); return; }
  const affected = new Set(calcDirty), queue = Array.from(calcDirty);
  for (let i = 0; i < queue.length; i++) {
    const down = s._dependents[queue[i]];
    if (!down) continue;
    down.forEach(k => { if (!affected.has(k)) { affected.add(k); queue.push(k); } });
  }
  s._volatile.forEach(k => { if (!affected.has(k)) { affected.add(k); queue.push(k); } });
  const indegree = new Map(), zero = [];
  affected.forEach(k => {
    let n = 0;
    const ups = s._deps[k];
    if (ups) ups.forEach(up => { if (affected.has(up)) n++; });
    indegree.set(k, n);
    if (!n) zero.push(k);
  });
  let done = 0;
  for (let i = 0; i < zero.length; i++) {
    const k = zero[i], p = k.split('_');
    computeCell(+p[0], +p[1]); done++;
    const down = s._dependents[k];
    if (!down) continue;
    down.forEach(d => {
      if (!affected.has(d)) return;
      const n = indegree.get(d) - 1;
      indegree.set(d, n);
      if (n === 0) zero.push(d);
    });
  }
  if (done !== affected.size) { recalcAll(); return; }  /* 循环依赖保留原有保护语义 */
  calcDirty.clear();
}
function recalcAll() {
  const s = CS();
  const keys = Object.keys(s.cells).filter(k => s.cells[k].f || s.cells[k].err);
  calcDirty.clear();
  s._deps = Object.create(null); s._dependents = Object.create(null); s._volatile = new Set(); s._depsFull = false;
  for (let i = 0; i < 4; i++) {
    s._collectDeps = i === 3;
    keys.forEach(k => { const p = k.split('_'); computeCell(+p[0], +p[1]); });
  }
  s._collectDeps = false; s._depsReady = true;
}
function setCellInput(r, c, text) {
  ensureDeps();
  removeDepsFor(r, c);
  const ct = ensureCell(r, c), key = r + '_' + c;
  calcDirty.add(key);
  const txt = String(text);
  if (txt.charAt(0) === '=') { ct.f = txt; addDepsFor(r, c); computeCell(r, c); }
  else { ct.f = ''; ct.err = null; ct.v = txt; }
}
