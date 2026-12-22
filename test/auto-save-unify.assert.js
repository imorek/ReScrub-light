#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/auto-save-unify.assert.js —— S6.58 自动保存开关统一
 * ---------------------------------------------------------------------------
 * 背景：同一个「自动保存」散落三处入口、各说各话——
 *   · 备份中心「开启自动备份」写 SYS_CFG 并调度，但打开时不回读现值、档位只有 10/30/60；
 *   · 系统设置「保存与备份」写 SYS_CFG 却**不重新调度**（改完要刷新才生效），
 *     文案还停在「演示环境只在内存中保存，此项仅记录设置」；
 *   · 选项设置「自动保存」是个无 id 的死复选框，确定只弹「选项设置已保存」。
 * 修复：统一为同一份 SYS_CFG.autoSave / autoSaveMin + 同一个应用点——
 *   applySysCfg() 末尾统一（重新）调度自动保存；三处入口打开时都回读现值；
 *   备份中心与选项设置分别走 backupBody()/backupApply()、optionsBody()/optionsApply()。
 *
 * 覆盖：
 *   A. 调度基线（关闭停表 / 开启排表 / 幂等）；
 *   B. applySysCfg 是唯一应用点（面板开关经它即时生效，无需刷新）；
 *   C. collectSysCfg 间隔钳制（0 / 负数 / 空保留原值，不再静默回退 10）；
 *   D. sysCfgBody 文案与「备份位置」如实（旧的误导文案与假输入框已消失）；
 *   E. backupBody 回读现值（下拉选中当前档，自定义分钟也出现在下拉里）；
 *   F. backupApply 写配置 + 统一调度；
 *   G. optionsBody 死复选框接上真实配置；
 *   H. optionsApply 写配置 + 统一调度；
 *   I. 静态接线（bootstrap 两支对话框确实调用新函数、无旧档位硬编码残渣）。
 * 运行：node test/auto-save-unify.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const { createHarness } = require('./harness');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const FILES = ['core.js', 'ribbon.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'commands.js',
  'dialogs.js', 'charts.js', 'fill.js', 'conditional.js', 'backend.js'];

/* 真 setTimeout 会留下挂起的定时器（阻塞进程退出），故每次用例后清掉 */
function clearTimer(h) { h.run('if (beAutoSaveTimer) { clearTimeout(beAutoSaveTimer); beAutoSaveTimer = null; }'); }
function timerMs(h) { const t = h.run('beAutoSaveTimer'); return t ? t._idleTimeout : null; }

/* dlg 桩：按 #id 返回带 value / checked 的元素；未登记 id 返回 null */
function dlgStub(map) {
  return {
    querySelector: function (sel) {
      const id = String(sel).replace(/^#/, '');
      const rec = map[id];
      if (!rec) return null;
      return { value: rec.value, checked: rec.checked };
    }
  };
}

/* ============================ A. 调度基线 ============================ */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");

  h.run('SYS_CFG.autoSave = false; SYS_CFG.autoSaveMin = 9999; beAutoSaveSchedule();');
  ok(h.run('beAutoSaveTimer === null'), 'A1 自动保存关闭时不排表（beAutoSaveTimer=null）');

  h.run('SYS_CFG.autoSave = true; SYS_CFG.autoSaveMin = 9999; beAutoSaveSchedule();');
  ok(h.run('beAutoSaveTimer !== null'), 'A2 开启时排表（beAutoSaveTimer 已设置）');
  ok(timerMs(h) === 9999 * 60000, 'A3 排表间隔等于 autoSaveMin 分钟（' + timerMs(h) + ' ms）', timerMs(h));

  h.run('beAutoSaveSchedule();');
  ok(h.run('beAutoSaveTimer !== null') && timerMs(h) === 9999 * 60000, 'A4 重复调用幂等（仍为同一间隔的一个定时器）');
  clearTimer(h);
}

/* ==================== B. applySysCfg 是唯一应用点 ==================== */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");
  h.run('SYS_CFG.autoSaveMin = 9999;');

  /* 面板开启自动保存 → 应用 → 应当立即排表（此前需刷新才生效） */
  h.run('SYS_CFG.autoSave = true; applySysCfg();');
  ok(h.run('beAutoSaveTimer !== null'), 'B1 面板开启后应用立即排表（无需刷新）', h.run('beAutoSaveTimer !== null'));

  /* 面板关闭 → 应用 → 应当立即停表 */
  h.run('SYS_CFG.autoSave = false; applySysCfg();');
  ok(h.run('beAutoSaveTimer === null'), 'B2 面板关闭后应用立即停表');

  /* 改间隔 → 应用 → 排表间隔跟着变 */
  h.run('SYS_CFG.autoSave = true; SYS_CFG.autoSaveMin = 9999; applySysCfg();');
  ok(timerMs(h) === 9999 * 60000, 'B3 改间隔后应用，排表间隔同步更新');
  clearTimer(h);

  /* resetSysCfg 也走 applySysCfg → 恢复默认后自动保存关闭 */
  h.run('resetSysCfg();');
  ok(h.run('SYS_CFG.autoSave === false') && h.run('beAutoSaveTimer === null'), 'B4 恢复默认设置后自动保存关闭且停表');
  clearTimer(h);
}

/* ==================== C. collectSysCfg 间隔钳制 ==================== */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");

  h.run('SYS_CFG.autoSaveMin = 10;');
  /* 功能面板指定间隔 7 分钟 */
  const d7 = dlgStub({ cfgAutoSave: { checked: true }, cfgMin: { value: '7' } });
  h.ctx.__dlg = d7;
  h.run('collectSysCfg(__dlg);');
  ok(h.run('SYS_CFG.autoSaveMin === 7') && h.run('SYS_CFG.autoSave === true'), 'C1 有效间隔 7 分钟写入，且自动保存开启');

  const d0 = dlgStub({ cfgAutoSave: { checked: true }, cfgMin: { value: '0' } });
  h.ctx.__dlg = d0;
  h.run('collectSysCfg(__dlg);');
  ok(h.run('SYS_CFG.autoSaveMin === 7'), 'C2 间隔填 0 保留原值（不再写 0 后静默回退 10）', h.run('SYS_CFG.autoSaveMin'));

  const dempty = dlgStub({ cfgAutoSave: { checked: true }, cfgMin: { value: '' } });
  h.ctx.__dlg = dempty;
  h.run('collectSysCfg(__dlg);');
  ok(h.run('SYS_CFG.autoSaveMin === 7'), 'C3 间隔留空保留原值', h.run('SYS_CFG.autoSaveMin'));

  const dneg = dlgStub({ cfgAutoSave: { checked: true }, cfgMin: { value: '-3' } });
  h.ctx.__dlg = dneg;
  h.run('collectSysCfg(__dlg);');
  ok(h.run('SYS_CFG.autoSaveMin === 7'), 'C4 间隔为负保留原值', h.run('SYS_CFG.autoSaveMin'));

  /* 未登记的输入框（已删除的备份路径框）不应被写入配置 */
  h.run('SYS_CFG.backupPath = "KEEP";');
  const dno = dlgStub({ cfgAutoSave: { checked: false }, cfgMin: { value: '12' } });
  h.ctx.__dlg = dno;
  h.run('collectSysCfg(__dlg);');
  ok(h.run('SYS_CFG.backupPath === "KEEP"'), 'C5 备份路径不再从（已改为只读的）输入框写回配置');
}

/* ==================== D. sysCfgBody 文案如实 ==================== */
{
  const h = createHarness({ files: FILES });
  const body = h.run('sysCfgBody()');
  ok(/改动后立即生效/.test(body), 'D1 自动保存说明改为「改动后立即生效」');
  ok(!/仅记录设置/.test(body) && !/演示环境只在内存中保存/.test(body), 'D2 旧的误导文案已消失');
  ok(/id="cfgBackup"/.test(body) === false, 'D3 备份路径输入框不再有 cfgBackup 标识（改为只读说明）');
  ok(/备份位置/.test(body) && /disabled/.test(body), 'D4 显示为「备份位置」只读说明');
}

/* ==================== E. backupBody 回读现值 ==================== */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");

  h.run('SYS_CFG.autoSave = true; SYS_CFG.autoSaveMin = 30;');
  const b30 = h.run('backupBody()');
  ok(/<option value="30" selected>/.test(b30), 'E1 开启 30 分钟时下拉回读选中 30', b30.match(/value="30"[^>]*>/));

  h.run('SYS_CFG.autoSave = false;');
  const b0 = h.run('backupBody()');
  ok(/<option value="0" selected>/.test(b0), 'E2 关闭时下拉回读选中「关闭」');

  /* 系统设置里设过的自定义分钟（15）也要出现在下拉并选中，避免一开备份中心就被改回 10 */
  h.run('SYS_CFG.autoSave = true; SYS_CFG.autoSaveMin = 15;');
  const b15 = h.run('backupBody()');
  ok(/<option value="15" selected>/.test(b15), 'E3 自定义 15 分钟出现在下拉并选中（不被改回标准档）');
  clearTimer(h);
}

/* ==================== F. backupApply 写配置 + 调度 ==================== */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");
  h.run('SYS_CFG.autoSave = false; SYS_CFG.autoSaveMin = 10;');

  h.ctx.__dlg = dlgStub({ bkAuto: { value: '30' } });
  const msg30 = h.run('backupApply(__dlg)');
  ok(h.run('SYS_CFG.autoSave === true') && h.run('SYS_CFG.autoSaveMin === 30'), 'F1 备份中心选 30 分钟写入配置');
  ok(h.run('beAutoSaveTimer !== null') && timerMs(h) === 30 * 60000, 'F2 备份中心确定后立即排表（30 分钟）');
  ok(/每 30 分钟一次/.test(msg30), 'F3 提示与真实配置一致', msg30);
  clearTimer(h);

  h.ctx.__dlg = dlgStub({ bkAuto: { value: '0' } });
  const msg0 = h.run('backupApply(__dlg)');
  ok(h.run('SYS_CFG.autoSave === false') && h.run('beAutoSaveTimer === null'), 'F4 备份中心选「关闭」停表');
  ok(/已关闭自动保存/.test(msg0), 'F5 关闭时提示如实', msg0);

  /* 无下拉时（桩未登记）按关闭处理，不抛错 */
  h.ctx.__dlg = dlgStub({});
  const msgN = h.run('backupApply(__dlg)');
  ok(h.run('SYS_CFG.autoSave === false') && /已关闭自动保存/.test(msgN), 'F6 下拉缺失时按关闭处理，不抛错');
}

/* ==================== G. optionsBody 死复选框接上配置 ==================== */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");
  h.run('SYS_CFG.autoSave = true;');
  const on = h.run('optionsBody()');
  ok(/id="optAutoSave" checked/.test(on), 'G1 开启时选项设置复选框回读为勾选', on.match(/id="optAutoSave"[^>]*/));

  h.run('SYS_CFG.autoSave = false;');
  const off = h.run('optionsBody()');
  ok(!/id="optAutoSave" checked/.test(off), 'G2 关闭时复选框不勾选');
  clearTimer(h);
}

/* ==================== H. optionsApply 写配置 + 调度 ==================== */
{
  const h = createHarness({ files: FILES });
  h.run("sheets = [mkSheet('S')]; curSheet = 0;");
  h.run('SYS_CFG.autoSaveMin = 9999; SYS_CFG.autoSave = false;');

  h.ctx.__dlg = dlgStub({ optAutoSave: { checked: true } });
  const msgOn = h.run('optionsApply(__dlg)');
  ok(h.run('SYS_CFG.autoSave === true') && h.run('beAutoSaveTimer !== null'), 'H1 选项设置勾选后开启并排表');
  ok(/自动保存已开启/.test(msgOn), 'H2 选项设置提示标题如实（不再只说「选项设置已保存」）', msgOn);
  clearTimer(h);

  h.ctx.__dlg = dlgStub({ optAutoSave: { checked: false } });
  const msgOff = h.run('optionsApply(__dlg)');
  ok(h.run('SYS_CFG.autoSave === false') && h.run('beAutoSaveTimer === null'), 'H3 选项设置取消勾选后关闭并停表');
  ok(/自动保存已关闭/.test(msgOff), 'H4 关闭提示如实', msgOff);
}

/* ==================== I. 静态接线 ==================== */
{
  const bs = fs.readFileSync(path.join(ROOT, 'js', 'bootstrap.js'), 'utf8');
  const dg = fs.readFileSync(path.join(ROOT, 'js', 'dialogs.js'), 'utf8');

  ok(bs.indexOf('return backupBody()') >= 0 && bs.indexOf('toast(backupApply(dlg))') >= 0,
    'I1 备份中心 body/确定 接到 backupBody / backupApply');
  ok(bs.indexOf('return optionsBody()') >= 0 && bs.indexOf('toast(optionsApply(dlg))') >= 0,
    'I2 选项设置 body/确定 接到 optionsBody / optionsApply');
  ok(bs.indexOf('<option value="10">每 10 分钟</option>') < 0 && bs.indexOf('选项设置已保存\'') < 0,
    'I3 bootstrap 里旧的档位硬编码与假提示已清除');
  ok(dg.indexOf('cfgBackup') < 0, 'I4 dialogs.js 无 cfgBackup 残留（假备份路径输入框已移除）');
  ok(dg.indexOf('beAutoSaveSchedule') >= 0 && dg.indexOf('S6.58') >= 0,
    'I5 统一开关逻辑落在 dialogs.js 且有 S6.58 标注');
}

console.log('\nauto-save-unify: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
