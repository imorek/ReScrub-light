/* ===========================================================================
 * 15-formulahelp.js —— 公式助手（函数自动补全 / 参数提示 / 鼠标拾取引用）
 * ---------------------------------------------------------------------------
 * 目标：把公式输入的提示与便捷程度向 WPS 表格靠齐，包含三块能力。
 *   一、函数说明表 FX_FN：函数名 → { c 分类, p 参数名数组, d 说明 }。
 *   二、输入提示
 *       · 编辑栏或单元格里输入 = 或函数名首字母时，弹出候选下拉，
 *         ↑ / ↓ 选择、Tab 或 Enter 补全、Esc 关闭，也可鼠标点选；
 *       · 补全后自动补上右括号，并把光标停在括号内；
 *       · 进入函数参数后改为显示参数提示气泡，当前参数高亮，
 *         额外输入一个多余的 ) 会自动跳过。
 *   三、鼠标拾取（编辑器拾取引用）
 *       · 正在编辑以 = 开头的公式时，鼠标点击单元格即插入 A1 形式的引用；
 *       · 按住拖动划选一片区域，插入 A1:B2 形式的区域引用；
 *       · 插入过程不中断编辑，可连续点选累加多个引用。
 * 对外提供：initFormulaHelp()（由 17-bootstrap.js 在 boot() 中调用），以及供
 *   06-interaction.js / 07-history.js 挂钩子的 fxHelpKey / fxHelpInput / fxHelpHide。
 * 依赖：01-core.js、03-model.js、04-render.js、06-interaction.js
 * =========================================================================== */
/* ------------------------- 函数说明表 ------------------------- */
const FX_FN = {
  SUM:         { c: '统计', p: ['数值1', '[数值2]'], d: '计算区域中所有数值的总和。' },
  AVERAGE:     { c: '统计', p: ['数值1', '[数值2]'], d: '返回数值的算术平均值。' },
  AVG:         { c: '统计', p: ['数值1', '[数值2]'], d: '返回数值的算术平均值（AVERAGE 的别名）。' },
  MAX:         { c: '统计', p: ['数值1', '[数值2]'], d: '返回一组数值中的最大值。' },
  MIN:         { c: '统计', p: ['数值1', '[数值2]'], d: '返回一组数值中的最小值。' },
  COUNT:       { c: '统计', p: ['值1', '[值2]'], d: '统计区域中包含数字的单元格个数。' },
  COUNTA:      { c: '统计', p: ['值1', '[值2]'], d: '统计区域中非空单元格的个数，文本也计入。' },
  COUNTBLANK:  { c: '统计', p: ['区域'], d: '统计区域中空白单元格的个数。' },
  PRODUCT:     { c: '统计', p: ['数值1', '[数值2]'], d: '返回所有数值相乘的积。' },
  SUMPRODUCT:  { c: '统计', p: ['区域1', '[区域2]'], d: '返回对应元素乘积之和。' },
  SUMIF:       { c: '统计', p: ['条件区域', '条件', '[求和区域]'], d: '对满足条件的单元格求和。' },
  COUNTIF:     { c: '统计', p: ['区域', '条件'], d: '统计满足条件的单元格个数。' },
  AVERAGEIF:   { c: '统计', p: ['条件区域', '条件', '[平均区域]'], d: '对满足条件的单元格求平均值。' },
  MEDIAN:      { c: '统计', p: ['数值1', '[数值2]'], d: '返回一组数值的中位数。' },
  LARGE:       { c: '统计', p: ['区域', 'k'], d: '返回数据集中第 k 个最大值。' },
  SMALL:       { c: '统计', p: ['区域', 'k'], d: '返回数据集中第 k 个最小值。' },
  RANK:        { c: '统计', p: ['数值', '区域', '[顺序]'], d: '返回某数值在数据集中的排位。' },
  STDEV:       { c: '统计', p: ['数值1', '[数值2]'], d: '估算样本的标准偏差。' },
  ABS:         { c: '数学与三角函数', p: ['数值'], d: '返回数值的绝对值。' },
  INT:         { c: '数学与三角函数', p: ['数值'], d: '将数值向下舍入为最接近的整数。' },
  ROUND:       { c: '数学与三角函数', p: ['数值', '位数'], d: '按指定小数位数对数值四舍五入。' },
  ROUNDUP:     { c: '数学与三角函数', p: ['数值', '位数'], d: '远离零方向按指定位数舍入。' },
  ROUNDDOWN:   { c: '数学与三角函数', p: ['数值', '位数'], d: '向零方向按指定位数舍入。' },
  MOD:         { c: '数学与三角函数', p: ['被除数', '除数'], d: '返回两数相除的余数。' },
  POWER:       { c: '数学与三角函数', p: ['底数', '指数'], d: '返回数字的乘幂结果。' },
  SQRT:        { c: '数学与三角函数', p: ['数值'], d: '返回数值的正平方根。' },
  SIGN:        { c: '数学与三角函数', p: ['数值'], d: '返回数字的符号（1、0 或 -1）。' },
  IF:          { c: '逻辑', p: ['条件', '成立时的值', '[不成立时的值]'], d: '条件成立返回一个值，不成立返回另一个值。' },
  AND:         { c: '逻辑', p: ['条件1', '[条件2]'], d: '所有参数都为真时返回 TRUE。' },
  OR:          { c: '逻辑', p: ['条件1', '[条件2]'], d: '任一参数为真即返回 TRUE。' },
  NOT:         { c: '逻辑', p: ['条件'], d: '对参数的逻辑值取反。' },
  IFERROR:     { c: '逻辑', p: ['值', '出错时的值'], d: '公式出错时返回指定值，否则返回公式结果。' },
  LEN:         { c: '文本', p: ['文本'], d: '返回文本字符串的字符个数。' },
  LEFT:        { c: '文本', p: ['文本', '[个数]'], d: '从文本左侧开始返回指定个数的字符。' },
  RIGHT:       { c: '文本', p: ['文本', '[个数]'], d: '从文本右侧开始返回指定个数的字符。' },
  MID:         { c: '文本', p: ['文本', '起始位置', '个数'], d: '从文本指定位置开始返回指定长度的字符。' },
  UPPER:       { c: '文本', p: ['文本'], d: '将文本转换为大写字母。' },
  LOWER:       { c: '文本', p: ['文本'], d: '将文本转换为小写字母。' },
  PROPER:      { c: '文本', p: ['文本'], d: '将文本中每个单词的首字母转换为大写。' },
  TRIM:        { c: '文本', p: ['文本'], d: '清除文本首尾空格，并压缩中间多余空格。' },
  CONCATENATE: { c: '文本', p: ['文本1', '[文本2]'], d: '将多个文本项合并为一个文本字符串。' },
  CONCAT:      { c: '文本', p: ['文本1', '[文本2]'], d: '将多个文本项合并为一个文本字符串。' },
  TEXTJOIN:    { c: '文本', p: ['分隔符', '忽略空单元格', '文本1', '[文本2]'], d: '使用分隔符连接多个文本。' },
  REPT:        { c: '文本', p: ['文本', '次数'], d: '按给定次数重复文本。' },
  SUBSTITUTE:  { c: '文本', p: ['文本', '原文本', '新文本', '[替换序号]'], d: '在文本中用新文本替换指定的旧文本。' },
  FIND:        { c: '文本', p: ['要查找的文本', '文本', '[起始位置]'], d: '返回一段文本在另一段文本中的起始位置。' },
  VALUE:       { c: '文本', p: ['文本'], d: '将文本形式的数字转换为数值。' },
  TEXT:        { c: '文本', p: ['数值', '格式代码'], d: '将数值转换为指定格式的文本。' },
  TODAY:       { c: '日期与时间', p: [], d: '返回当前日期。' },
  NOW:         { c: '日期与时间', p: [], d: '返回当前日期和时间。' },
  YEAR:        { c: '日期与时间', p: ['日期'], d: '返回日期对应的年份。' },
  MONTH:       { c: '日期与时间', p: ['日期'], d: '返回日期对应的月份。' },
  DAY:         { c: '日期与时间', p: ['日期'], d: '返回日期对应的日。' },
  DAYS:        { c: '日期与时间', p: ['结束日期', '起始日期'], d: '返回两个日期之间的天数。' },
  VLOOKUP:     { c: '查找与引用', p: ['查找值', '区域', '列序号', '[匹配方式]'], d: '在区域首列查找指定值，返回同行指定列的值。' },
  ROW:         { c: '查找与引用', p: ['[引用]'], d: '返回引用的行号。' },
  COLUMN:      { c: '查找与引用', p: ['[引用]'], d: '返回引用的列号。' },
  ROWS:        { c: '查找与引用', p: ['区域'], d: '返回引用区域中的行数。' },
  COLUMNS:     { c: '查找与引用', p: ['区域'], d: '返回引用区域中的列数。' },
  ISBLANK:     { c: '信息', p: ['值'], d: '判断单元格是否为空。' },
  ISNUMBER:    { c: '信息', p: ['值'], d: '判断值是否为数字。' },
  ISTEXT:      { c: '信息', p: ['值'], d: '判断值是否为文本。' },
  PV:          { c: '财务', p: ['利率', '期数', '每期金额', '[终值]', '[类型]'], d: '返回投资的现值。' },
  FV:          { c: '财务', p: ['利率', '期数', '每期金额', '[现值]', '[类型]'], d: '返回投资的未来值。' },
  NPV:         { c: '财务', p: ['利率', '数值1', '[数值2]'], d: '返回投资的净现值。' },
  IRR:         { c: '财务', p: ['现金流', '[猜测值]'], d: '返回内部收益率。' },
  PMT:         { c: '财务', p: ['利率', '期数', '现值', '[终值]', '[类型]'], d: '返回贷款的等额还款额。' },
  RATE:        { c: '财务', p: ['期数', '每期金额', '现值', '[终值]', '[类型]'], d: '返回年金的各期利率。' },
  DEC2BIN:     { c: '工程', p: ['数值', '[位数]'], d: '将十进制数转换为二进制数。' },
  BIN2DEC:     { c: '工程', p: ['二进制数'], d: '将二进制数转换为十进制数。' },
  HEX2DEC:     { c: '工程', p: ['十六进制数'], d: '将十六进制数转换为十进制数。' },
  DEC2HEX:     { c: '工程', p: ['数值', '[位数]'], d: '将十进制数转换为十六进制数。' }
};
/* 输入 = 时优先给出的常用函数（与最近使用过的函数合并去重） */
const FX_DEFAULT = ['SUM', 'AVERAGE', 'IF', 'COUNT', 'MAX', 'MIN', 'ROUND', 'VLOOKUP', 'TODAY', 'LEFT', 'COUNTA', 'NOW'];
const FX_RECENT = [];
/* ------------------------- 模块内状态 ------------------------- */
let fxBox = null, fxTip = null, fxCtx = null, fxPick = null;
/* 编辑栏内容是否被用户改动过（供 04-render.js 的 syncFxBar 判断要不要跳过覆盖） */
let fxBarDirty = false;
function fxEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function fxEditable(node) { return !!node && (node.id === 'fxInput' || (editing && node === editing.box)); }
function fxIsFormula(node) { return String(node && node.value || '').charAt(0) === '='; }
/* 编辑栏是否正被用户编辑（含单元格内就地编辑、鼠标拾取引用期间）：
   供 04-render.js 的 syncFxBar 判断是否跳过覆盖。
   注意要同时认「编辑栏 fxInput」和「单元格内编辑框 editbox」两种焦点，
   否则在单元格里输入公式时会被重绘覆盖掉。 */
function fxEditingBar() {
  const ae = document.activeElement;
  return ae === document.getElementById('fxInput') ||
    !!(typeof editing !== 'undefined' && editing && ae === editing.box);
}
function fxCaret(node) { return node && node.selectionStart != null ? node.selectionStart : String(node && node.value || '').length; }
function fxSetCaret(node, pos) {
  try { node.setSelectionRange(pos, pos); } catch (e) { /* 少数输入类型不支持选区 */ }
}
/* 光标前的一段标识符：可能是函数名，也可能是引用 */
function fxWordAt(text, pos) {
  let i = pos;
  while (i > 0 && /[A-Za-z0-9_]/.test(text.charAt(i - 1))) i--;
  return { word: text.slice(i, pos), start: i };
}
function fxPrevChar(text, pos) {
  let i = pos - 1;
  while (i >= 0 && text.charAt(i) === ' ') i--;
  return i >= 0 ? text.charAt(i) : '';
}
/* 找光标所在的最内层未闭合括号：返回 { name 函数名, arg 第几个参数 } */
function fxFnCtx(text, pos) {
  let depth = 0, commas = 0;
  for (let i = pos - 1; i >= 0; i--) {
    const ch = text.charAt(i);
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth > 0) { depth--; continue; }
      let j = i - 1, name = '';
      while (j >= 0 && /[A-Za-z0-9_]/.test(text.charAt(j))) { name = text.charAt(j) + name; j--; }
      if (!name) return null;
      return { name: name.toUpperCase(), arg: commas + 1, at: i };
    } else if (ch === ',' && depth === 0) commas++;
  }
  return null;
}
function fxMatch(word) {
  const up = String(word || '').toUpperCase();
  /* 仅在用户真正在敲函数名（字母开头）时才给候选：
     前缀匹配与 WPS 一致，也避免输入数字（如 =1+2 里的 2）误弹候选、
     导致回车被候选列表吞掉、公式提交不上去。 */
  if (!up || !/^[A-Z]/.test(up)) return [];
  return Object.keys(FX_FN).filter(function (n) { return n.indexOf(up) === 0; }).slice(0, 12);
}
function fxDefault() {
  const out = [];
  FX_RECENT.concat(FX_DEFAULT).forEach(function (n) { if (FX_FN[n] && out.indexOf(n) < 0) out.push(n); });
  return out.slice(0, 10);
}
/* ------------------------- 浮层 ------------------------- */
function fxEnsureDom() {
  if (fxBox && fxBox.parentNode) return;
  fxBox = el('div', 'fx-suggest hide');
  fxBox.id = 'fxSuggest';
  fxTip = el('div', 'fx-tip hide');
  fxTip.id = 'fxTip';
  document.body.appendChild(fxBox);
  document.body.appendChild(fxTip);
  fxBox.addEventListener('mousedown', function (e) {
    const it = e.target.closest ? e.target.closest('.fx-s-item') : null;
    if (!it || !fxCtx || fxCtx.mode !== 'list') return;
    e.preventDefault();
    fxApply(it.getAttribute('data-fn'));
  });
  fxBox.addEventListener('mousemove', function (e) {
    const it = e.target.closest ? e.target.closest('.fx-s-item') : null;
    if (!it || !fxCtx || fxCtx.mode !== 'list') return;
    const i = fxCtx.list.indexOf(it.getAttribute('data-fn'));
    if (i >= 0 && i !== fxCtx.idx) {
      fxCtx.idx = i;
      $$('.fx-s-item', fxBox).forEach(function (n, j) { n.classList.toggle('on', j === i); });
    }
  });
}
function fxPlace(node) {
  const r = node.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left, window.innerWidth - 460));
  const top = Math.max(8, r.bottom + 2);
  [fxBox, fxTip].forEach(function (b) {
    b.style.left = left + 'px';
    b.style.top = top + 'px';
  });
  fxBox.style.minWidth = Math.max(250, Math.min(430, r.width)) + 'px';
}
function fxHide() {
  fxCtx = null;
  if (fxBox) fxBox.classList.add('hide');
  if (fxTip) fxTip.classList.add('hide');
}
function fxShowList(node, names, w) {
  fxEnsureDom();
  fxCtx = { el: node, mode: 'list', list: names, idx: 0, at: w ? w.start : fxCaret(node) };
  fxBox.innerHTML = names.map(function (n, i) {
    const f = FX_FN[n] || { c: '', d: '' };
    return '<div class="fx-s-item' + (i === 0 ? ' on' : '') + '" data-fn="' + n + '">' +
      '<span class="nm">' + n + '</span><span class="ds">' + fxEsc(f.d) + '</span><span class="ct">' + fxEsc(f.c) + '</span></div>';
  }).join('');
  fxPlace(node);
  fxTip.classList.add('hide');
  fxBox.classList.remove('hide');
  fxBox.scrollTop = 0;
}
function fxShowTip(node, fn) {
  fxEnsureDom();
  const info = FX_FN[fn.name];
  fxCtx = { el: node, mode: 'tip', at: fxFnCtx(String(node.value || ''), fxCaret(node)).at };
  const args = info.p || [];
  let body = '';
  if (args.length) {
    body = args.map(function (a, i) {
      return '<span class="arg' + (i + 1 === fn.arg ? ' on' : '') + '">' + fxEsc(a) + '</span>';
    }).join(', ');
    if (fn.arg > args.length) body += ', <span class="arg on">参数' + fn.arg + '</span>';
  }
  fxTip.innerHTML = '<div class="fn">' + fn.name + '(' + body + (args.length ? ')' : ')</div>') +
    '<span class="ad">' + fxEsc(info.d) + '</span>';
  fxPlace(node);
  fxBox.classList.add('hide');
  fxTip.classList.remove('hide');
}
/* ------------------------- 提示更新与补全 ------------------------- */
function fxUpdate() {
  const ae = document.activeElement;
  /* 单元格内就地编辑时，把内容同步到编辑栏显示，保持与 WPS 一致 */
  if (typeof editing !== 'undefined' && editing && ae === editing.box) fxInput.value = editing.box.value;
  if (!fxEditable(ae) || !fxIsFormula(ae)) { fxHide(); return; }
  const text = String(ae.value || '');
  const pos = fxCaret(ae);
  const fn = fxFnCtx(text, pos);
  if (fn && FX_FN[fn.name]) { fxShowTip(ae, fn); return; }
  const w = fxWordAt(text, pos);
  if (w.word.length >= 1) {
    const c = fxMatch(w.word);
    if (c.length) { fxShowList(ae, c, w); return; }
    fxHide(); return;
  }
  if (fxPrevChar(text, pos) === '=') { fxShowList(ae, fxDefault(), w); return; }
  fxHide();
}
function fxMove(d) {
  if (!fxCtx || fxCtx.mode !== 'list') return;
  const n = fxCtx.list.length;
  fxCtx.idx = (fxCtx.idx + d + n) % n;
  $$('.fx-s-item', fxBox).forEach(function (el2, i) { el2.classList.toggle('on', i === fxCtx.idx); });
  const on = fxBox.querySelector('.fx-s-item.on');
  if (on) {
    if (on.offsetTop < fxBox.scrollTop) fxBox.scrollTop = on.offsetTop;
    else if (on.offsetTop + on.offsetHeight > fxBox.scrollTop + fxBox.clientHeight) fxBox.scrollTop = on.offsetTop + on.offsetHeight - fxBox.clientHeight;
  }
}
/* 编辑栏与单元格编辑框的双向镜像：在编辑栏编辑时同步到单元格，反之亦然。 */
function fxMirror() {
  if (typeof editing === 'undefined' || !editing) return;
  const ae = document.activeElement;
  if (ae === fxInput) editing.box.value = fxInput.value;
  else if (ae === editing.box) fxInput.value = editing.box.value;
}
function fxApply(name) {
  if (!fxCtx || fxCtx.mode !== 'list') return;
  const node = fxCtx.el;
  const text = String(node.value || '');
  const pos = fxCaret(node);
  const w = (fxCtx.at != null && fxCtx.at <= pos) ? { word: text.slice(fxCtx.at, pos), start: fxCtx.at } : fxWordAt(text, pos);
  const idx = FX_RECENT.indexOf(name);
  if (idx >= 0) FX_RECENT.splice(idx, 1);
  FX_RECENT.unshift(name);
  if (FX_RECENT.length > 8) FX_RECENT.pop();
  const close = text.charAt(pos) !== ')';
  const ins = name + '(' + (close ? ')' : '');
  node.value = text.slice(0, w.start) + ins + text.slice(pos);
  fxSetCaret(node, w.start + name.length + 1);
  fxMirror();
  fxHide();
  fxUpdate();
}
/* ------------------------- 供其它模块调用的钩子 ------------------------- */
function fxHelpKey(e) {
  const ae = document.activeElement;
  if (fxEditable(ae) && fxIsFormula(ae) && e.key === ')') {
    const v = String(ae.value || ''), p = fxCaret(ae);
    if (v.charAt(p) === ')') { e.preventDefault(); fxSetCaret(ae, p + 1); fxUpdate(); return true; }
  }
  if (!fxCtx || !fxEditable(ae)) return false;
  if (fxCtx.mode === 'list') {
    if (e.key === 'ArrowDown') { e.preventDefault(); fxMove(1); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); fxMove(-1); return true; }
    if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); fxApply(fxCtx.list[fxCtx.idx]); return true; }
    if (e.key === 'Escape') { e.preventDefault(); fxHide(); return true; }
  }
  /* 参数提示态不拦截 Esc，交回编辑逻辑做「取消本次编辑」，与 WPS 一致 */
  return false;
}
function fxHelpInput() { fxBarDirty = true; fxUpdate(); }
function fxHelpHide() { fxHide(); }
/* ------------------------- 鼠标拾取引用 ------------------------- */
function fxPickAvail() {
  const ae = document.activeElement;
  if (!fxEditable(ae) || !fxIsFormula(ae)) return null;
  return { el: ae, at: fxCaret(ae) };
}
function fxPickPreview() {
  if (!fxPick) return;
  const s = CS();
  s.sel = {
    r1: Math.min(fxPick.r, fxPick.r2), c1: Math.min(fxPick.c, fxPick.c2),
    r2: Math.max(fxPick.r, fxPick.r2), c2: Math.max(fxPick.c, fxPick.c2)
  };
  s.active = { r: fxPick.r, c: fxPick.c };
  renderGrid();
}
function fxPickDown(e) {
  if (e.button !== 0) return;
  const t = fxPickAvail();
  if (!t) return;
  const hit = hitFromEvent(e);
  const s = CS();
  /* 记下拾取前的选区，松手后还原：正在编辑的单元格不因拾取而跳走 */
  fxPick = {
    el: t.el, at: t.at, r: hit.r, c: hit.c, r2: hit.r, c2: hit.c,
    sel: { r1: s.sel.r1, c1: s.sel.c1, r2: s.sel.r2, c2: s.sel.c2 },
    active: { r: s.active.r, c: s.active.c }
  };
  e.preventDefault();
  e.stopPropagation();
  fxHide();
  fxPickPreview();
  document.addEventListener('mousemove', fxPickMove, true);
  document.addEventListener('mouseup', fxPickUp, true);
}
function fxPickMove(e) {
  if (!fxPick) return;
  const hit = hitFromEvent(e);
  fxPick.r2 = hit.r;
  fxPick.c2 = hit.c;
  fxPickPreview();
  e.preventDefault();
  e.stopPropagation();
}
function fxPickUp(e) {
  document.removeEventListener('mousemove', fxPickMove, true);
  document.removeEventListener('mouseup', fxPickUp, true);
  const p = fxPick;
  fxPick = null;
  if (!p) return;
  if (e && e.preventDefault) e.preventDefault();
  const r1 = Math.min(p.r, p.r2), c1 = Math.min(p.c, p.c2);
  const r2 = Math.max(p.r, p.r2), c2 = Math.max(p.c, p.c2);
  const ref = (r1 === r2 && c1 === c2) ? refOf(r1, c1) : refOf(r1, c1) + ':' + refOf(r2, c2);
  const node = p.el;
  const text = String(node.value || '');
  const at = Math.min(p.at, text.length);
  node.value = text.slice(0, at) + ref + text.slice(at);
  if (p.sel) { const s = CS(); s.sel = p.sel; if (p.active) s.active = p.active; }
  fxSetCaret(node, at + ref.length);
  fxMirror();
  renderGrid();
  if (document.activeElement !== node) { try { node.focus(); } catch (err) { /* 编辑器已关闭则忽略 */ } }
  fxUpdate();
  toast('已插入引用 ' + ref);
}
/* ------------------------- 初始化 ------------------------- */
function initFormulaHelp() {
  fxEnsureDom();
  fxInput.addEventListener('input', function () { fxUpdate(); });
  fxInput.addEventListener('focus', function () { fxUpdate(); });
  fxInput.addEventListener('blur', function () { setTimeout(fxHide, 0); });
  gcanvas.addEventListener('input', function (e) {
    if (editing && e.target === editing.box) fxUpdate();
  });
  gcanvas.addEventListener('mousedown', fxPickDown, true);
  document.addEventListener('mousedown', function (e) {
    if (fxBox && fxBox.contains(e.target)) return;
    if (fxTip && fxTip.contains(e.target)) return;
    if (e.target === document.activeElement) return;
    fxHide();
  }, true);
  document.addEventListener('keyup', function () {
    const ae = document.activeElement;
    if (ae && fxEditable(ae)) fxUpdate();
  });
  window.addEventListener('resize', fxHide);
  gscroll.addEventListener('scroll', fxHide, { passive: true });
}
