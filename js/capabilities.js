'use strict';
/* ===========================================================================
 * js/capabilities.js —— S3 能力注册表（结构治理 F5）
 * ---------------------------------------------------------------------------
 * 背景：46 处「演示环境」占位各自为政——有的诚实提示、有的接对话框、
 * 有的报「不可用」；能力矩阵没有单一事实源，用户无法得知「到底支持什么」。
 * 本表是**演示级能力矩阵的单一事实源**：
 *   - status='placeholder'：演示环境占位（点了有提示，无实际功能）；
 *   - status='unsupported'：明确不支持（诚实降级）；
 *   - status='impl'：已实现（供矩阵文档与测试对照）。
 * 消费方：
 *   1. runAction（actions.js）：动作缺失时查表给出诚实文案而非「该命令不可用」；
 *   2. test/capabilities-matrix.assert.js：菜单引用的动作必须在 ACTIONS
 *      （实现）或本表（占位/不支持）之一——死接线类故障永久防回归；
 *   3. docs/project.md 功能支持矩阵从本表生成（文档与代码不再漂移）。
 * 加载位置：core.js 之后（纯数据模块，无依赖）。
 * =========================================================================== */
const CAPABILITIES = {
  /* ---- 明确不支持（诚实降级） ---- */
  sparkline:        { status: 'unsupported', note: '迷你图：演示环境暂不支持，图表请用「插入 → 图表」' },
  iconLibrary:      { status: 'unsupported', note: '图标库：演示环境暂不支持' },
  insIcon:          { status: 'unsupported', note: '图标库：演示环境暂不支持插入图标' },
  showDetail:       { status: 'unsupported', note: '明细数据：演示环境暂不支持展开' },
  hideDetail:       { status: 'unsupported', note: '明细数据：演示环境暂不支持展开' },
  dlgTranslateOpt:  { status: 'unsupported', note: '翻译选项：演示环境暂不支持' },
  /* ---- 演示环境占位（有提示无实际功能） ---- */
  vbaEditor:        { status: 'placeholder', note: 'VBA 编辑器（演示环境）' },
  pdf2xls:          { status: 'placeholder', note: 'PDF 转 Excel（演示环境）' },
  pdf2doc:          { status: 'placeholder', note: 'PDF 转 Word（演示环境）' },
  fileNewTemplate:   { status: 'placeholder', note: '模板库（演示环境）' },
  fileExportPdf:    { status: 'placeholder', note: '导出 PDF（演示环境）' },
  fileExportImg:    { status: 'placeholder', note: '导出 PNG 图片（演示环境）' },
  fileEncrypt:      { status: 'placeholder', note: '工作簿加密（演示环境）' },
  fileExit:         { status: 'placeholder', note: '演示环境中不会退出程序' },
  objectIns:        { status: 'placeholder', note: '对象占位符（演示环境）' },
  screenshot:       { status: 'placeholder', note: '屏幕截图（演示环境不产生实际截图）' },
  pastePic:         { status: 'placeholder', note: '粘贴为图片（缩略图占位）' },
  picLibrary:       { status: 'placeholder', note: '图片素材库（演示环境）' },
  thesaurus:        { status: 'placeholder', note: '同义词库（演示环境）' },
  arrangeH:         { status: 'placeholder', note: '窗口排列：演示环境为单窗口' },
  arrangeV:         { status: 'placeholder', note: '窗口排列：演示环境为单窗口' },
  arrangeCascade:   { status: 'placeholder', note: '窗口排列：演示环境为单窗口' },
  arrangeAll:       { status: 'placeholder', note: '窗口排列：演示环境为单窗口' },
  compareSide:      { status: 'placeholder', note: '并排比较：演示环境为单窗口' },
  syncScroll:       { status: 'placeholder', note: '同步滚动：演示环境为单窗口' },
  /* ---- 已实现（矩阵对照用，与 ACTIONS 同源） ---- */
  mergeCells:       { status: 'impl', note: '合并单元格（按选区）' },
  mergeCenter:      { status: 'impl', note: '合并居中' },
  mergeSame:        { status: 'impl', note: '合并相同单元格（按行连续相同值）' },
  mergeAcross:      { status: 'impl', note: '跨列居中（按行）' },
  unmergeCells:     { status: 'impl', note: '取消合并' },
  fillDateSeries:   { status: 'impl', note: '日期序列填充（步长 1 天）' },
  pivotCreate:      { status: 'impl', note: '数据透视表（分组+汇总静态结果）' },
  chartPie:         { status: 'impl', note: '饼图（需至少两列数据）' },
  chartRadar:       { status: 'impl', note: '雷达图（需至少两列数据）' }
};
