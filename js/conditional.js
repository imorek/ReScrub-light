/* ===========================================================================
 * conditional.js —— 条件格式（对齐 WPS 表格）
 * ---------------------------------------------------------------------------
 * 复刻 WPS 表格「条件格式」的全部能力：
 *   1. 突出显示单元格规则：大于 / 小于 / 介于 / 等于 / 文本包含 / 发生日期 / 重复值
 *   2. 项目选取规则：最大的 N 项 / 最小的 N 项 / 高于平均值 / 低于平均值
 *   3. 数据条：渐变填充 / 实心填充（按数值在区域内的比例占据单元格宽度）
 *   4. 色阶：三色刻度 / 双色刻度（按数值在区域内插值着色）
 *   5. 图标集：三色箭头 / 三色交通灯 / 三色旗 / 三符号 / 五色箭头 / 五象限评级
 *   6. 新建规则（自定义）、管理规则（查看 / 逐条删除 / 全部清除）、清除所选规则
 *   7. 规则带优先级顺序，随工作表数据保存，可撤销 / 重做
 * 渲染方式：renderGrid() 绘制完网格后回调 condPaint()，逐格套用命中的规则样式。
 * 依赖：core.js、model.js、render.js、history.js、menu.js、dialogs.js
 * =========================================================================== */
/* =======================================================================
   一、内置常量：格式预设 / 日期范围 / 图标集
   ======================================================================= */
const CF_PRESETS = [
  { id: 'p1', label: '浅红填充色深红色文本', col: '#9c0006', bg: '#ffc7ce' },
  { id: 'p2', label: '黄填充色深黄色文本', col: '#9c6500', bg: '#ffeb9c' },
  { id: 'p3', label: '绿填充色深绿色文本', col: '#006100', bg: '#c6efce' },
  { id: 'p4', label: '浅红色填充', col: '', bg: '#ffc7ce' },
  { id: 'p5', label: '红色文本', col: '#9c0006', bg: '' },
  { id: 'p6', label: '红色边框', col: '', bg: '', bd: '#ff0000' }
];
const CF_DATE_MODES = [
  ['today', '今天'], ['yesterday', '昨天'], ['tomorrow', '明天'],
  ['thisWeek', '本周'], ['lastWeek', '上周'], ['nextWeek', '下周'],
  ['thisMonth', '本月'], ['lastMonth', '上月'], ['nextMonth', '下月'],
  ['thisYear', '今年'], ['lastYear', '去年'], ['nextYear', '明年']
];
/* 图标集：chars / cols 均按「从高到低」排列 */
const CF_ICONSETS = [
  { id: 'arrows', label: '三色箭头', chars: ['▲', '●', '▼'], cols: ['#63be7b', '#ffc000', '#f8696b'] },
  { id: 'traffic', label: '三色交通灯', chars: ['●', '●', '●'], cols: ['#63be7b', '#ffc000', '#f8696b'] },
  { id: 'flags', label: '三色旗', chars: ['⚑', '⚐', '⚐'], cols: ['#63be7b', '#ffc000', '#f8696b'] },
  { id: 'symbols', label: '三符号', chars: ['✓', '!', '✗'], cols: ['#63be7b', '#ffc000', '#f8696b'] },
  { id: 'arrows5', label: '五色箭头', chars: ['▲', '▲', '●', '▼', '▼'], cols: ['#63be7b', '#9bd07a', '#ffc000', '#f9a35b', '#f8696b'] },
  { id: 'rating', label: '五象限评级', chars: ['◆', '◆', '◆', '◆', '◆'], cols: ['#63be7b', '#9bd07a', '#ffc000', '#f9a35b', '#f8696b'] }
];
/* =======================================================================
   二、取值与日期工具
   ======================================================================= */
function cfNumOf(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (v === null || v === undefined) return null;
  const str = String(v).trim();
  if (str === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(str)) return Number(str);
  return null;
}
function cfToDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000));
    return null;
  }
  const str = String(v).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(str);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(str);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return null;
}
function cfMatchDate(raw, mode) {
  const d = cfToDate(raw);
  if (!d) return false;
  const now = new Date(), day = 86400000;
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const wd = (now.getDay() + 6) % 7;                 /* 周一记 0 */
  const mondayThis = t0 - wd * day;
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime() - day;
  switch (mode) {
    case 'today': return x === t0;
    case 'yesterday': return x === t0 - day;
    case 'tomorrow': return x === t0 + day;
    case 'thisWeek': return x >= mondayThis && x < mondayThis + 7 * day;
    case 'lastWeek': return x >= mondayThis - 7 * day && x < mondayThis;
    case 'nextWeek': return x >= mondayThis + 7 * day && x < mondayThis + 14 * day;
    case 'thisMonth': return x >= monthStart && x <= monthEnd;
    case 'lastMonth': { const ls = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(); return x >= ls && x < monthStart; }
    case 'nextMonth': { const ns = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime(); return x >= ns && x < new Date(now.getFullYear(), now.getMonth() + 2, 1).getTime(); }
    case 'thisYear': return d.getFullYear() === now.getFullYear();
    case 'lastYear': return d.getFullYear() === now.getFullYear() - 1;
    case 'nextYear': return d.getFullYear() === now.getFullYear() + 1;
  }
  return false;
}
/* =======================================================================
   三、区域统计与条件匹配
   ======================================================================= */
function cfStats(rule) {
  const nums = [], map = {}, cs = CS().cells;
  let count = 0;
  for (let r = rule.r1; r <= rule.r2; r++) for (let c = rule.c1; c <= rule.c2; c++) {
    const ct = cs[r + '_' + c];
    if (!ct || ct.v === '' || ct.v === null || ct.v === undefined) continue;
    count++;
    const key = String(ct.v);
    map[key] = (map[key] || 0) + 1;
    const n = cfNumOf(ct.v);
    if (n != null) nums.push(n);
  }
  nums.sort(function (a, b) { return a - b; });
  const sum = nums.reduce(function (a, b) { return a + b; }, 0);
  return {
    nums: nums, map: map, count: count, cntNum: nums.length,
    min: nums.length ? nums[0] : 0, max: nums.length ? nums[nums.length - 1] : 0,
    avg: nums.length ? sum / nums.length : 0
  };
}
function cfTopHit(n, st, rule, isTop) {
  if (n == null || !st.nums.length) return false;
  let k = rule.rank || 10;
  if (rule.percent) k = Math.max(1, Math.round(st.nums.length * k / 100));
  k = Math.min(k, st.nums.length);
  const sorted = st.nums.slice().sort(function (a, b) { return isTop ? b - a : a - b; });
  const val = sorted[k - 1];
  return isTop ? n >= val : n <= val;
}
function cfMatch(rule, raw, st) {
  if (raw === '' || raw === null || raw === undefined) return false;
  const n = cfNumOf(raw);
  switch (rule.type) {
    case 'greater': return n != null && n > Number(rule.v1);
    case 'less': return n != null && n < Number(rule.v1);
    case 'between': {
      const a = Number(rule.v1), b = Number(rule.v2);
      const lo = Math.min(a, b), hi = Math.max(a, b);
      return n != null && n >= lo && n <= hi;
    }
    case 'equal': {
      const t = rule.v1, tn = cfNumOf(t);
      if (n != null && tn != null) return n === tn;
      return String(raw) === String(t);
    }
    case 'text': {
      const has = String(raw).indexOf(String(rule.v1)) >= 0;
      return rule.op === 'notContains' ? !has : has;
    }
    case 'date': return cfMatchDate(raw, rule.v1);
    case 'duplicate': return (st.map[String(raw)] || 0) > 1;
    case 'unique': return (st.map[String(raw)] || 0) === 1;
    case 'top': return cfTopHit(n, st, rule, true);
    case 'bottom': return cfTopHit(n, st, rule, false);
    case 'aboveAvg': return n != null && st.nums.length > 1 && n > st.avg;
    case 'belowAvg': return n != null && st.nums.length > 1 && n < st.avg;
    case 'dataBar': return n != null;
    case 'scale2': case 'scale3': return n != null;
    case 'iconSet': return n != null;
  }
  return false;
}
/* =======================================================================
   四、可视化计算（数据条 / 色阶 / 图标集）
   ======================================================================= */
function cfHex2rgb(h) {
  h = String(h).replace('#', '');
  if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function cfRgb2hex(r, g, b) {
  return '#' + [r, g, b].map(function (x) {
    const v = Math.max(0, Math.min(255, Math.round(x))).toString(16);
    return v.length < 2 ? '0' + v : v;
  }).join('');
}
function cfLerp(c1, c2, t) {
  const a = cfHex2rgb(c1), b = cfHex2rgb(c2);
  return cfRgb2hex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}
function cfScaleColor(rule, n, st) {
  const min = st.min, max = st.max;
  if (max === min || n == null) return rule.midColor || rule.maxColor || '#63be7b';
  const t = (n - min) / (max - min);
  if (rule.type === 'scale2') return cfLerp(rule.minColor || '#f8696b', rule.maxColor || '#63be7b', t);
  if (t <= 0.5) return cfLerp(rule.minColor || '#f8696b', rule.midColor || '#ffeb84', t / 0.5);
  return cfLerp(rule.midColor || '#ffeb84', rule.maxColor || '#63be7b', (t - 0.5) / 0.5);
}
function cfBarFor(rule, n, st) {
  const min = (rule.min != null) ? rule.min : st.min;
  const max = (rule.max != null) ? rule.max : st.max;
  let pct = (max === min || n == null) ? 1 : (n - min) / (max - min);
  pct = clamp(pct, 0.02, 1);
  return { pct: pct, color: rule.color || '#638ec6', grad: rule.grad !== false };
}
function cfIconFor(rule, n, st) {
  const set = CF_ICONSETS.filter(function (s) { return s.id === rule.style; })[0] || CF_ICONSETS[0];
  const k = set.chars.length;
  const min = st.min, max = st.max;
  let t = (max === min || n == null) ? 1 : (n - min) / (max - min);
  let idx = Math.floor((1 - t) * k);
  if (idx > k - 1) idx = k - 1;
  if (idx < 0) idx = 0;
  if (rule.reverse) idx = k - 1 - idx;
  return { ch: set.chars[idx], color: set.cols[idx] };
}
/* =======================================================================
   五、网格绘制钩子：把命中的规则套用到单元格 DOM
   ======================================================================= */
function applyCfFmt(node, fmt) {
  if (!fmt) return;
  if (fmt.col) node.style.color = fmt.col;
  if (fmt.bg) node.style.background = fmt.bg;
  if (fmt.b) node.style.fontWeight = '700';
  if (fmt.i) node.style.fontStyle = 'italic';
  if (fmt.u) node.style.textDecoration = 'underline';
  if (fmt.bd) node.style.boxShadow = 'inset 0 0 0 1px ' + fmt.bd;
}
function applyCfBar(node, spec) {
  let bar = node.querySelector('.cf-bar');
  if (!bar) { bar = document.createElement('div'); bar.className = 'cf-bar'; node.insertBefore(bar, node.firstChild); }
  bar.style.width = (spec.pct * 100).toFixed(1) + '%';
  bar.style.background = spec.grad ? ('linear-gradient(90deg,' + spec.color + '33,' + spec.color + ')') : spec.color;
}
function applyCfIcon(node, spec) {
  let ic = node.querySelector('.cf-icon');
  if (!ic) { ic = document.createElement('span'); ic.className = 'cf-icon'; node.insertBefore(ic, node.firstChild); }
  ic.textContent = spec.ch;
  ic.style.color = spec.color;
  if (!node.classList.contains('cf-has-icon')) node.classList.add('cf-has-icon');
}
function condPaint(c0, c1, r0, r1) {
  const s = CS(), conds = s.conds;
  if (!conds || !conds.length) return;
  const layer = document.getElementById('gridLayer');
  if (!layer) return;
  const rules = conds.slice().sort(function (a, b) { return (a.priority || 0) - (b.priority || 0); });
  rules.forEach(function (rule) { rule._st = cfStats(rule); });
  const nodes = layer.children;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || !node.classList || !node.classList.contains('cell')) continue;
    const rc = node.getAttribute('data-rc');
    if (!rc) continue;
    const p = rc.split('_'), r = +p[0], c = +p[1];
    const ct = getCell(r, c);
    const raw = ct ? ct.v : '';
    let fmtSpec = null, barSpec = null, scaleSpec = null, iconSpec = null;
    let fmtDone = false, barDone = false, scaleDone = false, iconDone = false;
    for (let j = 0; j < rules.length; j++) {
      const rule = rules[j];
      if (r < rule.r1 || r > rule.r2 || c < rule.c1 || c > rule.c2) continue;
      if (!cfMatch(rule, raw, rule._st)) continue;
      if (rule.type === 'dataBar') {
        if (!barDone) { barSpec = cfBarFor(rule, cfNumOf(raw), rule._st); barDone = true; }
      } else if (rule.type === 'scale2' || rule.type === 'scale3') {
        if (!scaleDone) { scaleSpec = cfScaleColor(rule, cfNumOf(raw), rule._st); scaleDone = true; }
      } else if (rule.type === 'iconSet') {
        if (!iconDone) { iconSpec = cfIconFor(rule, cfNumOf(raw), rule._st); iconDone = true; }
      } else if (!fmtDone) {
        fmtSpec = rule.fmt || {}; fmtDone = true;
      }
    }
    if (fmtSpec) applyCfFmt(node, fmtSpec);
    if (scaleSpec) node.style.background = scaleSpec;
    if (barSpec) applyCfBar(node, barSpec);
    if (iconSpec) applyCfIcon(node, iconSpec);
  }
}
/* =======================================================================
   六、规则的增删与清除
   ======================================================================= */
function cfRangeHasNumber(ns) {
  const cs = CS().cells;
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = cs[r + '_' + c];
    if (ct && cfNumOf(ct.v) != null) return true;
  }
  return false;
}
function cfAddRule(rule) {
  const s = CS();
  pushUndo();
  s.conds = s.conds || [];
  rule.priority = s.conds.reduce(function (m, r) { return Math.max(m, r.priority || 0); }, 0) + 1;
  s.conds.push(rule);
  renderGrid();
  toast('已添加条件格式规则：' + cfDescribe(rule));
}
function cfQuick(type, extra) {
  const ns = normSel();
  if ((type === 'dataBar' || type === 'scale2' || type === 'scale3' || type === 'aboveAvg' || type === 'belowAvg') && !cfRangeHasNumber(ns)) {
    toast('所选区域中没有可用于比较的数值');
    return;
  }
  const rule = { r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2, type: type };
  if (extra) Object.assign(rule, extra);
  cfAddRule(rule);
}
function cfClearSel() {
  const ns = normSel(), s = CS();
  const cur = s.conds || [];
  const keep = cur.filter(function (rule) {
    return !(rule.r1 <= ns.r2 && rule.r2 >= ns.r1 && rule.c1 <= ns.c2 && rule.c2 >= ns.c1);
  });
  if (keep.length === cur.length) { toast('所选区域没有条件格式规则'); return; }
  pushUndo();
  s.conds = keep;
  renderGrid();
  toast('已清除所选单元格的条件格式规则');
}
function cfDescribe(rule) {
  const T = {
    greater: function () { return '单元格值大于 ' + rule.v1; },
    less: function () { return '单元格值小于 ' + rule.v1; },
    between: function () { return '单元格值介于 ' + rule.v1 + ' 和 ' + rule.v2 + ' 之间'; },
    equal: function () { return '单元格值等于 ' + rule.v1; },
    text: function () { return '文本' + (rule.op === 'notContains' ? '不包含' : '包含') + '「' + rule.v1 + '」'; },
    date: function () { const m = CF_DATE_MODES.filter(function (x) { return x[0] === rule.v1; })[0]; return '发生日期为' + (m ? m[1] : rule.v1); },
    duplicate: function () { return '重复值'; },
    unique: function () { return '唯一值'; },
    top: function () { return rule.percent ? ('排名前 ' + rule.rank + '%') : ('最大的 ' + rule.rank + ' 项'); },
    bottom: function () { return rule.percent ? ('排名后 ' + rule.rank + '%') : ('最小的 ' + rule.rank + ' 项'); },
    aboveAvg: function () { return '高于平均值'; },
    belowAvg: function () { return '低于平均值'; },
    dataBar: function () { return '数据条（' + (rule.grad !== false ? '渐变填充' : '实心填充') + '）'; },
    scale2: function () { return '双色刻度色阶'; },
    scale3: function () { return '三色刻度色阶'; },
    iconSet: function () { const st = CF_ICONSETS.filter(function (x) { return x.id === rule.style; })[0]; return '图标集（' + (st ? st.label : '三色箭头') + '）'; },
    formula: function () { return '公式：' + (rule.formula || ''); }
  };
  return (T[rule.type] || function () { return rule.type; })();
}
/* =======================================================================
   七、对话框（参数设置 / 图标集 / 新建规则 / 管理规则）
   ======================================================================= */
function cfFmtSelectHTML(id) {
  return '<select class="sel" id="' + id + '">' +
    CF_PRESETS.map(function (p) { return '<option value="' + p.id + '">' + p.label + '</option>'; }).join('') +
    '<option value="__custom">自定义格式…</option></select>';
}
function cfFmtRowHTML() {
  return '<div class="frow"><label>设置为</label>' + cfFmtSelectHTML('cfFmt') + '</div>' +
    '<div class="frow" id="cfCustomRow" style="display:none"><label>自定义</label>' +
    '<span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
    '<input type="color" id="cfCol" value="#9c0006"><span class="hint">字体</span>' +
    '<input type="color" id="cfBg" value="#ffc7ce"><span class="hint">填充</span></span></div>';
}
function cfFmtOnOpen(dlg) {
  const sel = dlg.querySelector('#cfFmt'), row = dlg.querySelector('#cfCustomRow');
  if (!sel || !row) return;
  const upd = function () { row.style.display = (sel.value === '__custom') ? 'flex' : 'none'; };
  sel.onchange = upd;
  upd();
}
function cfReadFmt(dlg) {
  const v = dlg.querySelector('#cfFmt').value;
  if (v === '__custom') {
    return { col: dlg.querySelector('#cfCol').value, bg: dlg.querySelector('#cfBg').value };
  }
  const p = CF_PRESETS.filter(function (x) { return x.id === v; })[0] || CF_PRESETS[0];
  return { col: p.col, bg: p.bg, bd: p.bd };
}
function cfRuleBody(kind) {
  let p = '';
  if (kind === 'greater' || kind === 'less' || kind === 'equal') {
    p = '<div class="frow"><label>值</label><input class="inp" id="cfV1" placeholder="请输入用于比较的值"></div>';
  } else if (kind === 'between') {
    p = '<div class="frow"><label>区间</label><span style="display:flex;gap:8px;align-items:center">' +
      '不小于 <input class="inp" id="cfV1" style="width:110px" placeholder="下限">' +
      '不大于 <input class="inp" id="cfV2" style="width:110px" placeholder="上限"></span></div>';
  } else if (kind === 'text') {
    p = '<div class="frow"><label>文本内容</label><input class="inp" id="cfV1" placeholder="如 北京"></div>' +
      '<div class="frow"><label>匹配方式</label><select class="sel" id="cfOp">' +
      '<option value="contains">包含</option><option value="notContains">不包含</option></select></div>';
  } else if (kind === 'date') {
    p = '<div class="frow"><label>发生日期</label><select class="sel" id="cfV1">' +
      CF_DATE_MODES.map(function (m) { return '<option value="' + m[0] + '">' + m[1] + '</option>'; }).join('') + '</select></div>';
  } else if (kind === 'dup') {
    p = '<div class="frow"><label>条件</label><select class="sel" id="cfV1">' +
      '<option value="duplicate">重复值</option><option value="unique">唯一值</option></select></div>';
  }
  return p + cfFmtRowHTML() + '<div class="hint">规则作用于当前选中区域，条件成立的单元格将按所选格式显示。</div>';
}
function cfCommitRule(kind, dlg) {
  const ns = normSel();
  const rule = { r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2, type: kind };
  if (kind === 'greater' || kind === 'less' || kind === 'equal') {
    const v = dlg.querySelector('#cfV1').value.trim();
    if (v === '') { toast('请输入用于比较的值'); return false; }
    rule.v1 = v;
  } else if (kind === 'between') {
    const a = dlg.querySelector('#cfV1').value.trim(), b = dlg.querySelector('#cfV2').value.trim();
    if (a === '' || b === '') { toast('请输入区间的下限和上限'); return false; }
    rule.v1 = a; rule.v2 = b;
  } else if (kind === 'text') {
    const t = dlg.querySelector('#cfV1').value.trim();
    if (t === '') { toast('请输入要匹配的文本'); return false; }
    rule.v1 = t; rule.op = dlg.querySelector('#cfOp').value;
  } else if (kind === 'date') {
    rule.v1 = dlg.querySelector('#cfV1').value;
  } else if (kind === 'dup') {
    rule.type = dlg.querySelector('#cfV1').value;
  }
  rule.fmt = cfReadFmt(dlg);
  cfAddRule(rule);
  return true;
}
function cfMakeRuleDialog(kind, title) {
  return {
    title: title, width: 470,
    body: function () { return cfRuleBody(kind); },
    onOpen: cfFmtOnOpen,
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) { return cfCommitRule(kind, dlg); } }]
  };
}
function cfMakeTopDialog(isTop) {
  return {
    title: isTop ? '10 个最大的项' : '10 个最小的项', width: 460,
    body: function () {
      return '<div class="frow"><label>' + (isTop ? '最大' : '最小') + '数量</label>' +
        '<span style="display:flex;gap:8px;align-items:center"><input class="inp" id="cfRank" style="width:80px" value="10">' +
        '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="cfPct">百分比(%)</label></span></div>' +
        cfFmtRowHTML() +
        '<div class="hint">按区域内的数值排名，对' + (isTop ? '排名靠前' : '排名靠后') + '的单元格应用所选格式。</div>';
    },
    onOpen: cfFmtOnOpen,
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) {
      const ns = normSel();
      const rank = parseInt(dlg.querySelector('#cfRank').value, 10);
      if (!rank || rank <= 0) { toast('请输入有效的数量'); return false; }
      const rule = { r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2, type: isTop ? 'top' : 'bottom', rank: rank, percent: dlg.querySelector('#cfPct').checked };
      rule.fmt = cfReadFmt(dlg);
      cfAddRule(rule);
      return true;
    } }]
  };
}
function cfFmtPreviewCSS(rule) {
  const f = rule.fmt || {};
  let css = 'display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:18px;border-radius:3px;font-size:11px;padding:0 5px;';
  if (f.bg) css += 'background:' + f.bg + ';';
  if (f.col) css += 'color:' + f.col + ';';
  if (f.bd) css += 'box-shadow:inset 0 0 0 1px ' + f.bd + ';';
  if (!f.bg && !f.col && !f.bd) css += 'background:#eef2f7;color:#8a97a8;';
  return css;
}
function cfRenderManager(dlg) {
  const list = dlg.querySelector('#cfMgrList'), hint = dlg.querySelector('#cfMgrHint');
  const s = CS(), conds = s.conds || [];
  const clr = dlg.querySelector('#cfMgrClear');
  if (!conds.length) {
    list.innerHTML = '<div class="hint" style="padding:22px;text-align:center">当前工作表中没有条件格式规则。</div>';
    if (hint) hint.textContent = '';
    if (clr) clr.disabled = true;
    return;
  }
  if (hint) hint.textContent = '共 ' + conds.length + ' 条规则，按优先级从上到下排列。';
  if (clr) clr.disabled = false;
  list.innerHTML = conds.map(function (rule, i) {
    const rng = refOf(rule.r1, rule.c1) + ((rule.r1 === rule.r2 && rule.c1 === rule.c2) ? '' : ':' + refOf(rule.r2, rule.c2));
    return '<div class="cf-mgrrow">' +
      '<span class="cf-mgrpri">' + (i + 1) + '</span>' +
      '<span class="cf-mgrrange">' + rng + '</span>' +
      '<span class="cf-mgrdesc">' + esc(cfDescribe(rule)) + '</span>' +
      '<span class="cf-mgrfmt" style="' + cfFmtPreviewCSS(rule) + '">Aa</span>' +
      '<button class="cf-mgrdel" data-del="' + i + '" title="删除该规则">' + ico('close', 12) + '</button>' +
      '</div>';
  }).join('');
  list.querySelectorAll('[data-del]').forEach(function (b) {
    b.onclick = function () {
      const idx = +b.getAttribute('data-del');
      pushUndo();
      s.conds.splice(idx, 1);
      renderGrid();
      cfRenderManager(dlg);
      toast('已删除条件格式规则');
    };
  });
  if (clr) clr.onclick = function () {
    if (!(s.conds || []).length) return;
    pushUndo();
    s.conds = [];
    renderGrid();
    cfRenderManager(dlg);
    toast('已清除全部条件格式规则');
  };
}
function cfKindFields(k) {
  if (k === 'cell') {
    return '<div class="frow"><label>条件</label><span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
      '<select class="sel" id="cfCellOp" style="width:110px">' +
      '<option value="greater">大于</option><option value="less">小于</option><option value="between">介于</option>' +
      '<option value="equal">等于</option><option value="text">文本包含</option></select>' +
      '<input class="inp" id="cfCV1" style="width:96px" placeholder="值">' +
      '<input class="inp" id="cfCV2" style="width:96px" placeholder="上限（介于）"></span></div>';
  }
  if (k === 'rank') {
    return '<div class="frow"><label>排名</label><span style="display:flex;gap:8px;align-items:center">' +
      '<select class="sel" id="cfRankDir" style="width:110px"><option value="top">最大的</option><option value="bottom">最小的</option></select>' +
      '<input class="inp" id="cfRankN" style="width:70px" value="10">' +
      '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="cfRankPct">百分比(%)</label></span></div>';
  }
  if (k === 'avg') {
    return '<div class="frow"><label>平均值</label><select class="sel" id="cfAvgDir">' +
      '<option value="aboveAvg">高于平均值</option><option value="belowAvg">低于平均值</option></select></div>';
  }
  if (k === 'dup') {
    return '<div class="frow"><label>条件</label><select class="sel" id="cfDupV">' +
      '<option value="duplicate">重复值</option><option value="unique">唯一值</option></select></div>';
  }
  if (k === 'bar') {
    return '<div class="frow"><label>数据条</label><select class="sel" id="cfBarStyle">' +
      '<option value="1">渐变填充</option><option value="0">实心填充</option></select></div>';
  }
  if (k === 'scale3') {
    return '<div class="hint" style="padding:4px 0">将按区域内的最小值、中间值、最大值自动生成三色刻度（红 - 黄 - 绿）。</div>';
  }
  if (k === 'icon') {
    return '<div class="frow"><label>图标样式</label><select class="sel" id="cfIconStyle2">' +
      CF_ICONSETS.map(function (s) { return '<option value="' + s.id + '">' + s.label + '</option>'; }).join('') + '</select></div>';
  }
  return '';
}
function cfCommitNew(k, dlg) {
  const ns = normSel();
  const base = { r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2 };
  if (k === 'cell') {
    const op = dlg.querySelector('#cfCellOp').value;
    const v1 = dlg.querySelector('#cfCV1').value.trim();
    if (v1 === '') { toast('请输入用于比较的值'); return false; }
    base.type = op; base.v1 = v1;
    if (op === 'between') {
      const v2 = dlg.querySelector('#cfCV2').value.trim();
      if (v2 === '') { toast('请输入区间上限'); return false; }
      base.v2 = v2;
    }
    if (op === 'text') base.op = 'contains';
    base.fmt = cfReadFmt(dlg);
  } else if (k === 'rank') {
    const n = parseInt(dlg.querySelector('#cfRankN').value, 10);
    if (!n || n <= 0) { toast('请输入有效的排名数量'); return false; }
    base.type = dlg.querySelector('#cfRankDir').value;
    base.rank = n;
    base.percent = dlg.querySelector('#cfRankPct').checked;
    base.fmt = cfReadFmt(dlg);
  } else if (k === 'avg') {
    base.type = dlg.querySelector('#cfAvgDir').value;
    base.fmt = cfReadFmt(dlg);
  } else if (k === 'dup') {
    base.type = dlg.querySelector('#cfDupV').value;
    base.fmt = cfReadFmt(dlg);
  } else if (k === 'bar') {
    base.type = 'dataBar'; base.grad = dlg.querySelector('#cfBarStyle').value === '1';
  } else if (k === 'scale3') {
    base.type = 'scale3';
  } else if (k === 'icon') {
    base.type = 'iconSet'; base.style = dlg.querySelector('#cfIconStyle2').value;
  }
  cfAddRule(base);
  return true;
}
Object.assign(DIALOGS, {
  cfGreaterDlg: cfMakeRuleDialog('greater', '大于'),
  cfLessDlg: cfMakeRuleDialog('less', '小于'),
  cfBetweenDlg: cfMakeRuleDialog('between', '介于'),
  cfEqualDlg: cfMakeRuleDialog('equal', '等于'),
  cfTextDlg: cfMakeRuleDialog('text', '文本包含'),
  cfDateDlg: cfMakeRuleDialog('date', '发生日期'),
  cfDupDlg: cfMakeRuleDialog('dup', '重复值'),
  cfTopDlg: cfMakeTopDialog(true),
  cfBottomDlg: cfMakeTopDialog(false),
  cfIconDlg: {
    title: '图标集', width: 460,
    body: function () {
      return '<div class="frow"><label>图标样式</label><select class="sel" id="cfIconStyle">' +
        CF_ICONSETS.map(function (s) { return '<option value="' + s.id + '">' + s.label + '</option>'; }).join('') + '</select></div>' +
        '<div class="frow"><label>图标预览</label><span id="cfIconPrev"></span></div>' +
        '<div class="frow"><label>选项</label><label style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="cfIconRev">反转图标次序</label></div>' +
        '<div class="hint">图标按单元格数值在所选区域内的相对大小自动分配，可与其它规则叠加显示。</div>';
    },
    onOpen: function (dlg) {
      const sel = dlg.querySelector('#cfIconStyle'), prev = dlg.querySelector('#cfIconPrev');
      const upd = function () {
        const set = CF_ICONSETS.filter(function (s) { return s.id === sel.value; })[0] || CF_ICONSETS[0];
        prev.innerHTML = set.chars.map(function (ch, i) {
          return '<span style="color:' + set.cols[i] + ';font-size:16px;margin-right:7px">' + ch + '</span>';
        }).join('');
      };
      sel.onchange = upd;
      upd();
    },
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) {
      const ns = normSel();
      cfAddRule({ r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2, type: 'iconSet', style: dlg.querySelector('#cfIconStyle').value, reverse: dlg.querySelector('#cfIconRev').checked });
      return true;
    } }]
  },
  condFmtDlg: {
    title: '新建格式规则', width: 530,
    body: function () {
      return '<div class="frow"><label>规则类型</label><select class="sel" id="cfKind">' +
        '<option value="cell">只为包含以下内容的单元格设置格式</option>' +
        '<option value="rank">仅对排名靠前或靠后的数值设置格式</option>' +
        '<option value="avg">仅对高于或低于平均值的数值设置格式</option>' +
        '<option value="dup">仅对唯一值或重复值设置格式</option>' +
        '<option value="bar">基于各自值设置数据条</option>' +
        '<option value="scale3">基于各自值设置三色刻度</option>' +
        '<option value="icon">基于各自值设置图标集</option>' +
        '</select></div>' +
        '<div id="cfKindBody"></div>' +
        '<div id="cfKindFmt">' + cfFmtRowHTML() + '</div>';
    },
    onOpen: function (dlg) {
      const kind = dlg.querySelector('#cfKind');
      const box = dlg.querySelector('#cfKindBody');
      const fmtBox = dlg.querySelector('#cfKindFmt');
      const render = function () {
        const k = kind.value;
        box.innerHTML = cfKindFields(k);
        fmtBox.style.display = (k === 'bar' || k === 'scale3' || k === 'icon') ? 'none' : '';
        cfFmtOnOpen(dlg);
      };
      kind.onchange = render;
      render();
    },
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) {
      return cfCommitNew(dlg.querySelector('#cfKind').value, dlg);
    } }]
  },
  cfManageDlg: {
    title: '管理规则', width: 700,
    body: function () {
      return '<div class="cf-mgr" id="cfMgrList"></div>' +
        '<div class="cf-mgrfoot"><span class="hint" id="cfMgrHint"></span>' +
        '<button class="btn" id="cfMgrClear">清除全部规则</button></div>';
    },
    onOpen: function (dlg) { cfRenderManager(dlg); },
    foot: [{ label: '关闭', cls: 'pri' }]
  }
});
/* =======================================================================
   八、动作注册（对接功能区「条件格式」下拉菜单）
   ======================================================================= */
Object.assign(ACTIONS, {
  cfGreater: function () { openDialog('cfGreaterDlg'); },
  cfLess: function () { openDialog('cfLessDlg'); },
  cfBetween: function () { openDialog('cfBetweenDlg'); },
  cfEqual: function () { openDialog('cfEqualDlg'); },
  cfText: function () { openDialog('cfTextDlg'); },
  cfDate: function () { openDialog('cfDateDlg'); },
  cfDup: function () { openDialog('cfDupDlg'); },
  cfTop10: function () { openDialog('cfTopDlg'); },
  cfBottom10: function () { openDialog('cfBottomDlg'); },
  cfAboveAvg: function () { cfQuick('aboveAvg'); },
  cfBelowAvg: function () { cfQuick('belowAvg'); },
  cfDataBarGrad: function () { cfQuick('dataBar', { grad: true }); },
  cfDataBarSolid: function () { cfQuick('dataBar', { grad: false }); },
  cfScale3: function () { cfQuick('scale3'); },
  cfScale2: function () { cfQuick('scale2'); },
  cfIconSet: function () { openDialog('cfIconDlg'); },
  cfClear: function () { cfClearSel(); },
  cfManage: function () { openDialog('cfManageDlg'); },
  cfNew: function () { openDialog('condFmtDlg'); }
});
/* =======================================================================
   九、初始化
   ======================================================================= */
function initConditional() {
  /* 条件格式随本模块加载即生效：动作与对话框已在顶层注册。
     这里只保证每张工作表都带有规则数组，避免历史数据缺省。 */
  sheets.forEach(function (s) { if (!s.conds) s.conds = []; });
}
