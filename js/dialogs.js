/* ===========================================================================
 * dialogs.js —— 对话框系统与基础对话框
 * ---------------------------------------------------------------------------
 * 一、对话框引擎：
 *   - DIALOGS            对话框注册表（{ title, width, body(), foot[], onOpen() }）
 *   - openDialog(name, ctx)  打开注册表里的对话框，返回对话框 DOM
 *   - infoDlg(title, html)   快速信息框（只有一段说明 + 一个关闭按钮）
 *   - closeDialog(mask)      关闭指定遮罩上的对话框
 *
 * 二、系统设置表单：
 *   - sysCfgBody()      生成设置面板 HTML（由 js/bootstrap.js 的 settingsDlg 调用）
 *   - collectSysCfg(dlg) 从面板读回 SYS_CFG
 *   - resetSysCfg()      恢复默认值
 *
 * 三、20 支基础对话框（README 第三节所列 22 支中，重命名工作表与显示比例分别由
 *   js/commands.js 的 openRenameDialog() 与「视图 → 显示比例」菜单承担；
 *   条件格式类 4 支已由 js/conditional.js 注册）：
 *   关闭工作簿、设置单元格格式、查找、替换、自定义排序、自动筛选、数据验证、
 *   插入函数、名称管理器、插入图表、页面设置、插入超链接、批注、定位、符号、
 *   分列向导、关于、快捷键指南、保护工作表、数据透视表。
 *
 * 依赖：core.js、model.js、render.js、formula.js、history.js、
 *       structure.js、actions.js、charts.js
 * =========================================================================== */

/* =======================================================================
   对话框引擎
   ======================================================================= */

/* 属性上下文用的转义：esc() 只转义 & < >，属性值里还必须转义引号（见 P1-5）。
   此处用本地函数，避免改动 render.js 的 esc 影响既有调用点。
   实体用 \u 转义书写，防止源码里的 HTML 实体被编辑器/转写流程破坏。 */
const D_A = '\u0026amp;', D_L = '\u0026lt;', D_G = '\u0026gt;', D_Q = '\u0026quot;', D_S = '\u0026#39;';
function dlgEscAttr(t) {
  return String(t == null ? '' : t)
    .replace(/\u0026/g, D_A).replace(/</g, D_L).replace(/>/g, D_G)
    .replace(/"/g, D_Q).replace(/'/g, D_S);
}

/* 生成 <option> 列表：items 为 [value, text] 数组或字符串数组 */
function dlgOpts(items, cur) {
  return items.map(function (it) {
    const v = Array.isArray(it) ? it[0] : it;
    const t = Array.isArray(it) ? it[1] : it;
    return '<option value="' + dlgEscAttr(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(t) + '</option>';
  }).join('');
}

/* 底部按钮条：btns 为 [{label, cls, fn(dlg)}]；fn 返回 false 表示不关闭对话框 */
function dlgFoot(btns) {
  return '<div class="dlg-f">' + btns.map(function (b) {
    return '<button class="btn' + (b.cls ? ' ' + b.cls : '') + '"' +
      (b.dgr ? ' dgr' : '') + '>' + esc(b.label) + '</button>';
  }).join('') + '</div>';
}

/* 统一骨架：标题栏 + 主体 + 按钮条 */
function dlgShell(d, body, btns) {
  return '<div class="dlg-h">' + esc(d.title || '对话框') +
    '<button class="x" title="关闭">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b">' + body + '</div>' + dlgFoot(btns);
}

/* =======================================================================
   openDialog / infoDlg / closeDialog
   ======================================================================= */
function openDialog(name, ctx) {
  ctx = ctx || {};
  const d = DIALOGS[name];
  if (!d) {
    toast('「' + name + '」对话框不存在');
    if (window.RSLog) window.RSLog.warn('对话框', '未注册的对话框：' + name);
    return null;
  }
  let mask = el('div', 'mask'), dlg = el('div', 'dlg');
  if (d.width) dlg.style.width = (typeof d.width === 'number' ? d.width + 'px' : d.width);

  /* body() 允许抛错：兜住，避免一个对话框带崩整个界面 */
  let body = '';
  try { body = d.body ? (d.body(ctx, dlg) || '') : ''; }
  catch (e) {
    body = '<div class="hint">对话框内容加载失败：' + esc(e && e.message ? e.message : e) + '</div>';
    if (window.RSLog) window.RSLog.warn('对话框', name + ' body() 抛错', e && e.stack ? e.stack : '');
  }

  const btns = (d.foot || [{ label: '关闭', cls: 'pri' }]);
  dlg.innerHTML = dlgShell(d, body, btns);
  mask.appendChild(dlg);
  document.body.appendChild(mask);

  /* 关闭：右上角 × */
  const x = dlg.querySelector('.dlg-h .x');
  if (x) x.onclick = function () { closeDialog(mask); };

  /* 关闭：点遮罩空白处（点在对话框内不关） */
  mask.addEventListener('mousedown', function (e) { if (e.target === mask) closeDialog(mask); });

  /* 底部按钮 */
  const foot = dlg.querySelector('.dlg-f');
  if (foot) Array.prototype.forEach.call(foot.children, function (btn, i) {
    btn.onclick = function () {
      const spec = btns[i] || {};
      let keep = false;
      try { keep = spec.fn ? (spec.fn(dlg, ctx) === false) : false; }
      catch (e) {
        if (window.RSLog) window.RSLog.error('对话框', name + ' 按钮「' + spec.label + '」执行出错：' + (e && e.message ? e.message : e), e && e.stack ? e.stack : '');
        toast('操作未完成：' + (e && e.message ? e.message : e));
        keep = true;
      }
      if (!keep) closeDialog(mask);
    };
  });

  /* onOpen 钩子：绑定动态交互 */
  if (d.onOpen) {
    try { d.onOpen(dlg, ctx); }
    catch (e) { if (window.RSLog) window.RSLog.warn('对话框', name + ' onOpen() 抛错', e && e.stack ? e.stack : ''); }
  }

/* Esc 关闭最上层对话框；Tab 在对话框内环绕（焦点陷阱） */
  const FOCUS_SEL = 'a[href],button:not([disabled]),input:not([disabled]),' +
    'select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const onKey = function (e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      document.removeEventListener('keydown', onKey, true);
      closeDialog(mask);
      return;
    }
    if (e.key !== 'Tab') return;
    /* 焦点陷阱（2026-12-22）：对话框有遮罩，鼠标点不到背景，但**键盘 Tab 能**。
       真实 Chrome 实测：打开设置对话框后穷尽按 Tab，焦点会跑到工具栏按钮
       （btnFlows / btnNode 等 .tb-btn）—— 键盘用户会「丢失位置」，甚至误触发背景命令。
       源码里既无 tabindex 也无 Tab 处理，所以这不是「已有实现被我漏看」。
       多层对话框时**只让最上层生效**（否则外层会把焦点从内层抢走）。 */
    const masks = document.querySelectorAll('.mask');
    if (masks.length && masks[masks.length - 1] !== mask) return;
    const list = Array.prototype.filter.call(dlg.querySelectorAll(FOCUS_SEL), function (node) {
      return node.offsetParent !== null || node === document.activeElement;
    });
    if (!list.length) return;
    const first = list[0], last = list[list.length - 1], cur = document.activeElement;
    /* 焦点已在背景 → 拉回对话框第一个控件 */
    if (!cur || !dlg.contains(cur)) { e.preventDefault(); e.stopPropagation(); first.focus(); return; }
    if (e.shiftKey && cur === first) { e.preventDefault(); e.stopPropagation(); last.focus(); }
    else if (!e.shiftKey && cur === last) { e.preventDefault(); e.stopPropagation(); first.focus(); }
  };
  document.addEventListener('keydown', onKey, true);

  /* 焦点落到第一个输入控件，便于直接键入 */
  const first = dlg.querySelector('.dlg-b .inp, .dlg-b .sel, .dlg-b textarea');
  if (first && first.focus) { try { first.focus(); } catch (e) { } }
  return dlg;
}

/* =======================================================================
 confirmDialog —— 通用确认对话框（S6.60：破坏性操作统一二次确认）
 confirmDialog(title, msg, onYes, opts)
   opts.yes / opts.no  按钮文案（默认 确认 / 取消）
   opts.danger         确认按钮红色警示样式（删除类操作）
 onYes 返回 false 可阻止关闭（调用方还想追问时）。
 ======================================================================= */
function confirmDialog(title, msg, onYes, opts) {
opts = opts || {};
const mask = el('div', 'mask'), dlg = el('div', 'dlg');
dlg.style.width = 'min(360px, 88vw)';
dlg.innerHTML = dlgShell({ title: title || '确认' },
  '<div class="dlg-b confirm-body">' + esc(msg) + '</div>',
  [{ label: opts.no || '取消', cls: '' },
   { label: opts.yes || '确认', cls: opts.danger ? 'danger' : 'pri', fn: function () { return onYes(dlg); } }]);
mask.appendChild(dlg);
document.body.appendChild(mask);
const x = dlg.querySelector('.dlg-h .x');
if (x) x.onclick = function () { closeDialog(mask); };
mask.addEventListener('mousedown', function (e) { if (e.target === mask) closeDialog(mask); });
const foot = dlg.querySelector('.dlg-f');
if (foot) Array.prototype.forEach.call(foot.children, function (btn, i) {
  btn.onclick = function () {
    const isYes = i === 1;
    let keep = false;
    try { if (isYes) keep = (onYes(dlg) === false); }
    catch (e) {
      if (window.RSLog) window.RSLog.error('确认框', title + ' 执行出错：' + (e && e.message ? e.message : e), e && e.stack ? e.stack : '');
      toast('操作未完成：' + (e && e.message ? e.message : e));
      keep = true;
    }
    if (!keep) closeDialog(mask);
  };
});
return mask;
}


/* 快速信息框：标题 + 一段 HTML + 关闭 */
function infoDlg(title, html, ctx) {
  const mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = typeof (ctx && ctx.width) === 'number' ? ctx.width + 'px' : '460px';
  dlg.innerHTML = '<div class="dlg-h">' + esc(title) +
    '<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b" style="line-height:1.9">' + html + '</div>' +
    dlgFoot([{ label: '关闭', cls: 'pri' }]);
  mask.appendChild(dlg); document.body.appendChild(mask);
  const x = dlg.querySelector('.dlg-h .x');
  if (x) x.onclick = function () { closeDialog(mask); };
  const foot = dlg.querySelector('.dlg-f');
  if (foot && foot.children[0]) foot.children[0].onclick = function () { closeDialog(mask); };
  mask.addEventListener('mousedown', function (e) { if (e.target === mask) closeDialog(mask); });
  return dlg;
}

function closeDialog(mask) {
  if (!mask) return;
  if (mask.parentNode) mask.parentNode.removeChild(mask);
}

/* 关闭所有对话框（宏/切换工作表等场景复用） */
function closeAllDialogs() {
  $$('.mask').forEach(function (m) { if (m.parentNode) m.parentNode.removeChild(m); });
}

/* 插入函数对话框的类别表：[类别名, 函数名数组]。
   函数名与 js/charts.js 的 fnDescOf() 保持一致，新增函数时两处同步。 */
const DLG_FN_CATS = [
  ['财务', ['PV', 'FV', 'NPV', 'IRR', 'PMT', 'RATE']],
  ['逻辑', ['IF', 'AND', 'OR', 'NOT', 'IFERROR']],
  ['文本', ['LEN', 'LEFT', 'RIGHT', 'MID', 'UPPER', 'LOWER', 'PROPER', 'TRIM',
    'CONCATENATE', 'TEXTJOIN', 'SUBSTITUTE', 'REPT', 'FIND', 'VALUE', 'TEXT']],
  ['日期与时间', ['TODAY', 'NOW', 'YEAR', 'MONTH', 'DAY', 'DAYS']],
  ['查找与引用', ['VLOOKUP', 'ROW', 'COLUMN', 'ROWS', 'COLUMNS']],
  ['数学与三角函数', ['SUM', 'PRODUCT', 'SUMPRODUCT', 'ABS', 'INT', 'ROUND', 'ROUNDUP',
    'ROUNDDOWN', 'MOD', 'POWER', 'SQRT', 'SIGN']],
  ['统计', ['AVERAGE', 'COUNT', 'COUNTA', 'COUNTBLANK', 'MEDIAN', 'LARGE', 'SMALL',
    'RANK', 'STDEV', 'MAX', 'MIN']],
  ['条件统计', ['SUMIF', 'COUNTIF', 'AVERAGEIF']],
  ['信息', ['ISBLANK', 'ISNUMBER', 'ISTEXT']],
  ['工程', ['DEC2BIN', 'BIN2DEC', 'HEX2DEC', 'DEC2HEX']],
  ['Web', ['WEBSERVICE', 'ENCODEURL', 'FILTERXML']]
];

/* =======================================================================
   基础对话框注册表
   ======================================================================= */
const DIALOGS = {
  /* ---------------- 关闭工作簿 ---------------- */
  closeBookDlg: {
    title: '关闭工作簿', width: 420,
    body: function () {
      const s = CS();
      const n = s._store.countCells();   /* S6.17：不再枚举全部键 */
      return '<div class="frow" style="align-items:flex-start"><label>当前工作簿</label>' +
        '<div style="flex:1"><b>' + esc(s.name) + '</b><div class="hint" style="margin-top:4px">' +
        '已用单元格 ' + n + ' 个 · 工作表 ' + sheets.length + ' 张<br>' +
        '关闭后将回到空白工作簿，未保存的内容不可恢复。</div></div></div>' +
        '<div class="frow"><label>关闭前</label><select class="sel" id="cbAct">' +
        dlgOpts([['save', '保存到本地（IndexedDB）'], ['drop', '直接关闭，不保存'], ['new', '关闭并新建空白工作簿']], 'drop') +
        '</select></div>' +
        '<div class="hint">「保存到本地」会真落盘到 IndexedDB（本浏览器内可经「数据恢复」取回）；刷新页面回到空白工作簿。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定关闭', cls: 'pri', dgr: true, fn: function (dlg) {
        const act = dlg.querySelector('#cbAct').value;
        const closeCommon = function () { resetWorkbook('已关闭工作簿，回到空白工作簿'); };
        if (act === 'save') {
          /* W2：保存选项真落盘（此前只弹提示）；冲突时不关闭，让用户先处理 */
          if (typeof saveWorkbookIDB === 'function') {
            saveWorkbookIDB().then(function (where) {
              if (where === 'conflict') return;
              toast(where === 'indexeddb' ? '已保存到 IndexedDB。' : '已保存。');
              closeCommon();
            });
            return;
          }
          toast('工作簿已保存（当前环境不支持本地落盘）');
          closeCommon();
          return;
        }
        if (act === 'new') {
          resetWorkbook('已关闭并新建空白工作簿'); return false;
        }
        closeCommon();
      }
    }]
  },

  /* ---------------- 设置单元格格式 ---------------- */
  cellFormatDlg: {
    title: '设置单元格格式', width: 520,
    body: function () {
      const ns = normSel(), ct = getCell(ns.r1, ns.c1), st = (ct && ct.s) || {};
      const pane = function (id, inner, on) {
        return '<div class="cf-pane" data-pane="' + id + '"' + (on ? '' : ' style="display:none"') + '>' + inner + '</div>';
      };
      return '<div class="frow"><label>分类</label><select class="sel" id="cfCat">' +
        dlgOpts(['数字', '字体', '对齐'], '数字') + '</select></div>' +
        pane('num',
          '<div class="frow"><label>数字格式</label><select class="sel" id="cfFmt">' +
          dlgOpts(['常规', '数值', '货币', '会计专用', '千位分隔', '百分比', '科学记数', '文本', '短日期', '时间', '分数'], st.fmt || '常规') +
          '</select></div>' +
          '<div class="frow"><label>小数位数</label><input class="inp" id="cfDp" value="' + (st.dp != null ? st.dp : 2) + '"></div>', true) +
        pane('font',
          '<div class="frow"><label>字体</label><select class="sel" id="cfFont">' + dlgOpts(SYS_FONTS, st.ff || SYS_CFG.defaultFont) + '</select></div>' +
          '<div class="frow"><label>字号</label><select class="sel" id="cfSize">' + dlgOpts(SYS_SIZES, st.sz || SYS_CFG.defaultSize) + '</select></div>' +
          '<div class="frow"><label>字形</label><span style="display:flex;gap:14px;flex-wrap:wrap">' +
          ['b', 'i', 'u', 'st'].map(function (k) {
            const lb = { b: '加粗', i: '倾斜', u: '下划线', st: '删除线' }[k];
            return '<label class="cfgck"><input type="checkbox" id="cf' + k + '"' + (st[k] ? ' checked' : '') + '>' + lb + '</label>';
          }).join('') + '</span></div>') +
        pane('align',
          '<div class="frow"><label>水平对齐</label><select class="sel" id="cfAl">' +
          dlgOpts([['', '常规'], ['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], st.al || '') + '</select></div>' +
          '<div class="frow"><label>垂直对齐</label><select class="sel" id="cfVa">' +
          dlgOpts([['', '常规'], ['top', '顶端对齐'], ['middle', '垂直居中'], ['bottom', '底端对齐']], st.va || '') + '</select></div>' +
          '<div class="frow"><label>缩进</label><input class="inp" id="cfIndent" value="0"></div>' +
          '<div class="frow"><label>文本控制</label><label class="cfgck"><input type="checkbox" id="cfWrap"' + (st.wrap ? ' checked' : '') + '>自动换行</label></div>') ;
    },
    onOpen: function (dlg) {
      const cat = dlg.querySelector('#cfCat');
      if (!cat) return;
      const panes = dlg.querySelectorAll('.cf-pane');
      const sync = function () {
        Array.prototype.forEach.call(panes, function (p) {
          p.style.display = (p.getAttribute('data-pane') === cat.value) ? '' : 'none';
        });
      };
      cat.addEventListener('change', sync); sync();
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const cat = dlg.querySelector('#cfCat').value;
        const ns = normSel(); pushUndo();
        if (cat === 'num') {
          const fmt = dlg.querySelector('#cfFmt').value;
          const dp = parseInt(dlg.querySelector('#cfDp').value, 10);
          numFmtApply(fmt);
          if (!isNaN(dp)) { applyFormat({ dp: dp }); }
        } else if (cat === 'font') {
          const o = { ff: dlg.querySelector('#cfFont').value, sz: dlg.querySelector('#cfSize').value };
          ['b', 'i', 'u', 'st'].forEach(function (k) { o[k] = dlg.querySelector('#cf' + k).checked ? 1 : 0; });
          applyFormat(o);
        } else if (cat === 'align') {
          const o = { al: dlg.querySelector('#cfAl').value, va: dlg.querySelector('#cfVa').value, wrap: dlg.querySelector('#cfWrap').checked ? 1 : 0 };
          applyFormat(o);
          toast('已应用对齐设置');
        }
        renderGrid();
      }
    }]
  },

  /* ---------------- 查找 ---------------- */
  findDlg: {
    title: '查找', width: 460,
    body: function () {
      return '<div class="frow"><label>查找内容</label><input class="inp" id="findQ" placeholder="输入要查找的关键词"></div>' +
        '<div class="frow"><label>范围</label><select class="sel" id="findScope">' +
        dlgOpts([['sheet', '当前工作表'], ['sel', '当前选区']], 'sheet') + '</select></div>' +
        '<div id="findResult" class="hint" style="min-height:22px;border:1px dashed var(--line-2);border-radius:6px;padding:8px">输入关键词后点「查找下一个」。</div>';
    },
    foot: [{ label: '关闭' }, { label: '查找下一个', fn: function (dlg) { doFind(dlg, false); } },
    { label: '查找全部', fn: function (dlg) { doFind(dlg, true); } }]
  },

  /* ---------------- 替换 ---------------- */
  replaceDlg: {
    title: '替换', width: 460,
    body: function () {
      return '<div class="frow"><label>查找内容</label><input class="inp" id="findQ" placeholder="输入要查找的关键词"></div>' +
        '<div class="frow"><label>替换为</label><input class="inp" id="repQ" placeholder="留空表示清除"></div>' +
        '<div class="frow"><label>选项</label><span style="display:flex;gap:14px">' +
        '<label class="cfgck"><input type="checkbox" id="repCase">区分大小写</label>' +
        '<label class="cfgck"><input type="checkbox" id="repCell">单元格匹配</label></span></div>' +
        '<div id="findResult" class="hint" style="min-height:22px;border:1px dashed var(--line-2);border-radius:6px;padding:8px">替换只作用于非公式单元格的显示值。</div>';
    },
    foot: [{ label: '关闭' }, { label: '替换', fn: function (dlg) { doReplace(dlg, false); } },
    { label: '全部替换', cls: 'pri', fn: function (dlg) { doReplace(dlg, true); } }]
  },

  /* ---------------- 自定义排序 ---------------- */
  sortDlg: {
    title: '排序', width: 470,
    body: function () {
      const ns = normSel();
      const cols = [];
      for (let c = ns.c1; c <= ns.c2 && cols.length < 12; c++) cols.push([String(c), colName(c) + ' 列']);
      return '<div class="hint" style="margin-bottom:10px">当前选区：' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2) +
        '（' + (ns.r2 - ns.r1 + 1) + ' 行 × ' + (ns.c2 - ns.c1 + 1) + ' 列）</div>' +
        '<div class="frow"><label>主要关键字</label><select class="sel" id="soCol">' + dlgOpts(cols, String(ns.c1)) + '</select></div>' +
        '<div class="frow"><label>次序</label><select class="sel" id="soDesc">' +
        dlgOpts([['asc', '升序'], ['desc', '降序']], 'asc') + '</select></div>' +
        '<div class="frow"><label>数据方向</label><select class="sel" id="soDir">' +
        dlgOpts([['col', '按列排序（每行作为一条记录）'], ['row', '按行排序']], 'col') + '</select></div>' +
        '<div class="frow"><label>数据包含</label><label class="cfgck"><input type="checkbox" id="soHead" checked>标题行（首行不参与排序）</label></div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const ns = normSel();
        const desc = dlg.querySelector('#soDesc').value === 'desc';
        const hasHead = dlg.querySelector('#soHead').checked;
        /* S6.63：按行/按列排序均真正实现（按行时以所选首列为键重排各行） */
        const col = parseInt(dlg.querySelector('#soCol').value, 10);
        const dirName = dlg.querySelector('#soDir').value === 'row' ? '行' : '列';
        const label = '已按 ' + colName(col) + (dirName === '行' ? ' 列为键按行' : ' 列') + (desc ? '降序' : '升序') + '排序';
        if (dirName === 'row') {
          pushUndo();
          rsRunWrite('sort-by-row', function (signal) { return doSortByRowWork(col, desc, hasHead, ns, { signal: signal }); })
            .then(function () { toast(label); }, function (e) { toast('排序失败：' + (e && e.message ? e.message : e)); });
        } else rsSortAsync(col, desc, hasHead, ns, label);
        return true;
      }
    }]
  },

  /* ---------------- 自动筛选 ---------------- */
  filterDlg: {
    title: '自动筛选', width: 470,
    body: function () {
      const ns = normSel();
      const cols = [];
      for (let c = ns.c1; c <= ns.c2 && cols.length < 12; c++) cols.push([String(c), colName(c) + ' 列']);
      const vals = [];
      for (let r = ns.r1; r <= ns.r2 && vals.length < 8; r++) {
        const ct = getCell(r, ns.c1);
        vals.push(ct && ct.v !== '' ? String(ct.v) : '（空）');
      }
      return '<div class="frow"><label>字段</label><select class="sel" id="flCol">' + dlgOpts(cols, String(ns.c1)) + '</select></div>' +
        '<div class="frow"><label>条件</label><select class="sel" id="flOp">' +
        dlgOpts(['等于', '不等于', '大于', '小于', '包含', '为空', '不为空'], '等于') + '</select></div>' +
        '<div class="frow"><label>值</label><input class="inp" id="flVal" list="flVals" placeholder="可留空"><datalist id="flVals">' +
        vals.map(function (v) { return '<option value="' + dlgEscAttr(v) + '">'; }).join('') + '</datalist></div>' +
        '<div class="hint">本工程的筛选为界面演示：会记录筛选条件到工作表状态，并在状态栏提示命中行数，不隐藏网格中的行。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        /* W15：扫描收敛到 commands.js autoFilterApply（小规模同步、大规模时间预算分片） */
        autoFilterApply(normSel(), parseInt(dlg.querySelector('#flCol').value, 10),
          dlg.querySelector('#flOp').value, dlg.querySelector('#flVal').value);
      }
    }]
  },

  /* ---------------- 数据验证 ---------------- */
  validateDlg: {
    title: '数据验证', width: 480,
    body: function () {
      const ns = normSel();
      const rng = refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2);
      return '<div class="frow"><label>应用区域</label><input class="inp" id="dvRange" value="' + dlgEscAttr(rng) + '"></div>' +
        '<div class="frow"><label>允许类型</label><select class="sel" id="dvType">' +
        dlgOpts(['任何值', '整数', '小数', '序列', '文本长度', '日期'], '任何值') + '</select></div>' +
        '<div class="frow"><label>条件</label><select class="sel" id="dvOp">' +
        dlgOpts(['介于', '未介于', '等于', '不等于', '大于', '小于', '大于或等于', '小于或等于'], '介于') + '</select></div>' +
        '<div class="frow"><label>最小值</label><input class="inp" id="dvMin" value="0"></div>' +
        '<div class="frow"><label>最大值</label><input class="inp" id="dvMax" value="100"></div>' +
        '<div class="frow"><label>输入提示</label><input class="inp" id="dvTip" placeholder="选中单元格时显示的说明文字"></div>' +
        '<div class="hint">规则写入工作表状态（随整簿快照保存）；输入时的强校验在演示环境中不拦截键入。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const rng = dlg.querySelector('#dvRange').value.trim();
        const rule = {
          type: dlg.querySelector('#dvType').value, op: dlg.querySelector('#dvOp').value,
          min: dlg.querySelector('#dvMin').value, max: dlg.querySelector('#dvMax').value,
          tip: dlg.querySelector('#dvTip').value
        };
        const m = /^([A-Za-z]{1,3})([0-9]+)(?::([A-Za-z]{1,3})([0-9]+))?$/.exec(rng.replace(/\$/g, ''));
        if (!m) { toast('区域格式应为 A1 或 A1:C10'); return false; }
        const c1 = colIndex(m[1]), r1 = parseInt(m[2], 10) - 1;
        const c2 = m[3] ? colIndex(m[3]) : c1, r2 = m[4] ? parseInt(m[4], 10) - 1 : r1;
        pushUndo();
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) CS().dv[r + '_' + c] = rule;
        renderGrid();
        toast('已为 ' + rng + ' 设置数据验证规则');
      }
    }]
  },
  /* ---------------- 插入函数 ---------------- */
  insertFnDlg: {
    title: '插入函数', width: 640,
    body: function () {
      const cats = DLG_FN_CATS;
      return '<div style="display:grid;grid-template-columns:150px 1fr 1.2fr;gap:12px;height:330px">' +
        '<div style="border:1px solid var(--line-2);border-radius:6px;overflow:auto;padding:6px">' +
        '<div class="hint" style="padding:2px 4px 6px">函数类别</div>' +
        cats.map(function (c, i) {
          return '<div class="fn-cat' + (i === 0 ? ' on' : '') + '" data-cat="' + dlgEscAttr(c[0]) + '"' +
            ' style="padding:5px 8px;border-radius:5px;cursor:pointer;font-size:12.5px' + (i === 0 ? ';background:var(--brand-l);color:var(--brand-d)' : '') + '">' +
            esc(c[0]) + '</div>';
        }).join('') + '</div>' +
        '<div style="border:1px solid var(--line-2);border-radius:6px;overflow:auto;padding:6px">' +
        '<div class="hint" style="padding:2px 4px 6px">函数名</div><div id="fnList"></div></div>' +
        '<div style="border:1px solid var(--line-2);border-radius:6px;overflow:auto;padding:10px" id="fnDescBox">' +
        '<div class="hint">在左侧选择类别，再点函数名查看说明。</div></div>' +
        '</div>' +
        '<div class="frow" style="margin-top:12px"><label>引用位置</label><select class="sel" id="fnTpl" style="flex:0 0 260px">' +
        dlgOpts([['blk', '插入到活动单元格（光标处）'], ['sum', '自动求和到选区下方'], ['avg', '求平均到选区下方']], 'blk') +
        '</select></div>';
    },
    onOpen: function (dlg) {
      const listBox = dlg.querySelector('#fnList'), descBox = dlg.querySelector('#fnDescBox');
      let curCat = DLG_FN_CATS[0][0], curFn = '';
      const renderList = function () {
        const group = DLG_FN_CATS.filter(function (c) { return c[0] === curCat; })[0] || [];
        listBox.innerHTML = group[1].map(function (n) {
          return '<div class="fn-item" data-fn="' + dlgEscAttr(n) + '"' +
            ' style="padding:4px 8px;border-radius:5px;cursor:pointer;font-family:var(--mono);font-size:12px' +
            (n === curFn ? ';background:var(--brand-l);color:var(--brand-d)' : '') + '">' + esc(n) + '</div>';
        }).join('') || '<div class="hint">该类别暂无函数</div>';
      };
      const renderDesc = function () {
        descBox.innerHTML = curFn
          ? '<div style="font-family:var(--mono);font-size:13px;font-weight:700;color:var(--brand-d);margin-bottom:8px">' +
          esc(curFn) + '()</div><div style="line-height:1.9">' + esc(fnDescOf(curFn)) + '</div>' +
          '<div class="hint" style="margin-top:10px">确定后会把「=' + esc(curFn) + '(」插入到活动单元格，随后可直接录入参数。</div>'
          : '<div class="hint">在左侧选择类别，再点函数名查看说明。</div>';
      };
      Array.prototype.forEach.call(dlg.querySelectorAll('.fn-cat'), function (c) {
        c.onclick = function () {
          curCat = c.getAttribute('data-cat'); curFn = '';
          Array.prototype.forEach.call(dlg.querySelectorAll('.fn-cat'), function (x) {
            const on = (x === c);
            x.style.background = on ? 'var(--brand-l)' : '';
            x.style.color = on ? 'var(--brand-d)' : '';
            x.classList.toggle('on', on);
          });
          renderList(); renderDesc();
        };
      });
      listBox.addEventListener('click', function (e) {
        const it = e.target && e.target.closest ? e.target.closest('.fn-item') : null;
        if (!it) return;
        curFn = it.getAttribute('data-fn');
        renderList(); renderDesc();
      });
      renderList();
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const sel = dlg.querySelector('.fn-item[style*="brand"]');
        const fn = sel ? sel.getAttribute('data-fn') : '';
        if (!fn) { toast('请先选择一个函数'); return false; }
        const tpl = dlg.querySelector('#fnTpl').value;
        if (tpl === 'blk') {
          const s = CS();
          if (typeof startEdit === 'function') startEdit('=' + fn + '(');
          else setCellInput(s.active.r, s.active.c, '=' + fn + '(');
        } else {
          const ns = normSel();
          autoSumAt(tpl === 'sum' ? 'sum' : 'avg');
        }
        toast('已插入函数 ' + fn);
      }
    }]
  },

  /* ---------------- 名称管理器 ---------------- */
  nameMgrDlg: {
    title: '名称管理器', width: 560,
    body: function () {
      const names = CS().names || {};
      const keys = Object.keys(names);
      return '<div style="max-height:260px;overflow:auto;border:1px solid var(--line-2);border-radius:6px">' +
        (keys.length
          ? '<table style="width:100%;border-collapse:collapse;font-size:12.5px"><thead><tr>' +
          '<th style="text-align:left;padding:7px 10px;border-bottom:1px solid var(--line-2)">名称</th>' +
          '<th style="text-align:left;padding:7px 10px;border-bottom:1px solid var(--line-2)">引用位置</th>' +
          '<th style="width:70px;padding:7px 10px;border-bottom:1px solid var(--line-2)">操作</th></tr></thead><tbody>' +
          keys.map(function (k) {
            return '<tr><td style="padding:6px 10px;font-family:var(--mono)">' + esc(k) + '</td>' +
              '<td style="padding:6px 10px">' + esc(names[k]) + '</td>' +
              '<td style="padding:6px 10px"><button class="btn nm-del" data-nm="' + dlgEscAttr(k) + '" style="height:22px;padding:0 8px">删除</button></td></tr>';
          }).join('') + '</tbody></table>'
          : '<div class="hint" style="padding:16px">当前工作簿还没有定义名称。可用「公式 → 定义的名称 → 定义名称」新建。</div>') +
        '</div>' +
        '<div class="frow" style="margin-top:12px"><label>新建名称</label><input class="inp" id="nmKey" placeholder="如 销售额" style="flex:0 0 130px">' +
        '<input class="inp" id="nmRef" placeholder="如 B2:B100" style="flex:0 0 130px">' +
        '<button class="btn" id="nmAdd" style="flex:0 0 auto">新建</button></div>' +
        '<div class="hint">名称按工作表保存在整簿快照中，随撤销 / 重做一起恢复。</div>';
    },
    onOpen: function (dlg) {
      const box = dlg.querySelector('.dlg-b > div');
      const rerender = function () { const d = openDialog('nameMgrDlg'); if (d) closeDialog(d.parentNode); openDialog('nameMgrDlg'); };
      if (box) box.addEventListener('click', function (e) {
        const b = e.target && e.target.closest ? e.target.closest('.nm-del') : null;
        if (!b) return;
        const k = b.getAttribute('data-nm'), n = CS().names || {};
        pushUndo(); delete n[k]; CS().names = n; renderGrid();
        toast('已删除名称 ' + k);
        b.parentNode.parentNode.remove();
      });
      const add = dlg.querySelector('#nmAdd');
      if (add) add.onclick = function () {
        const k = dlg.querySelector('#nmKey').value.trim(), r = dlg.querySelector('#nmRef').value.trim();
        if (!k) { toast('请输入名称'); return; }
        if (!r) { toast('请输入引用位置，如 B2:B100'); return; }
        pushUndo(); CS().names = CS().names || {}; CS().names[k] = r;
        renderGrid(); toast('已定义名称 ' + k);
        dlg.querySelector('#nmKey').value = ''; dlg.querySelector('#nmRef').value = '';
      };
    },
    foot: [{ label: '关闭', cls: 'pri' }]
  },

  /* ---------------- 插入图表 ---------------- */
  chartDlg: {
    title: '插入图表', width: 480,
    body: function () {
      const ns = normSel();
      const types = [['bar', '柱形图'], ['line', '折线图'], ['pie', '饼图'], ['hbar', '条形图'],
      ['scatter', '散点图'], ['radar', '雷达图'], ['area', '面积图']];
      return '<div class="hint" style="margin-bottom:10px">数据来源：当前选区 ' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2) +
        '（首列作为分类轴，其后各列作为数值系列）</div>' +
        '<div class="frow"><label>图表类型</label><select class="sel" id="chType">' + dlgOpts(types, 'bar') + '</select></div>' +
        '<div class="frow"><label>标题</label><label class="cfgck"><input type="checkbox" id="chTitle" checked>显示图表标题</label></div>' +
        '<div class="frow"><label>位置</label><select class="sel" id="chPos">' +
        dlgOpts([['float', '浮动窗口（可拖动缩放）'], ['cell', '嵌入活动单元格附近']], 'float') + '</select></div>' +
        '<div class="hint">图表以浮层呈现，拖动标题栏可移动、拖拽右下角可缩放；数据改动后不会自动重算，需重新插入。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '插入', cls: 'pri', fn: function (dlg) {
        const type = dlg.querySelector('#chType').value;
        const showTitle = dlg.querySelector('#chTitle').checked;
        addChartWindow(type, showTitle);
        toast('已插入图表');
      }
    }]
  },

  /* ---------------- 页面设置 ---------------- */
  pageSetupDlg: {
    title: '页面设置', width: 500,
    body: function () {
      const pg = CS().page || {};
      return '<div class="frow"><label>纸张大小</label><select class="sel" id="pgSize">' +
        dlgOpts(['A4', 'A3', 'A5', 'B5', 'Letter', 'Legal'], pg.size || 'A4') + '</select></div>' +
        '<div class="frow"><label>纸张方向</label><select class="sel" id="pgOrient">' +
        dlgOpts([['portrait', '纵向'], ['landscape', '横向']], pg.orient || 'portrait') + '</select></div>' +
        '<div class="frow"><label>页边距</label><span style="display:flex;gap:8px;flex:1">' +
        ['上', '下', '左', '右'].map(function (k, i) {
          const id = ['t', 'b', 'l', 'r'][i];
          return '<span style="flex:1"><span class="hint">' + k + '</span>' +
            '<input class="inp" id="pg' + id + '" value="' + ((pg.margin && pg.margin[id]) || 25) + '" style="width:100%"></span>';
        }).join('') + '</span></div>' +
        '<div class="frow"><label>缩放比例</label><input class="inp" id="pgScale" value="' + (pg.scale || 100) + '" style="flex:0 0 90px"><span class="hint">%</span></div>' +
        '<div class="frow"><label>打印网格线</label><label class="cfgck"><input type="checkbox" id="pgGrid"' + (pg.grid ? ' checked' : '') + '>打印时显示网格线</label></div>' +
        '<div class="hint">设置写入工作表状态并随整簿快照保存；打印预览按此处设置渲染（演示环境不产生真实打印）。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        pushUndo();
        CS().page = {
          size: dlg.querySelector('#pgSize').value, orient: dlg.querySelector('#pgOrient').value,
          margin: { t: dlg.querySelector('#pgt').value, b: dlg.querySelector('#pgb').value, l: dlg.querySelector('#pgl').value, r: dlg.querySelector('#pgr').value },
          scale: parseInt(dlg.querySelector('#pgScale').value, 10) || 100,
          grid: dlg.querySelector('#pgGrid').checked
        };
        renderGrid();
        toast('页面设置已保存（随工作簿快照一起撤销/重做）');
      }
    }]
  },
/* ---------------- 插入超链接 ---------------- */
  hyperlinkDlg: {
    title: '插入超链接', width: 500,
    body: function () {
      const ns = normSel(), ct = getCell(ns.r1, ns.c1);
      return '<div class="frow"><label>链接到</label><select class="sel" id="hlKind">' +
        dlgOpts([['url', '现有网页'], ['mail', '电子邮件地址'], ['doc', '本文档中的位置'], ['file', '本地文件']], 'url') + '</select></div>' +
        '<div class="frow"><label>地址</label><input class="inp" id="hlUrl" placeholder="https:// 或 mailto: 开头" value="https://"></div>' +
        '<div class="frow"><label>显示文字</label><input class="inp" id="hlText" value="' + dlgEscAttr(ct && ct.v ? String(ct.v) : '') + '" placeholder="留空则显示地址本身"></div>' +
        '<div class="frow"><label>屏幕提示</label><input class="inp" id="hlTip" placeholder="鼠标悬停时显示的说明"></div>' +
        '<div class="hint">安全提示：只会写入以 http(s) / mailto: / # 开头的地址，拒绝 <span style="font-family:var(--mono)">javascript:</span> 等可执行协议。<br>' +
        '本工程不发起真实网络请求，链接以「蓝色下划线 + 批注」的形式记录在单元格上。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const url = dlg.querySelector('#hlUrl').value.trim();
        const txt = dlg.querySelector('#hlText').value.trim();
        const tip = dlg.querySelector('#hlTip').value.trim();
        if (!url) { toast('请输入链接地址'); return false; }
        if (/^(javascript|data|vbscript):/i.test(url)) { toast('该协议类型不允许作为链接地址'); return false; }
        if (!/^(https?:|mailto:|#|\/|[A-Za-z]:\\|\.{1,2}[\\/])/.test(url)) { toast('地址需以 http(s) / mailto: / # 等开头'); return false; }
        const ns = normSel(); pushUndo();
        /* S6.41：批量写样式与批注，直写列块、不物化 live（原实现逐格 ensureCell） */
        const st = CS()._store;
        const cur = { v: '', f: '', s: null, cmt: '', err: null, link: '' };
        for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
          st.readFields(r, c, cur);
          const merged = internStyle(Object.assign({}, cur.s || {}, { col: '#0563c1', u: 1 }));
          st.patchCell(r, c, { s: merged, cmt: (tip ? tip + '｜' : '') + url });
          markDirtyKey(CS().name, r + '_' + c);   /* S6.41：显式登记脏键 */
        }
        if (txt) { const a = ensureCell(ns.r1, ns.c1); a.f = ''; a.v = txt; }
        renderGrid();
        toast('超链接已记录到所选单元格');
      }
    }]
  },

  /* ---------------- 批注 ---------------- */
  commentDlg: {
    title: '批注', width: 460,
    body: function () {
      const ct = getCell(CS().active.r, CS().active.c);
      return '<div class="frow"><label>单元格</label><input class="inp" value="' + refOf(CS().active.r, CS().active.c) + '" disabled></div>' +
        '<div class="frow" style="align-items:flex-start"><label>批注内容</label>' +
        '<textarea class="inp" id="cmtText" style="height:110px;padding:8px;resize:vertical" placeholder="输入批注内容">' +
        esc(ct && ct.cmt ? String(ct.cmt) : '') + '</textarea></div>' +
        '<div class="hint">批注保存在单元格对象上，随整簿快照一起撤销 / 重做；有批注的单元格右上角会显示红色标记。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const v = dlg.querySelector('#cmtText').value;
        const s = CS(), ct = getCell(s.active.r, s.active.c);
        if (ct && ct.cmt === v) { toast('批注内容未变化'); return; }
        pushUndo();
        if (v.trim()) { ensureCell(s.active.r, s.active.c).cmt = v; }
        else if (ct) { ct.cmt = ''; }
        renderGrid();
        toast(v.trim() ? '批注已保存' : '批注已清除');
      }
    }]
  },

  /* ---------------- 定位 ---------------- */
  gotoDlg: {
    title: '定位', width: 440,
    body: function () {
      const ns = normSel();
      return '<div class="frow"><label>引用位置</label><input class="inp" id="gotoRef" value="' +
        refOf(ns.r1, ns.c1) + '" placeholder="如 A1 或 A1:C100"></div>' +
        '<div class="frow"><label>定位条件</label><select class="sel" id="gotoCond">' +
        dlgOpts([['ref', '按引用位置'], ['last', '数据区域末尾'], ['blank', '下一个空单元格'], ['formula', '公式单元格'], ['note', '含批注的单元格']], 'ref') + '</select></div>' +
        '<div class="hint">支持单个地址（A1）或区域（A1:C100）；行号上限 ' + MAXR + '，列标上限 ' + colName(MAXC - 1) + '。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '定位', cls: 'pri', fn: function (dlg) {
        /* S6.63：定位条件 5 种全部真正实现——按引用 / 数据末尾 / 空单元格 / 公式 / 批注 */
        const cond = dlg.querySelector('#gotoCond').value;
        const s = CS(), st = s._store;
        let r1 = 0, c1 = 0, r2 = 0, c2 = 0, msg = '';
        if (cond === 'ref') {
          const v = dlg.querySelector('#gotoRef').value.trim().replace(/\$/g, '');
          const m = /^([A-Za-z]{1,3})([0-9]+)(?::([A-Za-z]{1,3})([0-9]+))?$/.exec(v);
          if (!m) { toast('请输入有效地址，如 A1 或 A1:C100'); return false; }
          r1 = parseInt(m[2], 10) - 1; c1 = colIndex(m[1]);
          r2 = m[4] ? parseInt(m[4], 10) - 1 : r1; c2 = m[3] ? colIndex(m[3]) : c1;
          if (r1 < 0 || c1 < 0 || r2 >= MAXR || c2 >= MAXC) { toast('地址超出表格范围'); return false; }
          msg = '已定位到 ' + refOf(r1, c1);
        } else {
          let found = null;
          const scan = (cond === 'blank') ? function () {} : function (r, c) {
            if (found) return;
            if (cond === 'formula') { if (st.readF(r, c)) found = { r: r, c: c }; }
            else if (cond === 'note') { if (st.readCmt(r, c)) found = { r: r, c: c }; }
            else if (cond === 'last') { if (!found || r > found.r || (r === found.r && c > found.c)) found = { r: r, c: c }; }
          };
          if (cond === 'formula') st.eachFormula(scan); else st.each(scan);
          if (!found && cond === 'blank') {
            /* 找到首个未占用位置：从活动格向后线性扫描（稀疏表不会全表物化） */
            let k = s.active.r * st.maxc + s.active.c + 1;
            const limit = MAXR * st.maxc;
            while (k < limit) { const r = Math.floor(k / st.maxc), c = k % st.maxc; if (!st.existsRC(r, c)) { found = { r: r, c: c }; break; } k++; }
          }
          if (!found) { toast('没有找到符合条件的单元格'); return false; }
          r1 = r2 = found.r; c1 = c2 = found.c;
          msg = '已定位' + ({ last: '数据区域末尾', blank: '下一个空单元格', formula: '公式单元格', note: '含批注的单元格' })[cond] + '：' + refOf(r1, c1);
        }
        s.sel = { r1: r1, c1: c1, r2: r2, c2: c2 }; s.active = { r: r1, c: c1 };
        ensureVisible(r1, c1); renderGrid();
        toast(msg);
      }
    }]
  },

  /* ---------------- 符号 ---------------- */
  symbolDlg: {
    title: '符号', width: 520,
    body: function () {
      const groups = DLG_SYMBOLS;
      return groups.map(function (g) {
        return '<div class="hint" style="margin:10px 0 6px">' + esc(g.name) + '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(12,1fr);gap:4px">' +
          g.items.map(function (ch) {
            return '<button class="btn sym-btn" data-ch="' + dlgEscAttr(ch) + '" style="height:28px;padding:0;font-size:14px">' + esc(ch) + '</button>';
          }).join('') + '</div>';
      }).join('');
    },
    onOpen: function (dlg) {
      dlg.querySelector('.dlg-b').addEventListener('click', function (e) {
        const b = e.target && e.target.closest ? e.target.closest('.sym-btn') : null;
        if (!b) return;
        const ch = b.getAttribute('data-ch');
        const s = CS();
        pushUndo();
        const ct = ensureCell(s.active.r, s.active.c);
        ct.f = ''; ct.err = null;
        ct.v = (ct.v == null ? '' : String(ct.v)) + ch;
        renderGrid();
        toast('已插入符号 ' + ch);
      });
    },
    foot: [{ label: '取消' }, {
      label: '插入到单元格', cls: 'pri', fn: function (dlg) {
        const sel = dlg.querySelector('.sym-btn:hover') || dlg.querySelector('.sym-btn');
        if (!sel) { toast('请先点选一个符号'); return false; }
        const ch = sel.getAttribute('data-ch'), s = CS();
        pushUndo();
        const ct = ensureCell(s.active.r, s.active.c);
        ct.f = ''; ct.err = null;
        ct.v = (ct.v == null ? '' : String(ct.v)) + ch;
        renderGrid(); toast('已插入符号 ' + ch);
      }
    }]
  },
/* ---------------- 分列向导 ---------------- */
  textToColDlg: {
    title: '分列向导', width: 520,
    body: function () {
      const ns = normSel();
      const sample = [];
      for (let r = ns.r1; r <= ns.r2 && sample.length < 3; r++) {
        const ct = getCell(r, ns.c1);
        if (ct && ct.v) sample.push(String(ct.v));
      }
      return '<div class="hint" style="margin-bottom:10px">把 ' + refOf(ns.r1, ns.c1) + ' 列的内容按分隔符拆分到右侧多列。</div>' +
        '<div class="frow"><label>分隔符号</label><select class="sel" id="tcSep">' +
        dlgOpts([['tab', '制表符 (Tab)'], ['comma', '逗号'], ['semicolon', '分号'], ['space', '空格'], ['other', '其它字符…']], 'comma') +
        '</select></div>' +
        '<div class="frow" id="tcOtherRow" style="display:none"><label>其它符号</label><input class="inp" id="tcOther" placeholder="输入单个字符" maxlength="1"></div>' +
        '<div class="frow"><label>目标位置</label><select class="sel" id="tcMode">' +
        dlgOpts([['right', '覆盖右侧相邻列'], ['newcol', '先插入新列再写入']], 'right') + '</select></div>' +
        '<div class="frow"><label>连续分隔符</label><label class="cfgck"><input type="checkbox" id="tcMerge">视为单个分隔符</label></div>' +
        '<div style="border:1px solid var(--line-2);border-radius:6px;padding:10px;margin-top:6px">' +
        '<div class="hint" style="margin-bottom:6px">预览（取前 3 个非空单元格）</div>' +
        (sample.length ? sample.map(function (v) {
          const parts = v.split(/,|\t/);
          return '<div style="font-family:var(--mono);font-size:11.5px;color:#4d5764">' + esc(v) +
            '  →  <b style="color:var(--brand-d)">' + parts.map(esc).join(' ｜ ') + '</b></div>';
        }).join('') : '<div class="hint">当前列没有可预览的内容。</div>') + '</div>';
    },
    onOpen: function (dlg) {
      const sep = dlg.querySelector('#tcSep'), row = dlg.querySelector('#tcOtherRow');
      if (sep && row) sep.addEventListener('change', function () { row.style.display = (sep.value === 'other') ? '' : 'none'; });
    },
    foot: [{ label: '取消' }, {
      label: '完成', cls: 'pri', fn: function (dlg) {
        const kind = dlg.querySelector('#tcSep').value;
        let sepRe;
        if (kind === 'tab') sepRe = /\t+/;
        else if (kind === 'comma') sepRe = /,+/;
        else if (kind === 'semicolon') sepRe = /;+/;
        else if (kind === 'space') sepRe = /\s+/;
        else {
          const ch = dlg.querySelector('#tcOther').value;
          if (!ch) { toast('请输入用作分隔符的字符'); return false; }
          sepRe = new RegExp(ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
        }
        if (!dlg.querySelector('#tcMerge').checked) sepRe = new RegExp(sepRe.source.replace('+', ''), 'g');
        if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return false; }
        const ns = normSel();
        let n = 0, cells = 0;
        pushUndo();
        for (let r = ns.r1; r <= ns.r2; r++) {
          const ct = getCell(r, ns.c1);
          if (!ct || ct.v === '' || ct.v == null) continue;
          const parts = String(ct.v).split(sepRe);
          if (parts.length < 2) continue;
          parts.forEach(function (p, i) {
            if (i === 0) { setCellInput(r, ns.c1, p); }
            else {
              const c = ns.c1 + i;
              if (c >= MAXC) return;
              setCellInput(r, c, p); cells++;
            }
          });
          n++;
        }
        return rsRecalcThen(function () {
          renderGrid();
          toast(n ? '已拆分 ' + n + ' 个单元格，新增 ' + cells + ' 个数据格' : '没有找到可拆分的内容');
        });
      }
    }]
  },

  /* ---------------- 关于 ---------------- */
  aboutDlg: {
    title: '关于 ReScrub-light', width: 520,
    body: function () {
      return '<div style="display:flex;gap:16px;align-items:flex-start">' +
        '<div style="flex:0 0 56px;height:56px;border-radius:12px;background:linear-gradient(160deg,#22b57e,#0a5c3e);' +
        'color:#fff;font-size:30px;font-weight:800;display:flex;align-items:center;justify-content:center">R</div>' +
        '<div style="flex:1"><div style="font-size:15px;font-weight:700;margin-bottom:2px">ReScrub-light（模块化工程版）</div>' +
        '<div class="hint">纯前端电子表格界面复刻 · 无需服务器、无需构建、可断网运行</div>' +
        '<div style="margin-top:10px;line-height:2;font-size:12.5px">' +
        '<div><b>技术栈</b>　原生 HTML5 / CSS3 / JavaScript，图表用 ECharts 5.6.0（本地化）</div>' +
        '<div><b>注册动作</b>　' + Object.keys(ACTIONS).length + ' 项 · 对话框 ' + Object.keys(DIALOGS).length + ' 支</div>' +
        '<div><b>单元格上限</b>　' + MAXR + ' 行 × ' + MAXC + ' 列</div>' +
        '<div><b>内置函数</b>　' + Object.keys(FN).length + ' 个（演示级实现）</div>' +
        '<div><b>数据持久化</b>　IndexedDB 真落盘，刷新回空白但可恢复</div>' +
        '</div></div></div>' +
        '<div class="hint" style="margin-top:12px;border-top:1px dashed var(--line-2);padding-top:10px">' +
        '本工程为界面与交互的教学 / 演示用途复刻，不与 WPS Office 存在任何关联；<br>' +
        '「保存」「打印」等命令在演示构建中只提供界面反馈，不产生真实文件或外部请求。</div>';
    },
    foot: [{ label: '确定', cls: 'pri' }]
  },

  /* ---------------- 快捷键指南 ---------------- */
  shortcutDlg: {
    title: '快捷键指南', width: 620,
    body: function () {
      const groups = [
        ['文件与编辑', [['Ctrl+S', '保存（界面反馈）'], ['Ctrl+C', '复制'], ['Ctrl+X', '剪切'], ['Ctrl+V', '粘贴'],
        ['Ctrl+Z', '撤销'], ['Ctrl+Y', '重做'], ['Ctrl+A', '全选'], ['Ctrl+F', '聚焦功能搜索框'],
        ['Ctrl+K', '插入超链接'], ['Ctrl+1', '设置单元格格式']]],
        ['录入与填充', [['F2', '进入编辑'], ['F4', '切换引用方式'], ['Delete', '清除内容'],
        ['Ctrl+D', '向下填充'], ['Ctrl+R', '向右填充'], ['Ctrl+E', '智能填充']]],
        ['导航', [['方向键', '移动活动单元格'], ['Enter', '下移（Shift+Enter 上移）'], ['Tab', '右移（Shift+Tab 左移）'],
        ['Home', '行首'], ['End', '行尾'], ['PageUp / PageDown', '翻页'], ['F5', '跳到本列第 1 行'], ['Esc', '取消编辑 / 关闭菜单']]],
        ['视图与诊断', [['Ctrl+0', '重置节点画布视图'], ['Ctrl+Shift+L', '整理节点布局'],
        ['Ctrl+Shift+G', '节点对齐网格'], ['Ctrl+Alt+L', '打开 / 关闭运行日志面板']]]
      ];
      return groups.map(function (g) {
        return '<div style="margin-bottom:12px"><div style="font-weight:700;color:var(--brand-d);margin-bottom:6px">' + esc(g[0]) + '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:4px 18px">' +
          g[1].map(function (k) {
            return '<div style="display:flex;gap:10px;align-items:center;font-size:12.5px">' +
              '<kbd style="font-family:var(--mono);background:#f2f4f7;border:1px solid var(--line-3);border-radius:4px;' +
              'padding:1px 6px;font-size:11.5px;white-space:nowrap">' + esc(k[0]) + '</kbd>' +
              '<span>' + esc(k[1]) + '</span></div>';
          }).join('') + '</div></div>';
      }).join('') +
        '<div class="hint" style="border-top:1px dashed var(--line-2);padding-top:10px">' +
        '输入框、下拉框聚焦或有对话框打开时，表格快捷键不生效，避免误触。</div>';
    },
    foot: [{ label: '关闭', cls: 'pri' }]
  },

  /* ---------------- 保护工作表 ---------------- */
  protectSheetDlg: {
    title: '保护工作表', width: 500,
    body: function () {
      const s = CS();
      return '<div class="frow"><label>保护对象</label><input class="inp" value="' + esc(s.name) + '" disabled></div>' +
        '<div class="frow"><label>密码</label><input class="inp" id="psPwd" type="password" placeholder="留空表示不设密码" autocomplete="new-password"></div>' +
        '<div class="frow"><label>确认密码</label><input class="inp" id="psPwd2" type="password" placeholder="再次输入密码" autocomplete="new-password"></div>' +
        '<div style="margin:6px 0 10px"><div style="font-weight:700;color:var(--brand-d);margin-bottom:6px">允许此工作表的所有用户</div>' +
        ['选中锁定单元格', '选中未锁定单元格', '设置单元格格式', '插入行', '删除行', '排序', '使用自动筛选']
          .map(function (t, i) {
            return '<label class="cfgck" style="margin-right:16px"><input type="checkbox" id="psA' + i + '" checked>' + t + '</label>';
          }).join('') + '</div>' +
        '<div class="hint">安全提示：密码只保存在当前工作表的内存状态中，不写入本地文件，刷新即失效；<br>' +
        '本工程为前端演示实现，保护不构成真正的访问控制。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const p1 = dlg.querySelector('#psPwd').value, p2 = dlg.querySelector('#psPwd2').value;
        if (p1 !== p2) { toast('两次输入的密码不一致'); return false; }
        pushUndo();
        const allow = [];
        for (let i = 0; i < 7; i++) if (dlg.querySelector('#psA' + i).checked) allow.push(i);
        CS().protect = { on: true, pwd: p1, allow: allow };
        renderGrid();
        toast('工作表保护已开启：锁定单元格将被拦截编辑（撤销请用「撤销工作表保护」）');
      }
    }]
  },

  /* W7：撤销工作表保护（两段式第二段） */
  unprotectSheetDlg: {
    title: '撤销工作表保护', width: 420,
    body: function () {
      const p = (CS().protect && CS().protect.pwd) ? '' : '<div class="hint">该工作表未设密码，直接撤销即可。</div>';
      return p + '<div class="frow"><label>密码</label><input class="inp" id="upPwd" type="password" placeholder="输入设置时填写的密码" autocomplete="new-password"></div>' +
        '<div class="hint">撤销后即可编辑锁定单元格；保护状态仅存于内存，刷新后自动失效。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const prot = CS().protect;
        if (!prot || !prot.on) { toast('工作表未处于保护状态'); return false; }
        if (prot.pwd && dlg.querySelector('#upPwd').value !== prot.pwd) { toast('密码不正确，无法撤销保护'); return false; }
        pushUndo();
        CS().protect = { on: false, pwd: '', allow: [] };
        if (typeof LOCK_RANGES !== 'undefined' && Array.isArray(LOCK_RANGES)) LOCK_RANGES.length = 0;
        renderGrid();
        toast('工作表保护已撤销（锁定区域一并解除）');
      }
    }]
  },

  /* ---------------- 数据透视表 ---------------- */
  pivotDlg: {
    title: '创建数据透视表', width: 520,
    body: function () {
      const ns = normSel();
      const cols = [];
      for (let c = ns.c1; c <= ns.c2 && cols.length < 12; c++) cols.push([String(c), colName(c) + ' 列']);
      return '<div class="hint" style="margin-bottom:10px">数据源：' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2) +
        '（' + (ns.r2 - ns.r1 + 1) + ' 行 × ' + (ns.c2 - ns.c1 + 1) + ' 列）</div>' +
        '<div class="frow"><label>行字段</label><select class="sel" id="pvRow">' + dlgOpts(cols, String(ns.c1)) + '</select></div>' +
        '<div class="frow"><label>列字段</label><select class="sel" id="pvCol">' + dlgOpts([['', '（无）']].concat(cols), '') + '</select></div>' +
        '<div class="frow"><label>值字段</label><select class="sel" id="pvVal">' + dlgOpts(cols, String(Math.min(ns.c2, ns.c1 + 1))) + '</select></div>' +
        '<div class="frow"><label>汇总方式</label><select class="sel" id="pvAgg">' +
        dlgOpts([['sum', '求和'], ['count', '计数'], ['mean', '平均值'], ['max', '最大值'], ['min', '最小值']], 'sum') + '</select></div>' +
        '<div class="frow"><label>放置位置</label><select class="sel" id="pvWhere">' +
        dlgOpts([['new', '新工作表'], ['cur', '当前工作表空白处']], 'new') + '</select></div>' +
        '<div class="hint">演示环境会生成「分组 + 汇总」两列的静态结果表并写入新工作表，不做交叉表与钻取。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const ns = normSel();
        const rc = parseInt(dlg.querySelector('#pvRow').value, 10);
        const vc = parseInt(dlg.querySelector('#pvVal').value, 10);
        const agg = dlg.querySelector('#pvAgg').value;
        pushUndo();
        const groups = {};
        for (let r = ns.r1 + 1; r <= ns.r2; r++) {
          const k = getCell(r, rc), v = getCell(r, vc);
          const key = k && k.v !== '' ? String(k.v) : '（空）';
          (groups[key] = groups[key] || []).push(v ? asNum(v.v) : null);
        }
        const keys = Object.keys(groups);
        if (!keys.length) { toast('没有可用于汇总的数据'); return false; }
        const aggName = { sum: '求和', count: '计数', mean: '平均值', max: '最大值', min: '最小值' }[agg];
        const name = '透视' + (sheets.length + 1);
        newSheetNamed(name);
        const t = CS();
        setCellInput(0, 0, colName(rc) + ' 列分组');
        setCellInput(0, 1, colName(vc) + ' 列' + aggName);
        keys.forEach(function (k, i) {
          const arr = groups[k].filter(function (x) { return x != null && !isNaN(x); });
          setCellInput(i + 1, 0, k);
          let out = 0;
          if (agg === 'count') out = arr.length;
          else if (arr.length) {
            if (agg === 'mean') out = arr.reduce(function (a, b) { return a + b; }, 0) / arr.length;
            else if (agg === 'max') out = Math.max.apply(null, arr);
            else if (agg === 'min') out = Math.min.apply(null, arr);
            else out = arr.reduce(function (a, b) { return a + b; }, 0);
          }
          setCellInput(i + 1, 1, String(Math.round(out * 1e6) / 1e6));
        });
        layout(); renderSheetTabs(); renderGrid();
        toast('已生成数据透视表到工作表「' + name + '」，共 ' + keys.length + ' 个分组');
      }
    }]
  }
};

/* =======================================================================
   系统设置表单
   ---------------------------------------------------------------------------
   由 js/bootstrap.js 的 settingsDlg 调用：body() 取 sysCfgBody()，
   按钮「应用 / 确定」调 collectSysCfg(dlg) + applySysCfg()（applySysCfg 定义在
   js/actions.js），「恢复默认」调 resetSysCfg()。
   ======================================================================= */
function sysCfgBody() {
  const c = SYS_CFG;
  const sec = function (title, inner) {
    return '<div class="cfgsec"><b>' + esc(title) + '</b>' + inner + '</div>';
  };
  const row = function (label, inner) { return '<div class="cfgrow"><label>' + esc(label) + '</label>' + inner + '</div>'; };
  const ck = function (id, text, on) {
    return '<label class="cfgck"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '>' + esc(text) + '</label>';
  };
  return sec('常规',
    row('界面语言', '<select class="sel" id="cfgLang">' + dlgOpts(['中文（简体）', '中文（繁體）', 'English'], c.lang) + '</select>') +
    row('默认字体', '<select class="sel" id="cfgFont">' + dlgOpts(SYS_FONTS, c.defaultFont) + '</select>') +
    row('默认字号', '<select class="sel" id="cfgSize">' + dlgOpts(SYS_SIZES, c.defaultSize) + '</select>') +
    row('启动时打开', '<select class="sel" id="cfgStartup">' + dlgOpts(['开始页', '最近编辑的文件', '空白工作簿'], c.startup) + '</select>')) +
    sec('界面显示',
      '<div>' + ck('cfgRibbon', '显示功能区', c.ribbon) + ck('cfgTabs', '显示选项卡', c.tabs) +
      ck('cfgEditbar', '显示编辑栏', c.editbar) + ck('cfgStatusbar', '显示状态栏', c.statusbar) + '</div>' +
      '<div style="margin-top:6px">' + ck('cfgGridlines', '显示网格线', c.gridlines) +
      ck('cfgHeadings', '显示行列标题', c.headings) + ck('cfgShowZero', '显示零值', c.showZero) +
      ck('cfgWrap', '自动换行', c.wrapText) + ck('cfgAnim', '界面动效', c.anim) + '</div>') +
    sec('缩放与视图',
      row('自适应缩放', '<select class="sel" id="cfgZoom">' +
        dlgOpts([['shrink', '仅缩小以适应窗口'], ['full', '完全自适应（可放大）'], ['off', '关闭自适应']], c.zoomMode) + '</select>')) +
    sec('编辑',
      row('回车后移动', '<select class="sel" id="cfgEnter">' + dlgOpts([['down', '向下'], ['up', '向上'], ['right', '向右'], ['none', '不动']], c.enterMove) + '</select>') +
      '<div>' + ck('cfgWarn', '覆盖前提示', c.warnOverwrite) + '</div>') +
    sec('计算',
      '<div>' + ck('cfgCalcWorker', '大范围计算交给后台线程（排序 / 大选区统计）', c.calcWorker) +
      '<span class="hint" style="margin-left:10px">（不可用时自动回退主线程，不影响结果）</span></div>') +
    sec('保存与备份',
      '<div>' + ck('cfgAutoSave', '启用自动保存', c.autoSave) +
      '<span class="hint" style="margin-left:10px">（改动后立即生效；工作簿存到浏览器本地存储，关闭页面后仍可恢复）</span></div>' +
      row('保存间隔', '<span style="display:flex;gap:8px;align-items:center"><input class="inp" id="cfgMin" value="' + c.autoSaveMin + '" style="flex:0 0 80px"><span class="hint">分钟</span></span>') +
      row('备份位置', '<input class="inp" value="浏览器本地存储（IndexedDB / localStorage）" disabled>')) +
    '<div class="hint" style="margin-top:10px">「缩放与视图」「界面显示」中的选项点击「应用」后立即生效；<br>' +
      '其余选项写入 SYS_CFG，刷新页面后回到默认值（本工程不做本地持久化）。</div>';
}

function collectSysCfg(dlg) {
  const v = function (id) { const e = dlg.querySelector('#' + id); return e ? e.value : ''; };
  const on = function (id) { const e = dlg.querySelector('#' + id); return e ? !!e.checked : false; };
  SYS_CFG.lang = v('cfgLang'); SYS_CFG.defaultFont = v('cfgFont'); SYS_CFG.defaultSize = v('cfgSize');
  SYS_CFG.startup = v('cfgStartup'); SYS_CFG.ribbon = on('cfgRibbon'); SYS_CFG.tabs = on('cfgTabs');
  SYS_CFG.editbar = on('cfgEditbar'); SYS_CFG.statusbar = on('cfgStatusbar');
  SYS_CFG.gridlines = on('cfgGridlines'); SYS_CFG.headings = on('cfgHeadings');
  SYS_CFG.showZero = on('cfgShowZero'); SYS_CFG.wrapText = on('cfgWrap'); SYS_CFG.anim = on('cfgAnim');
  SYS_CFG.zoomMode = v('cfgZoom'); SYS_CFG.enterMove = v('cfgEnter'); SYS_CFG.warnOverwrite = on('cfgWarn');
  SYS_CFG.autoSave = on('cfgAutoSave');
  SYS_CFG.calcWorker = on('cfgCalcWorker');
  /* S6.58：间隔只在有效正数时写入（0 / 负数 / 空 → 保留原值，避免静默回退到 10 分钟） */
  const m = parseInt(v('cfgMin'), 10); if (!isNaN(m) && m > 0) SYS_CFG.autoSaveMin = m;
  /* 备份位置在浏览器里固定为本地存储，「备份路径」输入框已改为只读说明，不再写回配置 */
  return SYS_CFG;
}

function resetSysCfg() {
  SYS_CFG.zoomMode = 'shrink'; SYS_CFG.gridlines = true; SYS_CFG.editbar = true;
  SYS_CFG.headings = true; SYS_CFG.statusbar = true; SYS_CFG.ribbon = true; SYS_CFG.tabs = true;
  SYS_CFG.defaultFont = '微软雅黑'; SYS_CFG.defaultSize = '11'; SYS_CFG.enterMove = 'down';
  SYS_CFG.wrapText = false; SYS_CFG.showZero = true; SYS_CFG.warnOverwrite = true;
  SYS_CFG.autoSave = false; SYS_CFG.autoSaveMin = 10; SYS_CFG.backupPath = 'C:\\Users\\WPS\\Backup';
  SYS_CFG.lang = '中文（简体）'; SYS_CFG.startup = '开始页'; SYS_CFG.anim = true;
  SYS_CFG.calcWorker = true;
  applySysCfg();
  return SYS_CFG;
}

/* =======================================================================
   S6.58 · 自动保存开关统一
   -----------------------------------------------------------------------
   历史问题：同一个「自动保存」散落三处入口、各说各话——
     · 备份中心「开启自动备份」写 SYS_CFG 并调度，但打开时不回读现值、档位只有 10/30/60；
     · 系统设置「保存与备份」写 SYS_CFG 却**不重新调度**（改完要刷新才生效），
       文案还停留在「演示环境只在内存中保存，此项仅记录设置」；
     · 选项设置「自动保存」是个无 id 的死复选框，确定只弹「已保存」，什么都不做。
   现在统一为**同一份 SYS_CFG.autoSave / autoSaveMin + 同一个应用点**：
     任何入口改动配置后都调用 beAutoSaveSchedule()（关闭即停表、开启即按新间隔重排），
     三处入口打开时都回读当前值，文案与真实行为一致。
   ======================================================================= */
const AUTO_SAVE_STEPS = [0, 10, 30, 60];   /* 备份中心快捷档位（分钟，0=关闭） */

/* 当前配置的分钟数：关闭返回 0，否则返回有效值（缺省 10） */
function autoSaveCurrentMinutes() {
  if (typeof SYS_CFG === 'undefined' || !SYS_CFG.autoSave) return 0;
  const m = SYS_CFG.autoSaveMin;
  return (typeof m === 'number' && m > 0) ? m : 10;
}
/* 下拉档位：标准档 + 当前值（系统设置里设的自定义分钟也出现，避免下拉一开就把它改回 10） */
function autoSaveStepList() {
  const cur = autoSaveCurrentMinutes();
  const list = AUTO_SAVE_STEPS.slice();
  if (cur && list.indexOf(cur) < 0) list.push(cur);
  return { list: list, cur: cur };
}
function autoSaveStepLabel(min) { return min <= 0 ? '关闭' : (min === 60 ? '每小时' : ('每 ' + min + ' 分钟')); }

/* 备份中心 body：回读当前配置，下拉选中现值 */
function backupBody() {
  const s = autoSaveStepList();
  const opts = s.list.map(function (m) {
    return '<option value="' + m + '"' + (m === s.cur ? ' selected' : '') + '>' + autoSaveStepLabel(m) + '</option>';
  }).join('');
  return '<div class="frow"><label>开启自动备份</label><select class="sel" id="bkAuto">' + opts + '</select></div>' +
    '<div class="frow"><label>备份位置</label><input class="inp" value="浏览器本地存储（IndexedDB / localStorage）" disabled></div>' +
    '<div class="hint">浏览器应用无法写入任意磁盘路径；自动备份会把工作簿存到本页面的本地存储中，关闭页面后仍可从「加载工作簿」恢复。</div>' +
    '<div class="hint">与「系统设置 → 保存与备份」「选项设置」是同一份设置，改动后立即生效。</div>';
}
/* 备份中心 确定：写配置 → 统一调度 → 返回如实文案 */
function backupApply(dlg) {
  const sel = dlg && dlg.querySelector ? dlg.querySelector('#bkAuto') : null;
  const min = sel ? parseInt(sel.value, 10) : 0;
  SYS_CFG.autoSave = !!(min > 0);
  if (min > 0) SYS_CFG.autoSaveMin = min;
  if (typeof beAutoSaveSchedule === 'function') beAutoSaveSchedule();
  return SYS_CFG.autoSave
    ? ('已开启自动保存：每 ' + SYS_CFG.autoSaveMin + ' 分钟一次（存到浏览器本地存储）。')
    : '已关闭自动保存。';
}

/* 选项设置 body：把原先无 id 的死复选框接到同一份配置 */
function optionsBody() {
  const c = typeof SYS_CFG !== 'undefined' ? SYS_CFG : {};
  const langOpts = ['中文（简体）', '中文（繁體）', 'English'].map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('');
  const fontOpts = (typeof SYS_FONTS !== 'undefined' ? SYS_FONTS : []).map(function (f) { return '<option>' + esc(f) + '</option>'; }).join('');
  const sizeOpts = (typeof SYS_SIZES !== 'undefined' ? SYS_SIZES : []).map(function (s) { return '<option>' + esc(s) + '</option>'; }).join('');
  return '<div class="frow"><label>界面语言</label><select class="sel">' + langOpts + '</select></div>' +
    '<div class="frow"><label>默认字体</label><select class="sel">' + fontOpts + '</select></div>' +
    '<div class="frow"><label>默认字号</label><select class="sel">' + sizeOpts + '</select></div>' +
    '<div class="frow"><label>显示选项</label><span style="display:flex;gap:12px;flex-wrap:wrap">' +
      '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>显示网格线</label>' +
      '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>显示编辑栏</label>' +
      '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>显示行列标题</label>' +
      '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="optAutoSave"' + (c.autoSave ? ' checked' : '') + '>自动保存</label>' +
    '</span></div>' +
    '<div class="hint">「自动保存」与「系统设置 → 保存与备份」「备份中心」是同一个开关，改动后立即生效。</div>' +
    '<div class="frow"><label>启动时打开</label><select class="sel"><option>开始页</option><option>最近编辑的文件</option><option>空白工作簿</option></select></div>';
}
/* 选项设置 确定：只处理自动保存一项（其余控件保持原有「仅界面入口」行为），返回如实文案 */
function optionsApply(dlg) {
  const ck = dlg && dlg.querySelector ? dlg.querySelector('#optAutoSave') : null;
  if (ck) SYS_CFG.autoSave = !!ck.checked;
  if (typeof beAutoSaveSchedule === 'function') beAutoSaveSchedule();
  return SYS_CFG.autoSave
    ? ('选项设置已保存；自动保存已开启：每 ' + SYS_CFG.autoSaveMin + ' 分钟一次（存到浏览器本地存储）。')
    : '选项设置已保存；自动保存已关闭。';
}

/* =======================================================================
   符号表（供 symbolDlg 使用）
   ======================================================================= */
const DLG_SYMBOLS = [
  { name: '常用符号', items: ['±', '×', '÷', '≈', '≠', '≤', '≥', '∞', '∑', '√', 'π', 'µ', '°', '′', '″', '©', '®', '™', '§', '¶', '†', '‡', '•', '…'] },
  { name: '货币与单位', items: ['￥', '$', '€', '£', '¢', '¤', '‰', '℃', '℉', 'Å', '㎏', '㎜', '㎡', '㏄', '№', '㈱', '㊣', '℡'] },
  { name: '标点与字母', items: ['、', '。', '「', '」', '『', '』', '（', '）', '《', '》', '—', '～', '·', '‘', '’', '“', '”', '…', '﹁', '﹂'] },
  { name: '数字与序号', items: ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', '½', '¼', '¾', '²', '³', '₁', '₂'] },
  { name: '箭头与形状', items: ['←', '→', '↑', '↓', '⇐', '⇒', '▲', '▼', '◆', '●', '○', '■', '□', '★', '☆', '♠', '♥', '♦', '♣', '✓', '✗', '☑', '☒'] }
];

