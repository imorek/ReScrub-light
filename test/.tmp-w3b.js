const fs = require('fs');
/* bootstrap.js：advFilterDlg 真筛选（计算收敛到 runAdvFilter，命令与对话框同源） */
let p = 'js/bootstrap.js';
let s = fs.readFileSync(p, 'utf8');
const old = `  advFilterDlg: {
    title: '高级筛选', width: 460,
    body: () => '<div class="frow"><label>方式</label><select class="sel"><option>在原有区域显示筛选结果</option><option>将筛选结果复制到其他位置</option></select></div>' +
      '<div class="frow"><label>列表区域</label><input class="inp" value="' + refOf(normSel().r1, normSel().c1) + ':' + refOf(normSel().r2, normSel().c2) + '"></div>' +
      '<div class="frow"><label>条件区域</label><input class="inp" placeholder="如 A1:B2"></div>' +
      '<div class="hint">高级筛选支持在同一列使用多个条件（或关系）或在不同列使用条件（与关系）。</div>',
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: () => { openDialog('filterDlg'); } }]
  },`;
const neu = `  advFilterDlg: {
    title: '高级筛选', width: 460,
    /* W3：真筛选——条件「列 运算符 值」（如 B > 10），命中行复制到列表区域下方 */
    body: () => '<div class="frow"><label>列表区域</label><input class="inp" id="afRange" value="' + refOf(normSel().r1, normSel().c1) + ':' + refOf(normSel().r2, normSel().c2) + '"></div>' +
      '<div class="frow"><label>条件</label><input class="inp" id="afCond" placeholder="如 B > 10（列 运算符 值）"></div>' +
      '<div class="frow"><label>复制到</label><input class="inp" id="afTarget" placeholder="默认列表区域下方"></div>' +
      '<div class="hint">条件格式「列 运算符 值」，运算符支持 &gt; &lt; &gt;= &lt;= = &lt;&gt;；命中行会复制到目标区域（默认为列表区域下方空行）。</div>',
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const range = dlg.querySelector('#afRange').value.trim();
        const cond = dlg.querySelector('#afCond').value.trim();
        const target = dlg.querySelector('#afTarget').value.trim();
        if (!range || !cond) { toast('请填写列表区域与条件'); return false; }
        const res = runAdvFilter(range, cond, target);
        if (res === null) return false;
        toast(res);
      }
    }]
  },
/* W3：筛选计算本体（对话框与「重新应用」命令共用——数据变了结果跟着变） */
function runAdvFilter(range, cond, target) {
  const m = cond.match(/^([A-Z]{1,3})\\s*(>=|<=|<>|=|>|<)\\s*(.+)$/);
  if (!m) { toast('条件格式应为「列 运算符 值」，如 B > 10'); return null; }
  const ci = colIndex(m[1]);
  if (ci < 0) { toast('条件列名无效：' + m[1]); return null; }
  const op = m[2], rawVal = m[3].trim();
  const numVal = parseFloat(rawVal);
  const isNum = rawVal !== '' && !isNaN(numVal);
  const rr = range.indexOf(':') >= 0 ? range.split(':') : [range, range];
  const r1 = refAt(rr[0]), r2 = refAt(rr[1] || rr[0]);
  if (r1 < 0 || r2 < 0) { toast('列表区域无效：' + range); return null; }
  pushUndo();
  const matched = [];
  for (let r = r1; r <= r2; r++) {
    const ct = getCell(r, ci);
    if (!ct) continue;
    const v = ct.v === '' || ct.v === null || ct.v === undefined ? '' : String(ct.v);
    let hit = false;
    if (isNum) {
      const n = parseFloat(v);
      hit = !isNaN(n) && (op === '>' ? n > numVal : op === '<' ? n < numVal : op === '>=' ? n >= numVal :
        op === '<=' ? n <= numVal : op === '=' ? n === numVal : op === '<>' ? n !== numVal : false);
    } else {
      hit = (op === '=' ? v === rawVal : op === '<>' ? v !== rawVal :
        op === '>' ? v > rawVal : op === '<' ? v < rawVal : op === '>=' ? v >= rawVal : op === '<=' ? v <= rawVal : false);
    }
    if (hit) matched.push(r);
  }
  if (!matched.length) { toast('没有命中条件的行'); return null; }
  let tr = r2 + 1;
  if (target && target.indexOf(':') < 0) { const t = refAt(target); if (t >= 0) tr = t; }
  matched.forEach(function (r, i) {
    for (let c = 0; c <= MAXC; c++) {
      const src = getCell(r, c);
      if (src && (src.v !== '' && src.v !== null && src.v !== undefined || src.f)) {
        ensureCell(tr + i, c).v = src.v; ensureCell(tr + i, c).f = src.f || '';
      }
    }
  });
  CS().advFilter = { range: range, cond: cond, targetRow: tr };
  renderGrid();
  return '已筛选出 ' + matched.length + ' 行，复制到第 ' + (tr + 1) + ' 行起';
}`;
if (!s.includes(old)) { console.error('advFilterDlg anchor not found'); process.exit(1); }
s = s.replace(old, neu);
fs.writeFileSync(p, s);

/* commands.js：filterReapply 真重算（同源调用 runAdvFilter） */
p = 'js/commands.js';
s = fs.readFileSync(p, 'utf8');
const old2 = '  filterReapply: () => toast(\'已重新应用筛选条件\'),';
const new2 = `  filterReapply: () => advFilterReapply(),
/* W3：用上次筛选的条件对当前数据真重算（无存的条件给诚实提示） */
function advFilterReapply() {
  const f = CS().advFilter;
  if (!f || !f.cond) { toast('没有已保存的筛选条件，请先在「高级筛选」里设置'); return; }
  const res = runAdvFilter(f.range, f.cond, '');
  if (res) toast(res);
},`;
if (!s.includes(old2)) { console.error('filterReapply anchor not found'); process.exit(1); }
fs.writeFileSync(p, s.replace(old2, new2));
console.log('filter real compute wired');
