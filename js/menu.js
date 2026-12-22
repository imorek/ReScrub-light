/* ===========================================================================
 * menu.js —— 弹出菜单系统
 * ---------------------------------------------------------------------------
 *   - menuLayer / closeMenu() 菜单容器与关闭
 *   - menuHTML(items) 由数据生成菜单 HTML；showMenu(x,y,items) 定点弹出
 *   - showMenuFrom(anchor, name) 相对某个按钮弹出命名菜单
 *   - resolveMenu(name) 解析菜单（含子菜单名回填）
 *   - MENUS：全部下拉菜单的内容定义（对齐、数字格式、排序、筛选、条件格式等）
 * 菜单项支持的字段：label 文本、icon 图标、act 动作 id、key 快捷键提示、
 *   sep 分隔线、title 分组标题、menu 子菜单名、disabled 禁用。
 * 依赖：core.js、ribbon.js
 * =========================================================================== */
/* =======================================================================
   弹出菜单系统
   ======================================================================= */
const menuLayer = document.getElementById('menuLayer');
let curMenu = null;
function closeMenu() { $$('.menu,.ctx', menuLayer).forEach(n => n.remove()); curMenu = null; }
function menuHTML(items) {
  return items.map(function (it) {
    if (!it) return '';
    if (it.sep) return '<div class="msep"></div>';
    if (it.title) return '<div class="mtitle">' + it.title + '</div>';
    if (it.tiles) return '<div class="mgrid">' + it.tiles.map(t => '<button class="mtile" data-act="' + t.act + '" title="' + t.label + '">' + ico(t.icon, 15) + '<span style="margin-left:3px">' + t.label + '</span></button>').join('') + '</div>';
    return '<div class="mi' + (it.dis ? ' dis' : '') + '" data-act="' + (it.act || '') + '"' + (it.sub ? ' data-sub="1"' : '') + '>' +
      (it.checked !== undefined ? '<span class="cbox' + (it.checked ? ' on' : '') + '">' + (it.checked ? ico('check', 11) : '') + '</span>' : (it.icon ? ico(it.icon, 15) : '<span style="width:0"></span>')) +
      '<span style="flex:1">' + it.label + '</span>' +
      (it.key ? '<span class="k">' + it.key + '</span>' : '') +
      (it.sub ? ico('caret', 10) : '') + '</div>';
  }).join('');
}
/* S6.59：自适应缩放下菜单随 UI 同比例缩放。
   .wps 被 transform: scale(s) 时，按钮的视口坐标已含 s，而 menuLayer 在 .wps 外
   （fixed，无变换）——菜单若不缩放就会「按钮小、菜单大」且右缘钳制错位。
   给菜单自身施加同样的 scale（origin top left），锚点/尺寸全部落在视口坐标系，
   钳制直接用 window.innerWidth/Height。uiScale 由 actions.js applyAdaptiveScale 维护。 */
function showMenu(x, y, items) {
  closeMenu();
  const m = el('div', 'menu');
  m.innerHTML = menuHTML(items);
  menuLayer.appendChild(m);
  const sc = (typeof uiScale === 'number' && uiScale > 0) ? uiScale : 1;
  if (sc !== 1) { m.style.transformOrigin = 'top left'; m.style.transform = 'scale(' + sc + ')'; }
  m.style.left = Math.max(4, Math.min(x, window.innerWidth - m.offsetWidth * sc - 8)) + 'px';
  m.style.top = Math.max(4, Math.min(y, window.innerHeight - m.offsetHeight * sc - 8)) + 'px';
  m.addEventListener('mousedown', e => e.stopPropagation());
  m.addEventListener('click', function (e) {
    const mi = e.target.closest ? e.target.closest('.mi,.mtile') : null;
    if (!mi || mi.classList.contains('dis')) return;
    const act = mi.getAttribute('data-act');
    const subName = mi.getAttribute('data-subname');
    if (mi.hasAttribute('data-sub') && subName && MENUS[subName]) {
      e.stopPropagation();
      const r = mi.getBoundingClientRect();
      showMenu(r.right - 6, r.top - 4, resolveMenu(subName));
      return;
    }
    closeMenu();
    if (act) runAction(act, { from: 'menu', src: m });
  });
  curMenu = m;
  return m;
}
function showMenuFrom(anchor, name) {
  const r = anchor.getBoundingClientRect();
  /* S6.59：锚点必须真实可见——横向滚动区（.ribbon overflow-x:auto）里滚出视口的
     按钮 rect 仍在（甚至超出视口），直接锚定会把菜单甩到屏外。不可见则回退 .rb。 */
  const vw = window.innerWidth || 1440, vh = window.innerHeight || 900;
  const visible = r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
  if (!visible) {
    const rb = document.querySelector('.rb');
    if (rb && rb.getBoundingClientRect) {
      const rr = rb.getBoundingClientRect();
      showMenu(Math.max(4, rr.left), rr.bottom + 2, resolveMenu(name));
      return;
    }
  }
  showMenu(r.left, r.bottom + 2, resolveMenu(name));
}
/* S6.59：命名菜单的锚点解析——修复「弹窗位置不正确」。
   原实现 commands.js 里写死 document.querySelector('[data-menu="mXxx"]')，但这些按钮在
   index.html 里并不存在（ribbon 按钮只有 data-act），于是回退锚定整个 .rb 功能区，
   菜单甩到功能区左下角。解析顺序：
     ① ctx.src —— 调用方传入的真实元素（ribbon 按钮 / 上级菜单）
     ② .rb 内同名 data-menu 按钮（隐藏标签页里的按钮矩形为 0×0，跳过）
     ③ .rb 功能区（最后兜底）
   隐藏元素（width/height 为 0）一律跳过，避免菜单出现在左上角。 */
function menuAnchorVisible(a) {
  if (!a || !a.getBoundingClientRect) return false;
  const r = a.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}
function showMenuFor(name, ctx) {
  ctx = ctx || {};
  let anchor = menuAnchorVisible(ctx.src) ? ctx.src : null;
  if (!anchor) {
    const btn = document.querySelector('.rb [data-menu="' + name + '"]');
    anchor = menuAnchorVisible(btn) ? btn : null;
  }
  if (!anchor) anchor = document.querySelector('.rb') || document.body;
  showMenuFrom(anchor, name);
}
document.addEventListener('mousedown', function (e) {
  if (curMenu && !curMenu.contains(e.target)) closeMenu();
});
function resolveMenu(name) {
  const m = MENUS[name];
  return typeof m === 'function' ? m() : m;
}
/* 子菜单名回填 */
function subTag(items) { return items; }
/* ========================= 菜单内容 ========================= */
const MENUS = {
  mPaste: [
    { label: '粘贴', icon: 'paste', act: 'paste' },
    { label: '粘贴为数值', icon: 'numFmt', act: 'pasteValues' },
    { label: '粘贴为图片', icon: 'image', act: 'pastePic' },
    { label: '粘贴为链接', icon: 'link', act: 'pasteLink' },
    { sep: 1 },
    { label: '保持源格式', icon: 'brush', act: 'pasteKeep' },
    { label: '匹配目标格式', icon: 'tblStyle', act: 'pasteMatch' },
    { label: '仅粘贴边框', icon: 'cellFmt', act: 'pasteBorder' },
    { label: '无边框', icon: 'mergeOff', act: 'pasteNoBorder' },
    { sep: 1 },
    { label: '选择性粘贴…', icon: 'dots', act: 'pasteSpecial' },
    { label: '粘贴内容转置', icon: 'refresh', act: 'pasteTranspose' }
  ],
  mMerge: [
    { label: '合并单元格', icon: 'merge', act: 'mergeCells' },
    { label: '合并居中', icon: 'merge', act: 'mergeCenter' },
    { label: '合并相同单元格', icon: 'mergeOff', act: 'mergeSame' },
    { label: '跨列居中', icon: 'crossMerge', act: 'mergeAcross' },
    { label: '取消合并单元格', icon: 'mergeOff', act: 'unmergeCells' }
  ],
  mInsertCell: [
    { label: '插入单元格（活动单元格右移）', icon: 'arrow_r', act: 'insCellRight' },
    { label: '插入单元格（活动单元格下移）', icon: 'arrow_d', act: 'insCellDown' },
    { label: '插入行', icon: 'plus', act: 'insRow', key: 'Ctrl+Shift+R' },
    { label: '插入列', icon: 'plus', act: 'insCol' },
    { sep: 1 },
    { label: '插入单元格区域…', icon: 'grid', act: 'insRange' },
    { label: '插入工作表', icon: 'tblStyle', act: 'insSheet' },
    { label: '插入图表', icon: 'chart', act: 'insertChart' },
    { label: '插入数据透视表', icon: 'pivot', act: 'pivotCreate' }
  ],
  mDeleteCell: [
    { label: '删除单元格（下方单元格上移）', icon: 'arrow_l', act: 'delCellUp' },
    { label: '删除单元格（右侧单元格左移）', icon: 'arrow_l', act: 'delCellLeft' },
    { label: '删除行', icon: 'minus', act: 'delRow' },
    { label: '删除列', icon: 'minus', act: 'delCol' },
    { sep: 1 },
    { label: '删除所选行', icon: 'minus', act: 'delSelRows' },
    { label: '删除所选列', icon: 'minus', act: 'delSelCols' },
    { label: '删除工作表', icon: 'clear', act: 'delSheet' }
  ],
  mCellFmt: [
    { label: '设置单元格格式…', icon: 'cellFmt', act: 'openCellFormat' },
    { label: '自动调整列宽', icon: 'arrow_r', act: 'autoColWidth' },
    { label: '自动调整行高', icon: 'arrow_d', act: 'autoRowHeight' },
    { label: '默认列宽', icon: 'grid', act: 'defaultColWidth' },
    { sep: 1 },
    { label: '锁定单元格', icon: 'lock', act: 'lockCell' },
    { label: '解锁单元格', icon: 'unlock', act: 'unlockCell' },
    { label: '隐藏行', icon: 'eye', act: 'hideRow' },
    { label: '隐藏列', icon: 'eye', act: 'hideCol' },
    { label: '取消隐藏', icon: 'hideWin', act: 'unhideAll' },
    { sep: 1 },
    { label: '重命名工作表', icon: 'text', act: 'renameSheet' },
    { label: '移动或复制工作表…', icon: 'copy', act: 'moveSheet' },
    { label: '工作表标签颜色', icon: 'fillColor', act: 'tabColor' }
  ],
  mFill: [
    { label: '向下填充', icon: 'arrow_d', act: 'fillDown', key: 'Ctrl+D' },
    { label: '向右填充', icon: 'arrow_r', act: 'fillRight', key: 'Ctrl+R' },
    { label: '向上填充', icon: 'arrow_d', act: 'fillUp' },
    { label: '向左填充', icon: 'arrow_l', act: 'fillLeft' },
    { sep: 1 },
    { label: '序列…', icon: 'sort', act: 'fillSeries' },
    { label: '日期序列', icon: 'date', act: 'fillDateSeries' },
    { label: '等差数列', icon: 'numFmt', act: 'fillArith' },
    { label: '等比数列', icon: 'chart', act: 'fillGeo' },
    { sep: 1 },
    { label: '智能填充', icon: 'spark', act: 'flashFill', key: 'Ctrl+E' },
    { label: '两端对齐', icon: 'alignC', act: 'fillJustify' },
    { label: '仅填充格式', icon: 'brush', act: 'fillFormatOnly' },
    { label: '不带格式填充', icon: 'fill', act: 'fillNoFormat' }
  ],
  mClear: [
    { label: '全部清除', icon: 'clear', act: 'clearAll' },
    { label: '清除格式', icon: 'brush', act: 'clearFormat' },
    { label: '清除内容', icon: 'minus', act: 'clearContent' },
    { label: '清除批注', icon: 'comment', act: 'clearComment' },
    { label: '清除超链接', icon: 'link', act: 'clearLink' },
    { label: '清除筛选', icon: 'filter', act: 'filterClear' },
    { label: '清除验证圈', icon: 'validate', act: 'clearCircle' }
  ],
  mSort: [
    { label: '升序', icon: 'sortUp', act: 'sortAsc' },
    { label: '降序', icon: 'sortDown', act: 'sortDesc' },
    { label: '自定义排序…', icon: 'sort', act: 'sortCustom' },
    { sep: 1 },
    { label: '按行排序', icon: 'sort', act: 'sortByRow' },
    { label: '按列排序', icon: 'sort', act: 'sortByCol' },
    { label: '排序和筛选…', icon: 'filter', act: 'sortFilterDlg' }
  ],
  mFind: [
    { label: '查找…', icon: 'find', act: 'openFind', key: 'Ctrl+F' },
    { label: '替换…', icon: 'replace', act: 'openReplace', key: 'Ctrl+H' },
    { label: '定位…', icon: 'arrow_r', act: 'openGoto', key: 'Ctrl+G' },
    { label: '转到', icon: 'arrow_d', act: 'openGoto' },
    { sep: 1 },
    { label: '查找格式…', icon: 'fontColor', act: 'findFormat' },
    { label: '替换格式…', icon: 'brush', act: 'replaceFormat' }
  ],
  mCondFmt: [
    { title: '突出显示单元格规则' },
    { label: '大于…', icon: 'arrow_r', act: 'cfGreater' },
    { label: '小于…', icon: 'arrow_l', act: 'cfLess' },
    { label: '介于…', icon: 'numFmt', act: 'cfBetween' },
    { label: '等于…', icon: 'check', act: 'cfEqual' },
    { label: '文本包含…', icon: 'text', act: 'cfText' },
    { label: '发生日期…', icon: 'date', act: 'cfDate' },
    { label: '重复值…', icon: 'copy', act: 'cfDup' },
    { sep: 1 },
    { title: '项目选取规则' },
    { label: '最大的 10 项…', icon: 'sortUp', act: 'cfTop10' },
    { label: '最小的 10 项…', icon: 'sortDown', act: 'cfBottom10' },
    { label: '高于平均值…', icon: 'chart', act: 'cfAboveAvg' },
    { label: '低于平均值…', icon: 'chart', act: 'cfBelowAvg' },
    { sep: 1 },
    { title: '数据条 / 色阶 / 图标集' },
    { label: '渐变填充数据条', icon: 'chart', act: 'cfDataBarGrad' },
    { label: '实心填充数据条', icon: 'chart', act: 'cfDataBarSolid' },
    { label: '三色刻度色阶', icon: 'condFmt', act: 'cfScale3' },
    { label: '双色刻度色阶', icon: 'condFmt', act: 'cfScale2' },
    { label: '图标集', icon: 'iconlib', act: 'cfIconSet' },
    { sep: 1 },
    { label: '新建规则…', icon: 'plus', act: 'cfNew' },
    { label: '清除规则', icon: 'clear', act: 'cfClear' },
    { label: '管理规则…', icon: 'gear', act: 'cfManage' }
  ],
  mTblStyle: [
    { title: '浅色系' },
    { tiles: [{ label: '浅蓝', icon: 'tblStyle', act: 'ts_L0' }, { label: '浅灰', icon: 'tblStyle', act: 'ts_L1' }, { label: '浅橙', icon: 'tblStyle', act: 'ts_L2' }] },
    { title: '中等色系' },
    { tiles: [{ label: '蓝调', icon: 'tblStyle', act: 'ts_M0' }, { label: '灰调', icon: 'tblStyle', act: 'ts_M1' }, { label: '橙调', icon: 'tblStyle', act: 'ts_M2' }] },
    { title: '深色系' },
    { tiles: [{ label: '深蓝', icon: 'tblStyle', act: 'ts_D0' }, { label: '深灰', icon: 'tblStyle', act: 'ts_D1' }, { label: '深褐', icon: 'tblStyle', act: 'ts_D2' }] },
    { sep: 1 },
    { label: '新建表格样式…', icon: 'plus', act: 'tsNew' },
    { label: '转换为区域', icon: 'merge', act: 'tsToRange' },
    { label: '汇总行', icon: 'subtotal', act: 'tsSummaryRow' },
    { label: '带汇总行的表格样式', icon: 'subtotal', act: 'tsSummaryStyle' }
  ],
  mCellStyle: [
    { title: '好、差和适中' },
    { label: '常规', icon: 'cellStyle', act: 'csNormal' },
    { label: '好', icon: 'cellStyle', act: 'csGood' },
    { label: '适中', icon: 'cellStyle', act: 'csNeutral' },
    { label: '差', icon: 'cellStyle', act: 'csBad' },
    { sep: 1 },
    { title: '数据和模型' },
    { label: '强调文本', icon: 'cellStyle', act: 'csAccent' },
    { label: '标题', icon: 'cellStyle', act: 'csHeading' },
    { label: '检查单元格', icon: 'cellStyle', act: 'csCheck' },
    { label: '解释性文本', icon: 'cellStyle', act: 'csExplain' },
    { sep: 1 },
    { title: '标题和汇总' },
    { label: '汇总', icon: 'cellStyle', act: 'csTotal' },
    { label: '链接单元格', icon: 'cellStyle', act: 'csLink' },
    { label: '注释', icon: 'cellStyle', act: 'csNote' },
    { sep: 1 },
    { label: '新建单元格样式…', icon: 'plus', act: 'csNew' },
    { label: '合并样式…', icon: 'merge', act: 'csMerge' }
  ],
  mInsertFn: [
    { k: 'tiles' },
  ].slice(0, 0),
  mFnMore: [
    { label: '统计', icon: 'chart', act: 'fnPick:统计' },
    { label: '工程', icon: 'gear', act: 'fnPick:工程' },
    { label: '信息', icon: 'question', act: 'fnPick:信息' },
    { label: '兼容性', icon: 'refresh', act: 'fnPick:兼容性' },
    { label: 'Web', icon: 'link', act: 'fnPick:Web' },
    { label: '三角函数', icon: 'sum', act: 'fnPick:三角函数' }
  ],
  mAutoSum: [
    { label: '求和', icon: 'sum', act: 'autoSumFn' },
    { label: '平均值', icon: 'chart', act: 'autoAvg' },
    { label: '计数', icon: 'numFmt', act: 'autoCount' },
    { label: '最大值', icon: 'sortUp', act: 'autoMax' },
    { label: '最小值', icon: 'sortDown', act: 'autoMin' },
    { sep: 1 },
    { label: '其他函数…', icon: 'fx', act: 'insertFn' }
  ],
  mCalcOptions: [
    { label: '自动', icon: 'refresh', act: 'calcAuto', checked: 1 },
    { label: '手动', icon: 'gear', act: 'calcManual' },
    { sep: 1 },
    { label: '重新计算工作簿（F9）', icon: 'refresh', act: 'calcNow' }
  ],
  mUseInFormula: [
    { label: '粘贴名称…', icon: 'paste', act: 'pasteName' },
    { label: '在当前工作簿中的名称列表', icon: 'nameMgr', act: 'listNames' }
  ],
  mPasteName: [
    { label: '粘贴名称列表', icon: 'paste', act: 'pasteNameList' }
  ],
  mErrCheck: [
    { label: '错误检查…', icon: 'errCheck', act: 'openErrCheck' },
    { label: '追踪错误', icon: 'trace', act: 'traceErr' },
    { label: '循环引用', icon: 'refresh', act: 'checkCircular' }
  ],
  mSimulate: [
    { label: '方案管理器…', icon: 'briefcase', act: 'dlgScenario' },
    { label: '单变量求解…', icon: 'simulate', act: 'dlgGoalSeek' },
    { label: '模拟运算表…', icon: 'grid', act: 'dlgDataTable' }
  ],
  mPivotCreate: [
    { label: '插入数据透视表…', icon: 'pivot', act: 'pivotCreate' },
    { label: '推荐的数据透视表', icon: 'star', act: 'pivotRecommend' },
    { label: '数据透视表字段面板', icon: 'grid', act: 'pivotFields' }
  ],
  mGroup: [
    { label: '组合', icon: 'group', act: 'groupSel' },
    { label: '自动建立分级显示', icon: 'subtotal', act: 'autoOutline' },
    { label: '显示明细数据', icon: 'plus', act: 'showDetail' }
  ],
  mUngroup: [
    { label: '取消组合', icon: 'ungroup', act: 'ungroupSel' },
    { label: '清除分级显示', icon: 'clear', act: 'clearOutline' },
    { label: '隐藏明细数据', icon: 'minus', act: 'hideDetail' }
  ],
  mTranslate: [
    { label: '翻译所选内容…', icon: 'translate', act: 'dlgTranslate' },
    { label: '翻译整个文档', icon: 'text', act: 'translateDoc' },
    { label: '翻译选项…', icon: 'gear', act: 'dlgTranslateOpt' }
  ],
  mZhConvert: [
    { label: '转换成简体中文', icon: 'translate', act: 'toSimplified' },
    { label: '转换成繁体中文', icon: 'translate', act: 'toTraditional' }
  ],
  mProtectBook: [
    { label: '保护工作簿结构…', icon: 'lockBook', act: 'protectStruct' },
    { label: '保护工作簿窗口…', icon: 'lock', act: 'protectWindow' },
    { label: '撤销工作簿保护', icon: 'unlock', act: 'unprotectBook' }
  ],
  mAllowEdit: [
    { label: '允许用户编辑区域…', icon: 'unlock', act: 'allowEditRanges' },
    { label: '新建…', icon: 'plus', act: 'allowEditNew' },
    { label: '保护工作表', icon: 'lock', act: 'protectSheet' }
  ],
  mRevisions: [
    { label: '突出显示修订…', icon: 'showFormula', act: 'hightlightRevisions' },
    { label: '接受/拒绝修订…', icon: 'check', act: 'dlgRevisions' },
    { label: '共享工作簿…', icon: 'shareBook', act: 'shareWorkbook' }
  ],
  mZoom: [
    { label: '200%', act: 'zoom:200' }, { label: '150%', act: 'zoom:150' },
    { label: '125%', act: 'zoom:125' }, { label: '100%', act: 'zoom:100' },
    { label: '75%', act: 'zoom:75' }, { label: '50%', act: 'zoom:50' },
    { sep: 1 }, { label: '自定义…', icon: 'zoom', act: 'dlgZoom' },
    { label: '全屏显示', icon: 'fullScreen', act: 'fullScreen' }
  ],
  mFreeze: [
    { label: '冻结首行', icon: 'freeze', act: 'freezeFirstRow' },
    { label: '冻结首列', icon: 'freeze', act: 'freezeFirstCol' },
    { label: '冻结拆分窗格', icon: 'freeze', act: 'freezeAtSel' },
    { sep: 1 },
    { label: '取消冻结窗格', icon: 'unlock', act: 'unfreeze' }
  ],
  mArrange: [
    { label: '水平并排', icon: 'arrange', act: 'arrangeH' },
    { label: '垂直并排', icon: 'arrange', act: 'arrangeV' },
    { label: '层叠', icon: 'arrange', act: 'arrangeCascade' },
    { label: '全部重排', icon: 'arrange', act: 'arrangeAll' }
  ],
  mSwitchWin: [
    { label: '工作簿1:1', act: 'switchWin1' },
    { label: '工作簿1:2', act: 'switchWin2' },
    { label: '新建窗口', icon: 'newWin', act: 'newWindow' }
  ],
  mMacro: [
    { label: '查看宏…', icon: 'eye', act: 'viewMacros' },
    { label: '录制宏…', icon: 'mic', act: 'recordMacro' },
    { label: '宏安全性', icon: 'lock', act: 'macroSecurity' },
    { label: 'VBA 编辑器', icon: 'plugin', act: 'vbaEditor' }
  ],
  mPdfTool: [
    { label: 'PDF 转 Excel', icon: 'pdfTool', act: 'pdf2xls' },
    { label: 'PDF 转 Word', icon: 'doc2', act: 'pdf2doc' },
    { label: '合并 PDF', icon: 'merge', act: 'pdfMerge' },
    { label: '拆分 PDF', icon: 'mergeOff', act: 'pdfSplit' }
  ],
  mTableTool: [
    { label: '拆分表格', icon: 'mergeOff', act: 'splitTable' },
    { label: '合并表格', icon: 'merge', act: 'mergeTable' },
    { label: '文本转表格', icon: 'grid', act: 'text2table' },
    { label: '表格转文本', icon: 'text', act: 'table2text' }
  ],
  mAddin: [
    { label: '加载项商店', icon: 'plugin', act: 'addinStore' },
    { label: '管理加载项', icon: 'gear', act: 'addinManage' },
    { label: '开发者工具', icon: 'keyboard', act: 'devTools' }
  ],
  mHeadFoot: [
    { label: '页眉…', icon: 'heading', act: 'headAdd' },
    { label: '页脚…', icon: 'heading', act: 'footAdd' },
    { label: '页码…', icon: 'numFmt', act: 'pageNum' },
    { label: '自定义页眉页脚', icon: 'text', act: 'headFootCustom' }
  ],
  mPicture: [
    { label: '本地图片…', icon: 'image', act: 'insPictureFile' },
    { label: '在线图片…', icon: 'link', act: 'insPictureOnline' },
    { label: '屏幕截图', icon: 'screenshot', act: 'screenshot' },
    { label: '图片素材库', icon: 'star', act: 'picLibrary' }
  ],
  mShape: [
    { title: '最近使用的形状' },
    { tiles: [{ label: '矩形', icon: 'shapes', act: 'shapeRect' }, { label: '椭圆', icon: 'shapes', act: 'shapeOval' }, { label: '直线', icon: 'minus', act: 'shapeLine' }] },
    { label: '更多形状…', icon: 'shapes', act: 'shapeMore' }
  ],
  mChart: [
    { label: '柱形图', icon: 'chart', act: 'chartBar' },
    { label: '折线图', icon: 'chart', act: 'chartLine' },
    { label: '饼图', icon: 'chart', act: 'chartPie' },
    { label: '条形图', icon: 'chart', act: 'chartBarH' },
    { label: '面积图', icon: 'chart', act: 'chartArea' },
    { label: '散点图', icon: 'chart', act: 'chartScatter' },
    { label: '雷达图', icon: 'chart', act: 'chartRadar' },
    { sep: 1 },
    { label: '图表设计 / 推荐图表…', icon: 'star', act: 'chartRecommend' }
  ],
  mTbox: [
    { label: '横向文本框', icon: 'tbox', act: 'tboxH' },
    { label: '竖向文本框', icon: 'tbox', act: 'tboxV' },
    { label: '智能图形', icon: 'iconlib', act: 'smartart' }
  ],
  mWordart: [
    { label: '渐变填充', icon: 'wordart', act: 'artGrad' },
    { label: '纹理填充', icon: 'wordart', act: 'artTexture' },
    { label: '阴影效果', icon: 'wordart', act: 'artShadow' },
    { label: '艺术字样式库…', icon: 'star', act: 'artGallery' }
  ],
  mSymbol: [
    { label: '常用符号', icon: 'symbol', tiles: [] },
    { label: '插入特殊符号…', icon: 'text', act: 'dlgSymbol' },
    { label: '插入公式符号', icon: 'equation', act: 'eqMenu' }
  ],
  mEqMenu: [
    { label: '公式编辑器…', icon: 'equation', act: 'eqEditor' },
    { label: '插入函数公式', icon: 'fx', act: 'insertFn' },
    { label: '显示公式', icon: 'showFormula', act: 'showFormulas' }
  ],
  mTableIns: [
    { label: '插入表格…', icon: 'grid', act: 'insTable' },
    { label: '绘制表格', icon: 'tableTool', act: 'drawTable' },
    { label: '转换为区域', icon: 'merge', act: 'tsToRange' },
    { label: '表格样式库', icon: 'tblStyle', act: 'tblStyleLib' }
  ],
  mIconLib: [
    { label: '图标库…', icon: 'iconlib', act: 'iconLibrary' },
    { label: '插入图标', icon: 'plus', act: 'insIcon' }
  ]
};
MENUS.mInsertFn = [
  { title: '插入函数' },
  { label: '常用函数：SUM / AVERAGE / MAX / MIN', icon: 'sum', act: 'insertFn' },
  { label: '打开「插入函数」对话框…', icon: 'fx', act: 'insertFn' }
];
MENUS.mInsertFn = MENUS.mInsertFn;
