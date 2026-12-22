/* ===========================================================================
 * ribbon.js —— 功能区（Ribbon）数据与渲染
 * ---------------------------------------------------------------------------
 * 职责：
 *   1. 定义功能区的全部静态数据：字体列表、字号列表、数字格式列表、函数分类、
 *      以及 RIBBON 各选项卡的分组结构（RIBBON[tabId] = [分组...]）。
 *   2. 提供三种按钮声明快捷函数：
 *        B(id, icon, label, opt) 大按钮（图标在上、文字在下）
 *        S(id, icon, label, opt) 小按钮（图标 + 文字横排）
 *        T(id, icon, label, opt) 纯图标按钮（tiny）
 *      opt 可带：menu（点击弹出某菜单）、arrow（显示下拉小三角）、w（最小宽度）
 *   3. renderRibbon(tabId) 把数据渲染成 HTML 字符串；子函数
 *      renderBtnBig / renderBtnSmall / renderField 分别生成大按钮、小按钮、下拉框。
 * 新增一个功能区按钮：在 RIBBON 对应分组里 B()/S()/T() 加一条，
 *   再在 js/commands.js 的 ACTIONS 里注册同 id 的处理函数即可。
 * 依赖：core.js（ico 图标）
 * =========================================================================== */
/* ========================= 功能区数据 ========================= */
const SYS_FONTS = ['宋体', '黑体', '微软雅黑', '楷体', '仿宋', '华文中宋', '方正姚体', '等线', 'Arial', 'Calibri', 'Times New Roman', 'Courier New', 'Verdana', 'Georgia'];
const SYS_SIZES = ['9', '10', '10.5', '11', '12', '14', '16', '18', '20', '22', '24', '26', '28', '36', '48', '72'];
const NUM_FMT_OPTS = ['常规', '数值', '货币', '会计专用', '短日期', '长日期', '时间', '百分比', '分数', '科学记数', '文本', '特殊'];
const FN_CATS = [
  { id: 'fnRecent', label: '最近使用的函数', icon: 'history' },
  { id: 'fnFin', label: '财务', icon: 'currency' },
  { id: 'fnLogic', label: '逻辑', icon: 'equation' },
  { id: 'fnText', label: '文本', icon: 'text' },
  { id: 'fnDate', label: '日期与时间', icon: 'date' },
  { id: 'fnLookup', label: '查找与引用', icon: 'find' },
  { id: 'fnMath', label: '数学与三角函数', icon: 'sum' },
  { id: 'fnStat', label: '统计', icon: 'chart' },
  { id: 'fnEng', label: '工程', icon: 'gear' },
  { id: 'fnInfo', label: '信息', icon: 'question' },
  { id: 'fnCompat', label: '兼容性', icon: 'refresh' },
  { id: 'fnWeb', label: 'Web', icon: 'link' }
];
const B = (id, icon, label, opt) => Object.assign({ k: 'big', id: id, icon: icon, label: label }, opt || {});
const S = (id, icon, label, opt) => Object.assign({ k: 'sm', id: id, icon: icon, label: label }, opt || {});
const T = (id, icon, label, opt) => Object.assign({ k: 'tiny', id: id, icon: icon, label: label }, opt || {});
const L = (id, label) => ({ k: 'lab', id: id, label: label });
const AR = { arrow: true };
const RIBBON = {
  home: [
    { name: '剪贴板', items: [
      B('paste', 'paste', '粘贴', { menu: 'mPaste', arrow: true }),
      { k: 'col', rows: [[S('cut', 'cut', '剪切')], [S('copy', 'copy', '复制')], [S('brush', 'brush', '格式刷')]] }
    ] },
    { name: '字体', items: [
      { k: 'col', rows: [
        [{ k: 'sel', id: 'fontName', w: 90, opts: SYS_FONTS }, { k: 'sel', id: 'fontSize', w: 50, opts: SYS_SIZES }],
        [T('bold', 'bold', '加粗'), T('italic', 'italic', '倾斜'), T('underline', 'underline', '下划线'), T('strike', 'strike', '删除线'), T('fontColor', 'fontColor', '字体颜色'), T('fillColor', 'fillColor', '填充颜色')],
        [S('pinyin', 'pinyin', '拼音指南'), S('fontUp', 'fontUp', '增大字号'), S('fontDown', 'fontDown', '缩小字号'), S('clearFmt', 'clear', '清除格式')]
      ] }
    ] },
    { name: '对齐', items: [
      { k: 'col', rows: [
        [T('alignL', 'alignL', '左对齐'), T('alignC', 'alignC', '居中'), T('alignR', 'alignR', '右对齐'), T('wrapText', 'wrap', '自动换行'), T('mergeCell', 'merge', '合并居中', { menu: 'mMerge', arrow: true })],
        [T('alignT', 'alignT', '顶端对齐'), T('alignM', 'alignM', '垂直居中'), T('alignB', 'alignB', '底端对齐'), S('incIndent', 'arrow_r', '增加缩进'), S('decIndent', 'arrow_l', '减少缩进')],
        [S('textDir', 'translate', '文字方向'), S('rotateText', 'refresh', '旋转文字'), S('shrinkFit', 'fontDown', '缩小字体填充')]
      ] }
    ] },
    { name: '数字', items: [
      { k: 'col', rows: [
        [{ k: 'sel', id: 'numFmt', w: 74, opts: NUM_FMT_OPTS },
         T('fmtCurrency', 'currency', '货币'), T('fmtPercent', 'percent', '百分比'), T('fmtComma', 'comma', '千位分隔')],
        [S('incDecimal', 'incDot', '增加小数位'), S('decDecimal', 'decDot', '减少小数位'), T('fmtDate', 'date', '日期'), T('fmtTime', 'history', '时间')]
      ] }
    ] },
    { name: '样式', items: [
      B('condFmt', 'condFmt', '条件格式', { menu: 'mCondFmt', arrow: true, w: 62 }),
      B('tblStyle', 'tblStyle', '套用表格样式', { menu: 'mTblStyle', arrow: true, w: 76 }),
      B('cellStyle', 'cellStyle', '单元格样式', { menu: 'mCellStyle', arrow: true, w: 68 })
    ] },
    { name: '单元格', items: [
      B('insCellMenu', 'insCell', '插入', { menu: 'mInsertCell', arrow: true, w: 50 }),
      B('delCellMenu', 'delCell', '删除', { menu: 'mDeleteCell', arrow: true, w: 50 }),
      B('cellFmtMenu', 'cellFmt', '格式', { menu: 'mCellFmt', arrow: true, w: 50 })
    ] },
    { name: '编辑', items: [
      B('autoSum', 'sum', '自动求和'),
      B('fillMenu', 'fill', '填充', { menu: 'mFill', arrow: true, w: 50 }),
      B('clearMenu', 'clear', '清除', { menu: 'mClear', arrow: true, w: 50 }),
      B('sortMenu', 'sort', '排序', { menu: 'mSort', arrow: true, w: 50 }),
      B('findMenu', 'find', '查找', { menu: 'mFind', arrow: true, w: 50 })
    ] }
  ],
  insert: [
    { name: '插入对象', items: [
      B('pivotMenu', 'pivot', '数据透视表'), B('tableMenu', 'grid', '表格', { menu: 'mTableIns', arrow: true }),
      B('picMenu', 'picture', '图片', { menu: 'mPicture', arrow: true }), B('shapeMenu', 'shapes', '形状', { menu: 'mShape', arrow: true }),
      B('iconMenu', 'iconlib', '图标'), B('chartMenu', 'chart', '图表', { menu: 'mChart', arrow: true }),
      B('tboxMenu', 'tbox', '文本框', { menu: 'mTbox', arrow: true }), B('wordartMenu', 'wordart', '艺术字', { menu: 'mWordart', arrow: true }),
      B('symbolMenu', 'symbol', '符号', { menu: 'mSymbol', arrow: true }), B('eqMenu', 'equation', '公式', { menu: 'mEqMenu', arrow: true })
    ] },
    { name: '页眉页脚', items: [
      B('headFootMenu', 'headFoot', '页眉页脚', { menu: 'mHeadFoot', arrow: true }),
      { k: 'col', rows: [[S('headAdd', 'heading', '页眉')], [S('footAdd', 'heading', '页脚')], [S('pageNum', 'numFmt', '页码')]] }
    ] },
    { name: '链接与对象', items: [
      B('hyperlink', 'link', '超链接'), B('newComment', 'comment', '批注'),
      { k: 'col', rows: [[S('objectIns', 'object', '对象')], [S('screenshot', 'screenshot', '屏幕截图')], [S('sparkline', 'spark', '迷你图')]] }
    ] }
  ],
  page: [
    { name: '页面设置', items: [
      B('paperSize', 'pageSize', '纸张大小'), B('paperOrient', 'orient', '纸张方向'),
      B('marginMenu', 'margin', '页边距'), B('printAreaMenu', 'printArea', '打印区域'),
      B('printTitleMenu', 'printTitle', '打印标题'), B('bgMenu', 'bg', '背景')
    ] },
    { name: '打印与视图', items: [
      B('printPreview', 'eye', '打印预览'), B('doPrint', 'doc2', '打印'), B('pageBreakView', 'breakView', '分页预览'),
      B('pageLayoutView', 'pageView', '页面视图'),
      { k: 'col', rows: [[S('printGridlines', 'gridline', '网格线')], [S('printHeadings', 'heading', '标题')], [S('printScaleSet', 'scalePage', '缩放')]] }
    ] },
    { name: '工作表选项', items: [
      { k: 'col', rows: [[S('viewGridlines', 'gridline', '显示网格线')], [S('viewHeadings', 'heading', '显示标题')], [S('viewFormulaBar', 'formulaBar', '显示编辑栏')]] }
    ] }
  ],
  formula: [
    { name: '函数库', items: [
      B('insertFn', 'fx', '插入函数'), B('autoSum', 'sum', '自动求和', { menu: 'mAutoSum', arrow: true }),
      { k: 'col', rows: [
        [S('fnRecent', 'history', '最近使用'), S('fnFin', 'currency', '财务'), S('fnLogic', 'equation', '逻辑')],
        [S('fnText', 'text', '文本'), S('fnDate', 'date', '日期与时间'), S('fnLookup', 'find', '查找与引用')],
        [S('fnMath', 'sum', '数学与三角函数'), S('fnStat', 'chart', '统计'), S('fnMore', 'dots', '其他函数', { menu: 'mFnMore', arrow: true })]
      ] }
    ] },
    { name: '定义的名称', items: [
      B('nameMgr', 'nameMgr', '名称管理器'), B('defineName', 'defineName', '定义名称'),
      { k: 'col', rows: [[S('useInFormula', 'arrow_r', '用于公式', { menu: 'mUseInFormula', arrow: true })], [S('pasteName', 'paste', '粘贴名称', { menu: 'mPasteName', arrow: true })], [S('createNames', 'plus', '根据所选内容创建')]] }
    ] },
    { name: '公式审核', items: [
      B('tracePrecedents', 'trace', '追踪引用单元格'), B('traceDependents', 'trace', '追踪从属单元格'),
      { k: 'col', rows: [[S('removeArrows', 'minus', '移去箭头')], [S('showFormulas', 'showFormula', '显示公式')], [S('errCheck', 'errCheck', '错误检查', { menu: 'mErrCheck', arrow: true })]] },
      { k: 'col', rows: [[S('formulaEval', 'calcOpt', '公式求值')], [S('watchWindow', 'eye', '监视窗口')], [S('calcSheetNow', 'refresh', '重新计算')]] }
    ] },
    { name: '计算', items: [
      B('calcOptions', 'calcOpt', '计算选项', { menu: 'mCalcOptions', arrow: true }), B('calcNow', 'refresh', '开始计算')
    ] }
  ],
  data: [
    { name: '获取与转换', items: [
      B('dataImport', 'openFile', '导入数据'), B('fileExportCsv2', 'tableTool', '导出 CSV'), B('memDiag', 'gear', '内存诊断')
    ] },
    { name: '排序与筛选', items: [
      B('sortCustom', 'sort', '排序'), B('filterAuto', 'filter', '筛选'),
      { k: 'col', rows: [
        [S('sortAscBtn', 'sortUp', '升序'), S('sortDescBtn', 'sortDown', '降序')],
        [S('filterClear', 'filter', '清除'), S('filterReapply', 'refresh', '重新应用')],
        [S('filterAdvanced', 'advFilter', '高级筛选')]
      ] }
    ] },
    { name: '数据工具', items: [
      B('textToCol', 'grid', '分列'), B('flashFill', 'spark', '智能填充'), B('dataValidate', 'validate', '数据验证'),
      B('consolidate', 'consolidate', '合并计算'), B('simulateMenu', 'simulate', '模拟分析', { menu: 'mSimulate', arrow: true }),
      B('pivotCreate', 'pivot', '数据透视表'), B('dataBoost', 'cloud', '数据增强'), B('dbConnect', 'db', '数据库')
    ] },
    { name: '分级显示', items: [
      B('groupMenu', 'group', '组合', { menu: 'mGroup', arrow: true }), B('ungroupMenu', 'ungroup', '取消组合', { menu: 'mUngroup', arrow: true }),
      { k: 'col', rows: [[S('subtotalMenu', 'subtotal', '分类汇总')], [S('showDetail', 'plus', '显示明细数据')], [S('hideDetail', 'minus', '隐藏明细数据')]] }
    ] }
  ],
  review: [
    { name: '校对', items: [
      B('spellCheck', 'spell', '拼写检查'), B('thesaurus', 'find', '信息检索'),
      B('translateMenu', 'translate', '翻译', { menu: 'mTranslate', arrow: true }), B('zhConvert', 'translate', '中文简繁转换', { menu: 'mZhConvert', arrow: true })
    ] },
    { name: '批注', items: [
      B('newComment2', 'comment', '新建批注'), B('delComment', 'clear', '删除批注'),
      { k: 'col', rows: [[S('prevComment', 'arrow_l', '上一条')], [S('nextComment', 'arrow_r', '下一条')], [S('showAllComments', 'eye', '显示所有批注')]] }
    ] },
    { name: '保护', items: [
      B('protectSheet', 'lock', '保护工作表'), B('protectBook', 'lockBook', '保护工作簿', { menu: 'mProtectBook', arrow: true }),
      B('allowEditRanges', 'unlock', '允许编辑区域', { menu: 'mAllowEdit', arrow: true }), B('protectShare', 'shareBook', '保护并共享工作簿')
    ] },
    { name: '更改', items: [
      B('shareWorkbook', 'share', '共享工作簿'), B('hightlightRevisions', 'showFormula', '突出显示修订'),
      { k: 'col', rows: [[S('acceptRevisions', 'check', '接受修订')], [S('rejectRevisions', 'close', '拒绝修订')], [S('workbookStat', 'briefcase', '工作簿统计信息')]] }
    ] }
  ],
  view: [
    { name: '工作簿视图', items: [
      B('viewNormal', 'normalView', '普通'), B('viewPageBreak', 'breakView', '分页预览'),
      B('viewPage', 'pageView', '页面视图'), B('viewCustom', 'customView', '自定义视图')
    ] },
    { name: '显示', items: [
      B('toggleFormulaBar', 'formulaBar', '编辑栏'), B('toggleGridlines', 'gridline', '网格线'),
      B('toggleHeadings', 'heading', '标题'), B('zoomMenu', 'zoomIcon', '显示比例', { menu: 'mZoom', arrow: true }),
      B('toggleSidePane', 'split', '任务窗格'), B('fullScreen', 'fullScreen', '全屏显示')
    ] },
    { name: '窗口', items: [
      B('newWindow', 'newWin', '新建窗口'), B('arrangeWindows', 'arrange', '全部重排', { menu: 'mArrange', arrow: true }),
      B('compareSide', 'split', '并排比较'), B('syncScroll', 'refresh', '同步滚动'),
      B('splitWindow', 'split', '拆分'), B('freezeMenu', 'freeze', '冻结窗格', { menu: 'mFreeze', arrow: true }),
      { k: 'col', rows: [[S('hideWindow', 'hideWin', '隐藏')], [S('unhideWindow', 'eye', '取消隐藏')], [S('switchWindow', 'dots', '切换窗口', { menu: 'mSwitchWin', arrow: true })]] }
    ] },
    { name: '宏', items: [
      B('macroMenu', 'plugin', '宏', { menu: 'mMacro', arrow: true }), B('recordMacro', 'mic', '录制宏'), B('viewMacros', 'eye', '查看宏'), B('macroSecurity', 'lock', '宏安全性')
    ] },
    { name: '诊断', items: [
      B('runLog', 'log', '运行日志'), B('clearLog', 'clear', '清空日志'), B('uploadLog', 'cloud', '导出日志')
    ] }
  ],
  tool: [
    { name: '表格拆分与合并', items: [
      B('splitTable', 'splittable', '拆分表格', { menu: 'mSplitTable', arrow: true, w: 68 }),
      B('mergeTable', 'mergetable', '合并表格', { menu: 'mMergeTable', arrow: true, w: 68 })
    ] },
    { name: '效率工具', items: [
      B('dataRecovery', 'recovery', '数据恢复'), B('backupCenter', 'backup', '备份中心'),
      B('pdfTool', 'pdfTool', 'PDF 工具', { menu: 'mPdfTool', arrow: true }), B('tableTool', 'tableTool', '表格工具', { menu: 'mTableTool', arrow: true })
    ] },
    { name: '扩展', items: [
      B('pluginCenter', 'plugin', '插件中心'), B('addinMenu', 'plus', '加载项', { menu: 'mAddin', arrow: true }), B('macroTool', 'mic', '宏编辑器')
    ] },
    { name: '设置', items: [
      B('optionsSet', 'gear', '选项设置'), B('sysSettings', 'gear', '系统设置'), B('checkUpdate', 'refresh', '检查更新'),
      B('sendFeedback', 'comment', '反馈'), B('uploadLog', 'cloud', '上传日志')
    ] }
  ],
  help: [
    { name: '帮助与支持', items: [
      B('helpCenter', 'help', '帮助中心'), B('shortcutGuide', 'keyboard', '快捷键指南'),
      B('onlineService', 'comment', '在线客服'), B('feedback', 'comment', '意见反馈'),
      B('about', 'question', '关于')
    ] }
  ],
  file: []
};
const TAB_LIST = [
  { id: 'file', label: '文件', file: true },
  { id: 'home', label: '开始' }, { id: 'insert', label: '插入' }, { id: 'page', label: '页面布局' },
  { id: 'formula', label: '公式' }, { id: 'data', label: '数据' }, { id: 'review', label: '审阅' },
  { id: 'view', label: '视图' }, { id: 'tool', label: '工具' },
  { id: 'help', label: '帮助' }
];
let activeTab = 'home';
/* ------------------------- 功能区渲染 ------------------------- */
function renderBtnBig(it) {
  const w = it.w ? ' style="min-width:' + it.w + 'px"' : '';
  const lbl = '<span class="lbl" style="display:inline-flex;align-items:center;gap:2px">' + it.label +
    (it.arrow ? '<span class="ic" style="width:9px;height:9px;opacity:.75">' + ico('caret', 9) + '</span>' : '') + '</span>';
  return '<button class="rb big" data-act="' + it.id + '" data-menu="' + (it.menu || '') + '" title="' + it.label + '"' + w + '>' +
    '<span class="ic">' + ico(it.icon, 24) + '</span>' + lbl + '</button>';
}
function renderBtnSmall(it) {
  const only = it.k === 'tiny' || !it.label;
  const menu = it.menu ? ' data-menu="' + it.menu + '"' : '';
  if (it.k === 'lab') return '<button class="rb lab" data-act="' + it.id + '"' + menu + '>' + it.label + '</button>';
  const cls = only ? 'rb tiny' : 'rb small';
  return '<button class="' + cls + '" data-act="' + it.id + '"' + menu + ' title="' + (it.label || '') + '">' +
    ico(it.icon, only ? 15 : 16) + (it.label ? '<span>' + it.label + '</span>' : '') +
    (it.arrow ? '<span class="ic" style="width:8px;height:8px;opacity:.7">' + ico('caret', 8) + '</span>' : '') + '</button>';
}
const SEL_LABELS = { fontName: '字体', fontSize: '字号', numFmt: '数字格式' };
function renderField(f) {
  if (f.k === 'sel') {
    return '<select class="rb-sel" aria-label="' + (SEL_LABELS[f.id] || f.id) + '" data-field="' + f.id + '" style="width:' + (f.w || 80) + 'px">' +
      f.opts.map(o => '<option>' + o + '</option>').join('') + '</select>';
  }
  return '';
}
function renderRibbon(id) {
  const groups = RIBBON[id] || [];
  if (!groups.length) return '';
  return groups.map(g => {
    const body = g.items.map(it => {
      if (it.k === 'big') return renderBtnBig(it);
      if (it.k === 'tiny' || it.k === 'sm' || it.k === 'lab') return renderBtnSmall(it);
      if (it.k === 'sel') return renderField(it);
      if (it.k === 'col') {
        return '<div class="rb-col">' + it.rows.map(r =>
          '<div class="rb-rowline">' + r.map(x => (x.k === 'big' ? renderBtnBig(x) : (x.k === 'sel' ? renderField(x) : renderBtnSmall(x)))).join('') + '</div>'
        ).join('') + '</div>';
      }
      return '';
    }).join('');
    return '<div class="rb-group"><div class="rb-items">' + body + '</div><div class="rb-name">' + g.name + '</div></div>';
  }).join('');
}
