/* ===========================================================================
 * node-enhance.assert.js —— S6.64 节点功能补强（50 节点）
 * ---------------------------------------------------------------------------
 * 覆盖新增 8 类节点：findReplace / splitRow / calcCol / filterRow /
 *   freezePane / sortByRow / conditional / runAction
 * 以及：执行分支全覆盖、白名单安全约束、预览隐藏行列着色、NC_CATS 一致。
 * 运行：node test/node-enhance.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');
const { createHarness } = require('./harness');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

const nc = fs.readFileSync(path.join(ROOT, 'js/nodecanvas.js'), 'utf8');
const h = createHarness({
  files: ['core.js', 'model.js', 'history.js', 'formula.js', 'actions.js', 'commands.js', 'nodecanvas.js'],
  stubs: {
    layout() {}, renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, invalidateGraph() {},
    syncFxBar() {}, autoSaveHint() {}, hideFillOptions() {}, showFillOptions() {},
    ncNodeEl: () => null, ncRender() {}, ncRenderLinks() {}, ncWireNodes() {}, ncSyncView() {}
  }
});
const c = h.ctx, run = h.run;
function mkData() {
  return [['名称', '数量', '备注'], ['苹果', '10', 'red'], ['香蕉', '20', 'yellow'], ['苹果', '10', 'red'], ['', '', '']];
}
function call(type, f, data) {
  return run('ncApplyNode({ type: ' + JSON.stringify(type) + ', f: ' + JSON.stringify(f) + ' }, ' +
    JSON.stringify(data || mkData()) + ', true, 1)');
}

console.log('\n[1] 节点目录与执行覆盖');
{
  const m = nc.match(/const NC_TYPES\s*=\s*\{/);
  const lines = nc.slice(m.index).split('\n');
  const types = [], cats = {};
  for (let i = 1; i < lines.length; i++) {
    const mm = lines[i].match(/^  ([a-zA-Z0-9_]+):\s*\{\s*cat:\s*'([^']+)',\s*label:\s*'([^']+)'/);
    if (mm) { types.push(mm[1]); cats[mm[2]] = (cats[mm[2]] || 0) + 1; }
    if (lines[i] === '};') break;
  }
  ok(types.length === 50, 'NC_TYPES = 50 节点', types.length);
  ok(Object.keys(cats).length === 12, '保持 12 分类', Object.keys(cats).length);
  const impl = nc.slice(nc.indexOf('function ncApplyNode'), nc.indexOf('function ncApplyMulti'));
  const multi = nc.slice(nc.indexOf('function ncApplyMulti'), nc.indexOf('function ncFilterHit'));
  const pipe = nc.slice(nc.indexOf('function ncPipeline'), nc.indexOf('function ncLooseCount'));
  const special = ['out', 'cond', 'chart', 'src', 'db', 'conditional', 'runAction', 'freezePane'];
  const missing = types.filter(t => !special.includes(t) &&
    !new RegExp("t === '" + t + "'").test(impl) &&
    !new RegExp("nd.type === '" + t + "'").test(multi) &&
    !new RegExp("nd.type === '" + t + "'").test(pipe));
  ok(missing.length === 0, '50 个节点 100% 有执行分支（无空壳）', missing);
  const added = ['findReplace', 'splitRow', 'calcCol', 'filterRow', 'freezePane', 'sortByRow', 'conditional', 'runAction'];
  ok(added.every(t => types.includes(t)), 'S6.64 新增 8 节点全部登记', added.filter(t => !types.includes(t)));
}

console.log('\n[2] 新增节点行为');
/* findReplace */
let r = call('findReplace', { col: '名称', find: '苹果', to: '橙子', mode: 'part', ci: '1' });
ok(r[1][0] === '橙子' && r[3][0] === '橙子' && r[2][0] === '香蕉', 'findReplace 部分匹配替换', r.map(x => x[0]));
r = call('findReplace', { col: '备注', find: 'RED', to: '红', mode: 'exact', ci: '1' });
ok(r[1][2] === '红', 'findReplace 忽略大小写 + 整格匹配', r[1][2]);
/* splitRow */
r = call('splitRow', { col: '备注', sep: '|' },
  [['名称', '备注'], ['A', 'x|y|z']]);
ok(r.length === 4 && r[1][1] === 'x' && r[3][1] === 'z', 'splitRow 按分隔符拆成多行', r);
/* calcCol */
r = call('calcCol', { name: '双倍', expr: 'B*2' }, [['名称', '数量'], ['苹果', '10']]);
ok(r[0][2] === '双倍' && String(r[1][2]) === '20', 'calcCol 公式列求值', r);
/* filterRow */
r = call('filterRow', { mode: 'blank', col: '名称' });
ok(r.length === 4 && r[3][0] !== '', 'filterRow 删除空行', r.length);
r = call('filterRow', { mode: 'dup', col: '名称' });
ok(r.length === 4, 'filterRow 删除重复行（保留首行，忽略末行空行）', r.length);
/* sortByRow */
r = call('sortByRow', { key: '数量', dir: 'desc' });
ok(r[1][0] === '香蕉' || String(r[1][1]) === '20', 'sortByRow 按数值列降序', r[1]);
/* freezePane */
r = call('freezePane', { freezeRow: '2', freezeCol: '1', hideRows: '3,4-5', hideCols: 'B,C-D' });
ok(r.ncViewCfg && r.ncViewCfg.freezeRow === 2 && r.ncViewCfg.freezeCol === 1, 'freezePane 冻结行列配置', r.ncViewCfg);
ok(r.ncViewCfg.hideRows[2] === 1 && r.ncViewCfg.hideRows[4] === 1 && r.ncViewCfg.hideCols[1] === 1 && r.ncViewCfg.hideCols[3] === 1,
  'freezePane 隐藏行列区间解析（含 4-5、C-D）', r.ncViewCfg);
/* conditional 规则 */
ok(nc.includes("if (nd.type === 'conditional')") && nc.includes('ncBuildCond(inData, head, nd, headN)'),
  'conditional 节点复用条件格式规则构建器（支持 gt/lt/between/dup/bar/scale）');

console.log('\n[3] 安全与预览');
ok(nc.includes('const NC_ACTION_SAFE =') && nc.includes('NC_ACTION_SAFE.indexOf(actId) >= 0'),
  'runAction 节点受安全白名单约束（不允许任意命令执行）');
ok(nc.includes("if (vcfg && ((vcfg.hideRows && vcfg.hideRows[i]) || (vcfg.hideCols && vcfg.hideCols[c]))) st = (st ? st + ';' : '') + 'display:none;'"),
  '预览窗口按 freezePane 配置隐藏行列');
ok(nc.includes("data.ncViewCfg ? (' · 冻结 '"), '预览统计栏显示冻结/隐藏配置');

console.log('\nnode-enhance: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
