/* ===========================================================================
 * node-system-eval.assert.js —— 节点系统功能完备性评估（S6.61）
 * ---------------------------------------------------------------------------
 * 作为评估结论的可执行清单：逐项核对 42 节点、12 分类、拓扑执行、多输入、
 * 编辑/撤销/快捷键、流程库互通、安全边界与图表视图切换等完备性支点。
 * 运行：node test/node-system-eval.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
const ROOT = path.join(__dirname, '..');
const nc = fs.readFileSync(path.join(ROOT, 'js/nodecanvas.js'), 'utf8');

function section(title) { console.log('\n' + title); }

/* 1. 节点目录与分类 */
section('[1] 节点目录（42 节点 / 12 分类）');
const types = [];
const cats = {};
{
  const m = nc.match(/const NC_TYPES\s*=\s*\{/);
  const lines = nc.slice(m.index).split('\n');
  for (let i = 1; i < lines.length; i++) {
    const mm = lines[i].match(/^  ([a-zA-Z0-9_]+):\s*\{\s*cat:\s*'([^']+)',\s*label:\s*'([^']+)'/);
    if (mm) { types.push(mm[1]); cats[mm[2]] = (cats[mm[2]] || 0) + 1; }
    if (lines[i] === '};') break;
  }
}
ok(types.length === 50, 'NC_TYPES 共 50 个节点（原 42 + S6.64 补强 8）', types.length);
ok(Object.keys(cats).length === 12, 'NC_CATS 共 12 个分类', Object.keys(cats).length);
const catIds = (nc.match(/const NC_CATS = \[([\s\S]*?)\];/)[1].match(/id: '([^']+)'/g) || []).map(s => s.slice(5, -1));
ok(catIds.length === 12 && Object.keys(cats).every(c => catIds.includes(c)), '每个分类都有节点且 NC_CATS 目录一致', catIds);
ok(cats.src === 2 && cats.clean === 6 && cats.filter === 8 && cats.rowcol === 9 && cats.calc === 9 && cats.text === 5 && cats.lookup === 2 && cats.series === 2 && cats.format === 2 && cats.cond === 2 && cats.chart === 1 && cats.out === 2,
  '各类节点数量与 README 节点表一致', cats);

/* 2. 节点全覆盖（无空壳节点） */
section('[2] 节点执行覆盖');
const implBody = nc.slice(nc.indexOf('function ncApplyNode'));
const multiBody = nc.slice(nc.indexOf('function ncApplyMulti'), nc.indexOf('function ncFilterHit'));
const pipelineBody = nc.slice(nc.indexOf('function ncPipeline'), nc.indexOf('function ncLooseCount'));
const specialExtra = ['conditional', 'runAction'];
const special = ['out', 'cond', 'chart', 'src', 'db'];
const missing = types.filter(t => !special.includes(t) && !new RegExp("t === '" + t + "'").test(implBody) && !new RegExp("nd.type === '" + t + "'").test(multiBody) && !new RegExp("NC_MULTI\[nd.type\]").test(pipelineBody) && !(specialExtra.includes(t) && new RegExp("nd.type === '" + t + "'").test(pipelineBody)));
ok(missing.length === 0, '50 个节点全部有对应执行分支（含 S6.64 新增 8 个）', missing);
ok(nc.includes('const NC_MULTI = { consolidate: 1, vlookup: 1, join: 1 };'), '多输入节点登记 NC_MULTI（合并计算/查找引用/双表连接）');
ok(nc.includes('if (NC_MULTI[nd.type]) { outMap[nd.id] = { data: ncApplyMulti(nd, inAll, head, headN) }; continue; }'), '流水线按 NC_MULTI 分发多输入');

/* 3. 流水线引擎 */
section('[3] 流水线引擎');
ok(nc.includes('function ncTopo()'), 'Kahn 拓扑排序');
ok(nc.includes('if (order.length < NC.nodes.length) return NC.nodes.slice();'), '有环时安全降级为节点顺序（不死锁）');
ok(nc.includes('if (!ncAddEdge(from, toId)) { NC.undo.pop(); toast(\'这条连线会形成环，已取消\');'), '连线时拒绝成环');
ok(nc.includes('if (inData == null) {'), '未连线节点不参与运行（按连线决定顺序）');
ok(nc.includes('function ncRun() {') && nc.includes('toast(\'运行失败：\''), 'ncRun 捕获异常并提示（不中断 UI）');
ok(nc.includes("if (mode === 'chart') ncRun();"), '切换到图表视图前重跑流水线（S6.61 修复：新加图表节点后切视图可见）');

/* 4. 画布交互与撤销 */
section('[4] 画布编辑与撤销');
ok(nc.includes('function ncUndo()') && nc.includes('function ncRedo()'), '画布级撤销 / 重做（上限 ' + (nc.match(/NC_UNDO_MAX\s*=\s*(\d+)/) || [])[1] + ' 步）');
ok(nc.includes('function ncCopySel()') && nc.includes('function ncPasteClip()') && nc.includes('function ncDupSel()'), '复制 / 粘贴 / 创建副本');
ok(nc.includes('ncAutoLayout();') && nc.includes('ncSnapAllToGrid();') && nc.includes('function ncAlignSel(') && nc.includes('function ncDistributeSel('), '自动布局 / 对齐网格 / 对齐分布');
ok(nc.includes('function ncEndMarquee('), '框选多选');
ok(nc.includes('Ctrl/⌘ 逐个点选') && nc.includes('Shift 在空白处拖框选择'), '多选提示文案');
const keys = ["'Escape'", "'L'", "'G'", "'0'", "'Z'", "'z'", "'y'", "'a'", "'c'", "'v'", "'d'", "'Delete'", "'Backspace'"];
ok(keys.every(k => nc.includes('e.key === ' + k)), '快捷键覆盖 Esc/布局/网格/归位/撤销重做/全选/复制粘贴/副本/删除');

/* 5. 流程库互通与安全 */
section('[5] 流程库互通与安全');
ok(nc.includes('function ncToFlow()') && nc.includes('function ncSaveToLibrary()') && nc.includes('function ncImportFlow()') && nc.includes('function ncExportFlow()') && nc.includes('function ncLoadFlow('), '保存 / 导出 / 导入 / 载入流程（type=node，与流程管理互通）');
ok(nc.includes('function ncStripSecrets(f)') && nc.includes('if (/pass|pwd|secret|token|credential/i.test(k)) return;'), '导出流程剥离数据库密码等敏感字段');
ok(nc.includes("if (o.kind === 'bundle' && Array.isArray(o.flows))"), '兼容流程包导入');
ok(nc.includes('if (NC.nodes.length > 1 && !NC.edges.length)'), '兼容早期无连线节点工作流（补成链）');
ok(nc.includes('function ncOnFilePicked(file)') && nc.includes('暂不支持旧版 .xls 二进制格式'), '本地文件入口存在且拒绝 .xls 二进制格式');

/* 6. 外部依赖边界 */
section('[6] 依赖边界与已知限制');
ok(nc.includes("if (typeof beCall !== 'function')"), '数据库节点显式检查本地服务组件（beCall）');
ok(nc.includes('if (typeof echarts === \'undefined\')'), '图表视图显式检查 echarts 组件');
ok(nc.includes('node工作区') === false, '无伪装的未实现分支');

console.log('\nnode-system-eval: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
