/* ===========================================================================
 * tabletools.js —— 表格拆分与合并（工具选项卡）
 * ---------------------------------------------------------------------------
 * 提供两个功能：
 *   1. 拆分表格：把当前工作表（或指定区域）按「某列的值」或「固定行数」拆成多份，
 *      每份可选「当前簿内新建工作表」或「导出为多个 CSV（打包成 zip）」。
 *      表头行数支持 自动检测 / 第一行 / 自定义 N 行。
 *   2. 合并表格：把「当前簿的工作表」或「外部多个文件」纵向追加成一张新表，
 *      表头行数同样支持 自动检测 / 第一行 / 自定义 N 行，可附加「来源」列。
 *
 * 分层：
 *   · 纯数据层（不碰 DOM，可被 Node 断言直接调用）
 *       ttIsNumericText / ttDetectHeaderRows / ttCleanName / ttUniqueName
 *       ttUsedBounds / ttReadMatrix / ttSplitByColumn / ttSplitByRows
 *       ttMergeTables / ttCsvText / ttCrc32 / ttZip / ttParseRange
 *   · 界面层
 *       splitTableDlg / mergeTableDlg（注册进 DIALOGS）
 *       ACTIONS.splitTable / mergeTable 及菜单项
 *
 * 约定：
 *   - 数据一律按「显示值」搬运（公式格取缓存值），写入时走 store.writeV 直写，
 *     因此以 = 开头的文本不会被重新解释成公式；
 *   - 数字是否保持数值类型：单元格里本来就是数值的保持数值，来自 CSV 文本的
 *     按原样字符串写入（与既有 CSV 导入行为一致）。
 * 依赖：core、dialogs、model、history、structure、render
 * =========================================================================== */
'use strict';

/* ============================== 上限常量 ============================== */
const TT_MAX= {
  headerRows: 20,          /* 自定义表头行数上限 */
  headerScan: 6,           /* 自动检测的扫描行数上限 */
  splitParts: 300,         /* 单次拆分最多产出的份数 */
  rows: 200000,            /* 单次拆分/合并参与的数据行数上限 */
  nameLen: 31,             /* 工作表名长度上限（Excel/WPS 约定 31） */
  fileNames: 300           /* zip 内文件数上限 */
};

/* ============================== 一、纯数据层 ============================== */

/* 文本是否「像数字」（可带千分位、百分号、常见货币符号、会计负数括号）。
   用于表头行自动检测：从出现数字的那一行起判定为数据行。 */
function ttIsNumericText(s) {
  if (s === null || s === undefined) return false;
  let t = String(s).trim();
  if (!t) return false;
  t = t.replace(/^[\u00a5\uffe5$\u20ac\u00a3]\s*/, '');
  if (/^\(.*\)$/.test(t)) t = t.slice(1, -1).trim();          /* 会计负数 (1,234) */
  if (/%$/.test(t)) t = t.slice(0, -1).trim();
  if (t.indexOf(',') >= 0) t = t.replace(/,/g, '');
  return /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(t);
}

/* 自动检测表头行数：返回「前多少行是表头」。
   规则：从上往下找第一行「非空单元格里过半是数字」的行，它上面（不含空白行）都是表头；
   空白行既不计入表头，也不终止扫描；前 headerScan 行都找不到数据行（整表都是文本）时按
   1 行表头处理；首行即数据（如无标题的数据表）返回 0。 */
function ttDetectHeaderRows(rows, maxScan) {
  const scan = Math.max(1, Math.floor(maxScan || TT_MAX.headerScan));
  const lim = Math.min(scan, rows.length);
  if (!lim) return 1;                                 /* 空表：按 1 行表头（无实际影响） */
  let header = 0;
  for (let i = 0; i < lim; i++) {
    const row = rows[i] || [];
    let nonEmpty = 0, numeric = 0;
    for (let j = 0; j < row.length; j++) {
      const s = String(row[j] === null || row[j] === undefined ? '' : row[j]).trim();
      if (s === '') continue;
      nonEmpty++;
      if (ttIsNumericText(s)) numeric++;
    }
    if (nonEmpty === 0) continue;                    /* 空白行不参与判定 */
    if (numeric / nonEmpty >= 0.5) return header;     /* 这一行起是数据 */
    header++;
  }
  return header > 0 ? 1 : 0;                          /* 找不到数据行：退化为 1 行表头 */
}

/* 清洗名称：去掉工作表/文件名不允许的字符，压缩空白，截断到长度上限。 */
function ttCleanName(raw, max) {
  let s = String(raw === null || raw === undefined ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\\/:*?"<>\[\]|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (s === '' || s === '.' || s === '..') s = '未命名';
  const lim = Math.max(1, Math.floor(max || TT_MAX.nameLen));
  if (s.length > lim) s = s.slice(0, lim);
  return s;
}

/* 在 used（对象，键为已占用名称）中取一个不冲突的名称，并把它登记进 used。 */
function ttUniqueName(base, used, max) {
  const lim = Math.max(1, Math.floor(max || TT_MAX.nameLen));
  used = used || Object.create(null);
  let name = ttCleanName(base, lim);
  if (!used[name]) { used[name] = true; return name; }
  let n = 2;
  while (true) {
    const suffix = '(' + n + ')';
    const cut = Math.max(1, lim - suffix.length);
    let stem = ttCleanName(base, cut);
    if (stem.length > cut) stem = stem.slice(0, cut);
    const cand = stem + suffix;
    if (!used[cand]) { used[cand] = true; return cand; }
    n++;
  }
}

/* 矩阵宽度（最长一行的列数） */
function ttMatrixWidth(rows) {
  let w = 0;
  for (let i = 0; i < rows.length; i++) w = Math.max(w, rows[i] ? rows[i].length : 0);
  return w;
}

/* 已用区域（含内容的行列范围）；整表为空时返回 null。
   直接读块内索引数组，不逐格解包成对象。 */
function ttUsedBounds(store) {
  let r1 = -1, c1 = -1, r2 = -1, c2 = -1;
  store.each(function (r, c) {
    if (r1 < 0 || r < r1) r1 = r;
    if (c1 < 0 || c < c1) c1 = c;
    if (r > r2) r2 = r;
    if (c > c2) c2 = c;
  });
  return r1 < 0 ? null : { r1: r1, c1: c1, r2: r2, c2: c2 };
}

/* 读出 [r1..r2]×[c1..c2] 的显示值矩阵（公式格取缓存值，空串表示空单元格）。 */
function ttReadMatrix(store, r1, c1, r2, c2) {
  const h = r2 - r1 + 1, w = c2 - c1 + 1;
  if (h <= 0 || w <= 0) return [];
  const rows = new Array(h);
  for (let i = 0; i < h; i++) rows[i] = new Array(w).fill('');
  store.each(function (r, c, o) {
    if (r < r1 || r > r2 || c < c1 || c > c2) return;
    const v = o.v;
    rows[r - r1][c - c1] = (v === null || v === undefined) ? '' : String(v);
  });
  return rows;
}

/* 解析 "A1" / "A1:D100"（允许 $ 与空格）；非法返回 null。 */
function ttParseRange(text) {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?([0-9]+)\s*(?::\s*\$?([A-Za-z]{1,3})\$?([0-9]+)\s*)?$/.exec(text || '');
  if (!m) return null;
  const c1 = colIndex(m[1]), r1 = parseInt(m[2], 10) - 1;
  const c2 = m[3] ? colIndex(m[3]) : c1, r2 = m[4] ? parseInt(m[4], 10) - 1 : r1;
  if (c1 < 0 || c2 < 0 || r1 < 0 || r2 < 0) return null;
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

/* 按某列的值分组：rows 含表头，opts.headerRows 为表头行数。
   返回 [{ label, rows }]，label 为分组键（空值记作「（空白）」），
   顺序与各值在原表中的首次出现顺序一致。 */
function ttSplitByColumn(rows, col, opts) {
  const hr = Math.max(0, Math.floor((opts && opts.headerRows) || 0));
  const head = rows.slice(0, hr), data = rows.slice(hr);
  const map = new Map();
  for (let i = 0; i < data.length; i++) {
    const raw = data[i][col];
    const key = (raw === null || raw === undefined) ? '' : String(raw);
    let g = map.get(key);
    if (!g) { g = []; map.set(key, g); }
    g.push(data[i]);
  }
  const parts = [];
  map.forEach(function (g, key) {
    parts.push({ label: key === '' ? '（空白）' : key, rows: head.concat(g) });
  });
  return parts;
}

/* 按固定行数拆分：每 every 行一份，每份都带上表头行。 */
function ttSplitByRows(rows, every, opts) {
  const hr = Math.max(0, Math.floor((opts && opts.headerRows) || 0));
  const head = rows.slice(0, hr), data = rows.slice(hr);
  let step = Math.floor(Number(every));
  if (!isFinite(step) || step < 1) step = 1;
  const parts = [];
  for (let i = 0; i < data.length; i += step) {
    parts.push({ label: String(parts.length + 1), rows: head.concat(data.slice(i, i + step)) });
  }
  if (!parts.length) parts.push({ label: '1', rows: head.slice() });
  return parts;
}

/* 把多张表纵向追加成一张：head 用第一张表的表头，其余表去掉各自表头。
   opts.sourceColumn 为真时在末尾追加「来源」列（表头行的该列写「来源」）。 */
function ttMergeTables(tables, opts) {
  const hr = Math.max(0, Math.floor((opts && opts.headerRows) || 0));
  const withSrc = !!(opts && opts.sourceColumn);
  let width = 0;
  for (let i = 0; i < tables.length; i++) width = Math.max(width, ttMatrixWidth(tables[i].rows || []));
  const pad = function (row, name) {
    const out = new Array(width).fill('');
    for (let j = 0; j < width && j < row.length; j++) out[j] = row[j] === null || row[j] === undefined ? '' : row[j];
    if (withSrc) out.push(name);
    return out;
  };
  const out = [];
  if (hr > 0) {
    const first = (tables[0] && tables[0].rows) || [];
    for (let i = 0; i < hr; i++) {
      const row = pad(first[i] || [], '');
      if (withSrc) row[width] = (i === 0 ? '来源' : '');
      out.push(row);
    }
  }
  for (let i = 0; i < tables.length; i++) {
    const rows = tables[i].rows || [];
    const name = withSrc ? String(tables[i].name === null || tables[i].name === undefined ? '' : tables[i].name) : '';
    for (let r = hr; r < rows.length; r++) out.push(pad(rows[r], name));
  }
  return out;
}

/* 二维数组 → CSV 文本（CRLF 换行，前置 UTF-8 BOM 便于 Excel 识别中文）。 */
function ttCsvText(rows) {
  const lines = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || [];
    const cells = new Array(row.length);
    for (let j = 0; j < row.length; j++) {
      const t = String(row[j] === null || row[j] === undefined ? '' : row[j]);
      cells[j] = /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    }
    lines.push(cells.join(','));
  }
  return '\ufeff' + lines.join('\r\n') + (lines.length ? '\r\n' : '');
}

/* CRC-32（ZIP 头需要），标准多项式 0xEDB88320。 */
const TT_CRC_TABLE = (function () {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function ttCrc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = TT_CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* deflate-raw 压缩；环境不支持时返回 null，调用方退回「仅存储」。 */
async function ttDeflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  } catch (e) { return null; }
}

/* 打包成 ZIP：files 为 [{name, text}]，返回 Blob。
   可用 deflate 时用压缩（method 8），否则退回「仅存储」（method 0）。 */
async function ttZip(files) {
  const chunks = [], central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
  const enc = new TextEncoder();
  for (let i = 0; i < files.length; i++) {
    const nameBytes = enc.encode(files[i].name);
    const raw = enc.encode(files[i].text);
    const crc = ttCrc32(raw);
    let data = await ttDeflateRaw(raw);
    let method = 8;
    if (!data) { data = raw; method = 0; }
    const head = new Uint8Array(30 + nameBytes.length);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 20, true);                 /* version needed to extract */
    hv.setUint16(6, 0x0800, true);             /* 文件名为 UTF-8 */
    hv.setUint16(8, method, true);
    hv.setUint16(10, dosTime, true);
    hv.setUint16(12, dosDate, true);
    hv.setUint32(14, crc, true);
    hv.setUint32(18, data.length, true);
    hv.setUint32(22, raw.length, true);
    hv.setUint16(26, nameBytes.length, true);
    hv.setUint16(28, 0, true);
    head.set(nameBytes, 30);
    chunks.push(head, data);

    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);                 /* version made by */
    cv.setUint16(6, 20, true);                 /* version needed */
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);            /* 本地头偏移 */
    cen.set(nameBytes, 46);
    central.push(cen);
    offset += head.length + data.length;
  }
  let cdSize = 0;
  for (let i = 0; i < central.length; i++) cdSize += central[i].length;
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return new Blob(chunks.concat(central, [end]), { type: 'application/zip' });
}

/* 文本 → 二维数组：复用工程内的增量 CSV 解析器（自动嗅探分隔符）。 */
function ttParseDelimited(text) {
  const sc = csvScanner(null);
  const rows = sc.feed(String(text === null || text === undefined ? '' : text));
  const tail = sc.end();
  for (let i = 0; i < tail.length; i++) rows.push(tail[i]);
  /* 去掉尾部的全空行（文件末尾的换行会多出一行） */
  while (rows.length) {
    const last = rows[rows.length - 1];
    let empty = true;
    for (let j = 0; j < last.length; j++) if (String(last[j] || '') !== '') { empty = false; break; }
    if (!empty) break;
    rows.pop();
  }
  return rows;
}

/* ============================== 二、执行层 ============================== */

/* 把 rows 写进工作表：文本按原样、数值保持数值；逐格登记撤销脏键。 */
function ttWriteRows(sheet, r0, c0, rows) {
  const st = sheet._store;
  let written = 0, truncated = false;
  for (let i = 0; i < rows.length; i++) {
    const r = r0 + i;
    if (r >= st.maxr) { truncated = true; break; }
    const row = rows[i] || [];
    for (let j = 0; j < row.length; j++) {
      const c = c0 + j;
      if (c >= st.maxc) { truncated = true; break; }
      const v = row[j];
      if (v === '' || v === null || v === undefined) continue;
      st.writeV(r, c, typeof v === 'number' ? v : String(v));
      markDirtyKey(sheet.name, r + '_' + c);
      written++;
    }
  }
  return { written: written, truncated: truncated };
}

/* 冷块全部换入后再读表；换入失败给出可读原因。 */
async function ttEnsureHot(sheet) {
  if (!sheet._store.hasCold()) return;
  if (typeof blockOverflowLoadAll === 'function') {
    await blockOverflowLoadAll();
  }
  if (sheet._store.hasCold()) {
    throw new Error('工作表「' + sheet.name + '」还有未换入的冷数据块，请稍后重试');
  }
}

/* 取源矩阵：range 为空表示当前工作表已用区域。 */
async function ttSourceMatrix(sheet, range) {
  await ttEnsureHot(sheet);
  const st = sheet._store;
  let box = range;
  if (!box) {
    box = ttUsedBounds(st);
    if (!box) throw new Error('工作表「' + sheet.name + '」没有可拆分的数据');
  }
  if (box.r2 >= st.maxr || box.c2 >= st.maxc) throw new Error('区域超出工作表范围');
  return { box: box, rows: ttReadMatrix(st, box.r1, box.c1, box.r2, box.c2) };
}

/* 现有工作表名集合（用于取唯一名） */
function ttUsedSheetNames() {
  const used = Object.create(null);
  for (let i = 0; i < sheets.length; i++) used[sheets[i].name] = true;
  return used;
}

function ttDownloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1500);
}

/* 执行拆分。cfg：
     { sheet, range, headerRows, mode:'col'|'rows', col, every, dest:'sheet'|'csv', prefix } */
async function ttRunSplit(cfg) {
  const sheet = cfg.sheet || CS();
  const src = await ttSourceMatrix(sheet, cfg.range);
  const rows = src.rows;
  if (rows.length > TT_MAX.rows) throw new Error('参与拆分的行数超过上限 ' + TT_MAX.rows + ' 行');
  const hr = clamp(Math.floor(cfg.headerRows || 0), 0, TT_MAX.headerRows);
  if (hr >= rows.length && rows.length > 1) throw new Error('表头行数不能大于数据总行数');
  const opts = { headerRows: hr };
  let parts;
  if (cfg.mode === 'rows') {
    parts = ttSplitByRows(rows, cfg.every, opts);
  } else {
    const col = Math.floor(cfg.col) - src.box.c1;      /* 转成矩阵内相对列 */
    if (col < 0 || col >= (src.box.c2 - src.box.c1 + 1)) throw new Error('指定的拆分列不在所选区域内');
    parts = ttSplitByColumn(rows, col, opts);
  }
  if (parts.length > TT_MAX.splitParts) {
    throw new Error('拆分将产生 ' + parts.length + ' 份，超过上限 ' + TT_MAX.splitParts + ' 份；' +
      '请改用「按固定行数拆分」，或先在「按某列的值拆分」中减少不同取值');
  }
  const prefix = String(cfg.prefix || '');
  if (cfg.dest === 'csv') {
    const usedFiles = Object.create(null);
    const files = [];
    for (let i = 0; i < parts.length && i < TT_MAX.fileNames; i++) {
      const nm = ttUniqueName(ttCleanName(prefix + parts[i].label, 60), usedFiles, 60) + '.csv';
      files.push({ name: nm, text: ttCsvText(parts[i].rows) });
    }
    const blob = await ttZip(files);
    ttDownloadBlob(blob, ttCleanName(prefix + sheet.name + '-拆分', 60) + '.zip');
    toast('已导出 ' + files.length + ' 个 CSV（打包为 zip）');
    return { parts: parts.length, files: files.length, dest: 'csv' };
  }
  /* 写入当前簿：新工作表紧跟在源表后面，并切到第一张结果表 */
  pushUndo();
  const used = ttUsedSheetNames();
  const at = sheets.indexOf(sheet);
  const created = [];
  for (let i = 0; i < parts.length; i++) {
    const nm = ttUniqueName(prefix + parts[i].label, used, TT_MAX.nameLen);
    const sh = mkSheet(nm);
    ttWriteRows(sh, 0, 0, parts[i].rows);
    sheets.splice(at + 1 + i, 0, sh);
    created.push(sh);
  }
  if (created.length) curSheet = sheets.indexOf(created[0]);
  layout();
  renderSheetTabs();
  renderGrid();
  toast('已拆分为 ' + created.length + ' 张工作表');
  return { parts: parts.length, created: created.length, dest: 'sheet' };
}

/* 执行合并。cfg：
     { tables:[{name, rows}], headerRows, sourceColumn, outName } */
function ttRunMerge(cfg) {
  const tables = (cfg.tables || []).filter(function (t) { return t && t.rows && t.rows.length; });
  if (!tables.length) throw new Error('没有可合并的数据');
  let total = 0;
  for (let i = 0; i < tables.length; i++) total += tables[i].rows.length;
  if (total > TT_MAX.rows) throw new Error('参与合并的行数超过上限 ' + TT_MAX.rows + ' 行');
  const hr = clamp(Math.floor(cfg.headerRows || 0), 0, TT_MAX.headerRows);
  const rows = ttMergeTables(tables, { headerRows: hr, sourceColumn: !!cfg.sourceColumn });
  pushUndo();
  const used = ttUsedSheetNames();
  const nm = ttUniqueName(cfg.outName || '合并结果', used, TT_MAX.nameLen);
  const sh = mkSheet(nm);
  const res = ttWriteRows(sh, 0, 0, rows);
  sheets.push(sh);
  curSheet = sheets.length - 1;
  layout();
  renderSheetTabs();
  renderGrid();
  toast('已合并 ' + tables.length + ' 张表、' + res.written + ' 个单元格到「' + nm + '」');
  return { sheets: tables.length, cells: res.written, name: nm };
}

/* 读取一个外部文本文件 → 二维数组（先探测编码）。 */
async function ttReadFileRows(file, enc) {
  const want = enc && enc !== 'auto' ? enc : null;
  const encoding = want || await probeFileEncoding(file);
  const buf = await file.arrayBuffer();
  const text = makeTextDecoder(encoding).decode(new Uint8Array(buf));
  return { encoding: encoding, rows: ttParseDelimited(text) };
}

/* 从某个 sheet 读出行（供合并用，含冷块换入） */
async function ttSheetRows(sheet) {
  const src = await ttSourceMatrix(sheet, null);
  return src.rows;
}

/* ============================== 三、界面层 ============================== */

/* 表头行数控件取值的统一解释：模式 + 自定义值 → 行数（auto 时用检测结果） */
function ttHeaderOf(mode, customN, detected) {
  if (mode === 'custom') {
    const n = Math.floor(Number(customN));
    return isFinite(n) && n >= 0 ? clamp(n, 0, TT_MAX.headerRows) : 0;
  }
  if (mode === 'first') return 1;
  return clamp(Math.floor(detected || 0), 0, TT_MAX.headerRows);
}

/* 表头行数控件的 HTML（拆分/合并对话框共用） */
function ttHeaderControls(idPrefix, detected) {
  return '<div class="frow"><label>表头行数</label>' +
    '<select class="sel" id="' + idPrefix + 'HMode" style="flex:0 0 132px">' +
    dlgOpts([['auto', '自动检测'], ['first', '第一行'], ['custom', '自定义']], 'auto') + '</select>' +
    '<input class="inp" id="' + idPrefix + 'HN" type="number" min="0" max="' + TT_MAX.headerRows + '" value="1" ' +
    'style="flex:0 0 74px" disabled>' +
    '<span class="hint" id="' + idPrefix + 'HTip">' + (detected == null ? '' : '检测结果：' + detected + ' 行') + '</span></div>';
}

/* 绑定表头行数控件的联动（模式切换启用自定义输入框） */
function ttBindHeader(dlg, idPrefix) {
  const mode = dlg.querySelector('#' + idPrefix + 'HMode');
  const num = dlg.querySelector('#' + idPrefix + 'HN');
  if (!mode || !num) return;
  const sync = function () { num.disabled = mode.value !== 'custom'; };
  mode.addEventListener('change', sync);
  sync();
}

/* 渲染「拆分预览」 */
function ttRenderPreview(box, parts, dest) {
  if (!box) return;
  if (!parts.length) { box.innerHTML = '<div class="hint">没有可拆分的行。</div>'; return; }
  const max = 60;
  const head = '<tr><th>#</th><th>名称</th><th>行数</th><th>示例</th></tr>';
  const body = parts.slice(0, max).map(function (p, i) {
    const dataRows = p.rows.length;
    let sample = '';
    for (let r = p.rows.length - 1; r >= 0; r--) {
      const row = p.rows[r] || [];
      for (let j = 0; j < row.length; j++) if (String(row[j] || '') !== '') { sample = String(row[j]); break; }
      if (sample) break;
    }
    return '<tr><td>' + (i + 1) + '</td><td>' + esc(p.label) + '</td><td>' + dataRows + '</td><td>' + esc(sample) + '</td></tr>';
  }).join('');
  box.innerHTML = '<div class="tt-pvsum">共 <b>' + parts.length + '</b> 份' +
    (dest === 'csv' ? '（将打包为 1 个 zip）' : '（将在当前簿新建 ' + parts.length + ' 张工作表）') +
    (parts.length > max ? '，下表仅列前 ' + max + ' 份' : '') + '</div>' +
    '<div class="tt-pvwrap"><table class="tt-pv">' + head + body + '</table></div>';
}

/* ---------------- 拆分对话框 ---------------- */
const splitDlgCtx = { mode: 'col', dest: 'sheet' };

Object.assign(DIALOGS, {
  splitTableDlg: {
    title: '拆分表格', width: 620,
    body: function (ctx) {
      const sheet = CS();
      const st = sheet._store;
      let box = null, detected = null, err = '';
      try { box = ttUsedBounds(st); } catch (e) { err = e && e.message ? e.message : String(e); }
      const ns = normSel();
      const selBox = { r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2 };
      const defBox = (!err && selBox.r1 !== selBox.r2) || (!err && selBox.c1 !== selBox.c2) ? selBox : (box || selBox);
      if (box && !err) {
        try { detected = ttDetectHeaderRows(ttReadMatrix(st, box.r1, box.c1, box.r2, Math.min(box.c2, box.c1 + 30))); }
        catch (e) { detected = null; }
      }
      const rangeTxt = defBox ? (refOf(defBox.r1, defBox.c1) + ':' + refOf(defBox.r2, defBox.c2)) : 'A1';
      const cols = [];
      if (box) {
        for (let c = box.c1; c <= box.c2 && cols.length < 60; c++) {
          let label = colName(c) + ' 列';
          try {
            const head = st.readV(box.r1, c);
            if (head !== '' && head !== null && head !== undefined) label += '（' + String(head).slice(0, 12) + '）';
          } catch (e) { /* 冷块：退化为列标 */ }
          cols.push([String(c), label]);
        }
      }
      const st0 = splitDlgCtx;
      return (err ? '<div class="hint" style="color:#c0392b">' + esc(err) + '</div>' : '') +
        '<div class="frow"><label>数据范围</label><input class="inp" id="stRange" value="' + dlgEscAttr(rangeTxt) + '">' +
        '<span class="hint">留空按整表已用区域</span></div>' +
        ttHeaderControls('st', detected) +
        '<div class="tt-sec">拆分方式</div>' +
        '<div class="frow"><label></label><div class="tt-radios">' +
        '<label class="tt-radio"><input type="radio" name="stMode" value="col"' + (st0.mode === 'col' ? ' checked' : '') + '>按某列的值拆分</label>' +
        '<label class="tt-radio"><input type="radio" name="stMode" value="rows"' + (st0.mode === 'rows' ? ' checked' : '') + '>按固定行数拆分</label>' +
        '</div></div>' +
        '<div class="frow" id="stColRow"><label>拆分依据列</label><select class="sel" id="stCol">' +
        (cols.length ? dlgOpts(cols, cols[0][0]) : '<option value="">（无可用列）</option>') + '</select></div>' +
        '<div class="frow" id="stEveryRow"><label>每份行数</label><input class="inp" id="stEvery" type="number" min="1" value="100" style="flex:0 0 110px">' +
        '<span class="hint">不含表头行</span></div>' +
        '<div class="tt-sec">结果去向</div>' +
        '<div class="frow"><label></label><div class="tt-radios">' +
        '<label class="tt-radio"><input type="radio" name="stDest" value="sheet"' + (st0.dest === 'sheet' ? ' checked' : '') + '>当前簿内新建工作表</label>' +
        '<label class="tt-radio"><input type="radio" name="stDest" value="csv"' + (st0.dest === 'csv' ? ' checked' : '') + '>导出为多个 CSV（打包 zip）</label>' +
        '</div></div>' +
        '<div class="frow"><label>名称前缀</label><input class="inp" id="stPrefix" placeholder="可留空，例如：华东-" value=""></div>' +
        '<div class="frow"><label></label><button class="btn" id="stPreviewBtn">预览拆分结果</button></div>' +
        '<div id="stPreview" class="tt-preview"><div class="hint">点击「预览拆分结果」查看将要生成的份数与行数。</div></div>';
    },
    foot: [{ label: '取消' }, {
      label: '开始拆分', cls: 'pri', fn: function (dlg) {
        const mode = (dlg.querySelector('input[name="stMode"]:checked') || {}).value || 'col';
        const dest = (dlg.querySelector('input[name="stDest"]:checked') || {}).value || 'sheet';
        const rangeTxt = dlg.querySelector('#stRange').value.trim();
        let range = null;
        if (rangeTxt) {
          range = ttParseRange(rangeTxt);
          if (!range) { toast('数据范围格式应为 A1 或 A1:D100'); return false; }
        }
        const sheet = CS();
        let box;
        try { box = range || ttUsedBounds(sheet._store); }
        catch (e) { toast(e && e.message ? e.message : String(e)); return false; }
        if (!box) { toast('当前工作表没有数据'); return false; }
        if (box.r2 >= sheet._store.maxr || box.c2 >= sheet._store.maxc) {
          toast('数据范围 ' + rangeTxt + ' 超出工作表当前容量'); return false;
        }
        const colSel = dlg.querySelector('#stCol');
        const every = dlg.querySelector('#stEvery').value;
        const detected = ttDetectHeaderRows(ttReadMatrix(sheet._store, box.r1, box.c1, box.r2, Math.min(box.c2, box.c1 + 30)));
        const cfg = {
          sheet: sheet, range: range, mode: mode,
          headerRows: ttHeaderOf(dlg.querySelector('#stHMode').value, dlg.querySelector('#stHN').value, detected),
          col: colSel && colSel.value ? parseInt(colSel.value, 10) : (box ? box.c1 : 0),
          every: every,
          dest: dest,
          prefix: dlg.querySelector('#stPrefix').value
        };
        if (mode === 'col' && (!colSel || !colSel.value)) { toast('请选择拆分依据列'); return false; }
        splitDlgCtx.mode = mode; splitDlgCtx.dest = dest;
        ttRunSplit(cfg).catch(function (e) {
          toast('拆分未完成：' + (e && e.message ? e.message : e));
          if (window.RSLog) window.RSLog.warn('表格工具', '拆分失败', e && e.stack ? e.stack : '');
        });
      }
    }],
    onOpen: function (dlg) {
      const sheet = CS();
      ttBindHeader(dlg, 'st');
      const syncMode = function () {
        const mode = (dlg.querySelector('input[name="stMode"]:checked') || {}).value || 'col';
        dlg.querySelector('#stColRow').style.display = mode === 'col' ? '' : 'none';
        dlg.querySelector('#stEveryRow').style.display = mode === 'rows' ? '' : 'none';
      };
      $$('input[name="stMode"]', dlg).forEach(function (r) { r.addEventListener('change', syncMode); });
      syncMode();
      const mkParts = function () {
        const rangeTxt = dlg.querySelector('#stRange').value.trim();
        const range = rangeTxt ? ttParseRange(rangeTxt) : null;
        if (rangeTxt && !range) throw new Error('数据范围格式应为 A1 或 A1:D100');
        const box = range || ttUsedBounds(sheet._store);
        if (!box) throw new Error('当前工作表没有数据');
        const rows = ttReadMatrix(sheet._store, box.r1, box.c1, box.r2, box.c2);
        const detected = ttDetectHeaderRows(rows);
        const hr = ttHeaderOf(dlg.querySelector('#stHMode').value, dlg.querySelector('#stHN').value, detected);
        dlg.querySelector('#stHTip').textContent = '检测结果：' + detected + ' 行';
        const mode = (dlg.querySelector('input[name="stMode"]:checked') || {}).value || 'col';
        if (mode === 'rows') return { parts: ttSplitByRows(rows, dlg.querySelector('#stEvery').value, { headerRows: hr }) };
        const colSel = dlg.querySelector('#stCol');
        const col = Math.floor(colSel.value) - box.c1;
        if (!(col >= 0) || col > box.c2 - box.c1) throw new Error('指定的拆分列不在所选区域内');
        return { parts: ttSplitByColumn(rows, col, { headerRows: hr }) };
      };
      dlg.querySelector('#stPreviewBtn').addEventListener('click', function () {
        const box = dlg.querySelector('#stPreview');
        try {
          const r = mkParts();
          const dest = (dlg.querySelector('input[name="stDest"]:checked') || {}).value || 'sheet';
          ttRenderPreview(box, r.parts, dest);
        } catch (e) {
          box.innerHTML = '<div class="hint" style="color:#c0392b">' + esc(e && e.message ? e.message : String(e)) + '</div>';
        }
      });
    }
  }
});

/* ---------------- 合并对话框 ---------------- */
const mergeDlgCtx = { source: 'sheets' };

Object.assign(DIALOGS, {
  mergeTableDlg: {
    title: '合并表格', width: 620,
    body: function (ctx) {
      const st0 = mergeDlgCtx;
      const names = sheets.map(function (s, i) { return { i: i, name: s.name }; });
      const list = names.map(function (n) {
        return '<label class="tt-item"><input type="checkbox" class="mkSheet" value="' + n.i + '"' +
          (sheets.length > 1 ? ' checked' : ' checked') + '><span>' + esc(n.name) + '</span></label>';
      }).join('');
      return '<div class="tt-sec">数据来源</div>' +
        '<div class="frow"><label></label><div class="tt-radios">' +
        '<label class="tt-radio"><input type="radio" name="mgSrc" value="sheets"' + (st0.source === 'sheets' ? ' checked' : '') + '>当前簿的工作表</label>' +
        '<label class="tt-radio"><input type="radio" name="mgSrc" value="files"' + (st0.source === 'files' ? ' checked' : '') + '>外部文件（CSV / TXT）</label>' +
        '</div></div>' +
        '<div id="mgSheetPanel"><div class="tt-list">' + list + '</div>' +
        '<div class="hint">按列表顺序自上而下追加；每张表各自的表头行按下方设置识别。</div></div>' +
        '<div id="mgFilePanel" style="display:none">' +
        '<div class="frow"><label>选择文件</label><input class="inp" id="mgFiles" type="file" multiple accept=".csv,.tsv,.txt,text/csv,text/plain" style="height:auto;padding:4px 8px"></div>' +
        '<div class="frow"><label>文件编码</label><select class="sel" id="mgEnc">' +
        dlgOpts([['auto', '自动探测']].concat(TEXT_ENCODINGS.map(function (e) { return [e, textEncLabel(e)]; })), 'auto') + '</select></div>' +
        '<div class="hint" id="mgFileTip">尚未选择文件。</div></div>' +
        ttHeaderControls('mg', null) +
        '<div class="frow"><label>来源列</label><label class="tt-radio"><input type="checkbox" id="mgSrcCol">' +
        '在末尾追加「来源」列，标注每行来自哪张表 / 哪个文件</label></div>' +
        '<div class="frow"><label>输出表名</label><input class="inp" id="mgOut" value="合并结果"></div>' +
        '<div class="frow"><label></label><button class="btn" id="mgPreviewBtn">预览合并结果</button></div>' +
        '<div id="mgPreview" class="tt-preview"><div class="hint">点击「预览合并结果」查看总行数与列数。</div></div>';
    },
    foot: [{ label: '取消' }, {
      label: '开始合并', cls: 'pri', fn: function (dlg) {
        const src = (dlg.querySelector('input[name="mgSrc"]:checked') || {}).value || 'sheets';
        const srcCol = dlg.querySelector('#mgSrcCol').checked;
        const outName = dlg.querySelector('#mgOut').value;
        mergeDlgCtx.source = src;
        const run = async function () {
          const hr = clamp(Math.floor(Number(dlg.querySelector('#mgHN').value) || 0), 0, TT_MAX.headerRows);
          const mode = dlg.querySelector('#mgHMode').value;
          const tables = [];
          if (src === 'files') {
            const files = dlg.__ttFiles || [];
            if (!files.length) throw new Error('请先选择要合并的文件');
            for (let i = 0; i < files.length; i++) tables.push({ name: files[i].name, rows: files[i].rows });
          } else {
            const picks = $$('input.mkSheet', dlg).filter(function (x) { return x.checked; });
            if (!picks.length) throw new Error('请至少勾选一张工作表');
            for (let i = 0; i < picks.length; i++) {
              const sh = sheets[parseInt(picks[i].value, 10)];
              if (!sh) continue;
              const rows = await ttSheetRows(sh);
              tables.push({ name: sh.name, rows: rows });
            }
          }
          /* 表头行数：auto 用第一张表检测；自定义/第一行直接取 */
          let headerRows;
          if (mode === 'auto') {
            headerRows = tables.length ? ttDetectHeaderRows(tables[0].rows) : 1;
          } else {
            headerRows = ttHeaderOf(mode, dlg.querySelector('#mgHN').value, 0);
          }
          ttRunMerge({ tables: tables, headerRows: headerRows, sourceColumn: srcCol, outName: outName });
        };
        run().catch(function (e) {
          toast('合并未完成：' + (e && e.message ? e.message : e));
          if (window.RSLog) window.RSLog.warn('表格工具', '合并失败', e && e.stack ? e.stack : '');
        });
      }
    }],
    onOpen: function (dlg) {
      ttBindHeader(dlg, 'mg');
      const syncSrc = function () {
        const src = (dlg.querySelector('input[name="mgSrc"]:checked') || {}).value || 'sheets';
        dlg.querySelector('#mgSheetPanel').style.display = src === 'sheets' ? '' : 'none';
        dlg.querySelector('#mgFilePanel').style.display = src === 'files' ? '' : 'none';
      };
      $$('input[name="mgSrc"]', dlg).forEach(function (r) { r.addEventListener('change', syncSrc); });
      syncSrc();
      const input = dlg.querySelector('#mgFiles');
      input.addEventListener('change', function () {
        const tip = dlg.querySelector('#mgFileTip');
        const chosen = Array.prototype.slice.call(input.files || []);
        dlg.__ttFiles = [];
        if (!chosen.length) { tip.textContent = '尚未选择文件。'; return; }
        tip.textContent = '正在读取 ' + chosen.length + ' 个文件…';
        (async function () {
          const enc = dlg.querySelector('#mgEnc').value;
          const out = [];
          for (let i = 0; i < chosen.length; i++) {
            try {
              const r = await ttReadFileRows(chosen[i], enc);
              out.push({ name: chosen[i].name, rows: r.rows, encoding: r.encoding });
            } catch (e) {
              throw new Error('读取「' + chosen[i].name + '」失败：' + (e && e.message ? e.message : e));
            }
          }
          dlg.__ttFiles = out;
          let rows = 0, cols = 0;
          for (let i = 0; i < out.length; i++) { rows += out[i].rows.length; cols = Math.max(cols, ttMatrixWidth(out[i].rows)); }
          tip.textContent = '已读取 ' + out.length + ' 个文件，合计 ' + rows + ' 行、最多 ' + cols + ' 列（编码：' +
            out.map(function (o) { return textEncLabel(o.encoding); }).join('、') + '）。';
        })().catch(function (e) {
          dlg.__ttFiles = [];
          tip.textContent = e && e.message ? e.message : String(e);
        });
      });
      dlg.querySelector('#mgPreviewBtn').addEventListener('click', function () {
        const box = dlg.querySelector('#mgPreview');
        const src = (dlg.querySelector('input[name="mgSrc"]:checked') || {}).value || 'sheets';
        box.innerHTML = '<div class="hint">正在统计…</div>';
        (async function () {
          const tables = [];
          if (src === 'files') {
            const files = dlg.__ttFiles || [];
            if (!files.length) throw new Error('请先选择要合并的文件');
            for (let i = 0; i < files.length; i++) tables.push({ name: files[i].name, rows: files[i].rows });
          } else {
            const picks = $$('input.mkSheet', dlg).filter(function (x) { return x.checked; });
            if (!picks.length) throw new Error('请至少勾选一张工作表');
            for (let i = 0; i < picks.length; i++) {
              const sh = sheets[parseInt(picks[i].value, 10)];
              if (sh) tables.push({ name: sh.name, rows: await ttSheetRows(sh) });
            }
          }
          const mode = dlg.querySelector('#mgHMode').value;
          const hr = mode === 'auto' ? ttDetectHeaderRows(tables[0].rows) : ttHeaderOf(mode, dlg.querySelector('#mgHN').value, 0);
          const srcCol = dlg.querySelector('#mgSrcCol').checked;
          const merged = ttMergeTables(tables, { headerRows: hr, sourceColumn: srcCol });
          let cols = 0;
          for (let i = 0; i < tables.length; i++) cols = Math.max(cols, ttMatrixWidth(tables[i].rows));
          const head = [];
          for (let i = 0; i < Math.min(hr, merged.length); i++) head.push('<tr>' + merged[i].slice(0, 8).map(function (v) { return '<td>' + esc(v) + '</td>'; }).join('') + '</tr>');
          box.innerHTML = '<div class="tt-pvsum">来源 <b>' + tables.length + '</b> 个 · 表头 <b>' + hr + '</b> 行 · 合计 <b>' +
            merged.length + '</b> 行 × <b>' + (cols + (srcCol ? 1 : 0)) + '</b> 列' +
            (srcCol ? '（含「来源」列）' : '') + '</div>' +
            (head.length ? '<div class="tt-pvwrap"><table class="tt-pv">' + head + '</table></div>' : '<div class="hint">按 0 行表头合并。</div>');
        })().catch(function (e) {
          box.innerHTML = '<div class="hint" style="color:#c0392b">' + esc(e && e.message ? e.message : String(e)) + '</div>';
        });
      });
    }
  }
});

/* ---------------- 动作与菜单 ---------------- */
Object.assign(ACTIONS, {
  splitTable: function () { splitDlgCtx.mode = 'col'; splitDlgCtx.dest = 'sheet'; openDialog('splitTableDlg'); },
  splitTableCol: function () { splitDlgCtx.mode = 'col'; splitDlgCtx.dest = 'sheet'; openDialog('splitTableDlg'); },
  splitTableRows: function () { splitDlgCtx.mode = 'rows'; splitDlgCtx.dest = 'sheet'; openDialog('splitTableDlg'); },
  splitTableCsv: function () { splitDlgCtx.mode = 'col'; splitDlgCtx.dest = 'csv'; openDialog('splitTableDlg'); },
  mergeTable: function () { mergeDlgCtx.source = 'sheets'; openDialog('mergeTableDlg'); },
  mergeTableSheets: function () { mergeDlgCtx.source = 'sheets'; openDialog('mergeTableDlg'); },
  mergeTableFiles: function () { mergeDlgCtx.source = 'files'; openDialog('mergeTableDlg'); }
});

Object.assign(MENUS, {
  mSplitTable: [
    { label: '拆分表格（对话框内切换方式）…', icon: 'splittable', act: 'splitTable' },
    { sep: 1 },
    { label: '按某列的值拆分…', icon: 'tableTool', act: 'splitTableCol' },
    { label: '按固定行数拆分…', icon: 'series', act: 'splitTableRows' },
    { sep: 1 },
    { label: '拆分并导出多个 CSV…', icon: 'cloud', act: 'splitTableCsv' }
  ],
  mMergeTable: [
    { label: '合并表格（对话框内切换来源）…', icon: 'mergetable', act: 'mergeTable' },
    { sep: 1 },
    { label: '合并当前工作簿的工作表…', icon: 'tableTool', act: 'mergeTableSheets' },
    { label: '合并外部文件（CSV / TXT）…', icon: 'openFile', act: 'mergeTableFiles' }
  ]
});

/* 暴露到全局（单文件版与断言按全局名访问） */
window.ttIsNumericText = ttIsNumericText;
window.ttDetectHeaderRows = ttDetectHeaderRows;
window.ttCleanName = ttCleanName;
window.ttUniqueName = ttUniqueName;
window.ttParseRange = ttParseRange;
window.ttSplitByColumn = ttSplitByColumn;
window.ttSplitByRows = ttSplitByRows;
window.ttMergeTables = ttMergeTables;
window.ttCsvText = ttCsvText;
window.ttCrc32 = ttCrc32;
window.ttZip = ttZip;
window.ttParseDelimited = ttParseDelimited;
window.ttReadMatrix = ttReadMatrix;
window.ttUsedBounds = ttUsedBounds;
window.ttRunSplit = ttRunSplit;
window.ttRunMerge = ttRunMerge;
