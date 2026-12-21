/* ===========================================================================
 * file-io.js —— S4.5.1 文本编码探测与纯前端 .xlsx 数据读取
 * 不依赖 DOM；数据与公式口径和对照树一致，另补 ZIP 目录与解压资源边界。
 * ========================================================================== */
'use strict';

const TEXT_PROBE_BYTES = 256 * 1024;
const TEXT_ENCODINGS = ['utf-8', 'gb18030', 'gbk', 'big5', 'utf-16le', 'utf-16be'];
const TEXT_ENC_LABEL = {
  'utf-8': 'UTF-8', 'gb18030': 'GB18030', 'gbk': 'GBK',
  'big5': 'Big5（繁体）', 'utf-16le': 'UTF-16LE', 'utf-16be': 'UTF-16BE'
};
const XLSX_MAX_BUFFER_BYTES = 64 * 1024 * 1024;   /* 整读路径：需要把文件完整放进内存 */
const XLSX_MAX_FILE_BYTES = 512 * 1024 * 1024;    /* 流式路径：只按区间读取，上限是产品口径而非内存需求 */
const XLSX_MAX_BUFFER_ENTRY = 64 * 1024 * 1024;   /* 整读的小条目（workbook/rels/sharedStrings）上限 */
const XLSX_MAX_ENTRY_BYTES = 512 * 1024 * 1024;   /* 流式单条目产出上限：分段消费，不整段驻留 */
const XLSX_STREAM_TOTAL_BYTES = 1024 * 1024 * 1024; /* 流式累计产出上限 */
const XLSX_MAX_TOTAL_BYTES = 256 * 1024 * 1024;  /* 整读路径累计上限 */
const XLSX_MAX_ENTRIES = 10000;

function detectTextEncoding(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return 'utf-8';
  if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return 'utf-16le';
  if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) return 'utf-16be';
  if (typeof TextDecoder === 'function') {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(b, { stream: true });
      return 'utf-8';
    } catch (e) { return 'gb18030'; }
  }
  return 'utf-8';
}
function makeTextDecoder(enc) {
  try { return new TextDecoder(enc); }
  catch (e) { return new TextDecoder('utf-8'); }
}
function textEncLabel(enc) { return TEXT_ENC_LABEL[enc] || String(enc || 'UTF-8').toUpperCase(); }

async function xlsxInflateRaw(raw, maxBytes) {
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  w.write(raw).then(function () { return w.close(); }, function () {});
  const reader = ds.readable.getReader(), chunks = [];
  let total = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    if (r.value && r.value.length) {
      total += r.value.length;
      if (total > maxBytes) throw new Error('.xlsx 解压内容超过安全上限');
      chunks.push(r.value);
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (let i = 0; i < chunks.length; i++) { out.set(chunks[i], off); off += chunks[i].length; }
  return out;
}
function xlsxUtf8(bytes, start, len) {
  if (!Number.isInteger(start) || start < 0 || start > bytes.length ||
      (len >= 0 && (len > bytes.length - start))) throw new Error('ZIP 条目边界无效');
  const sub = len < 0 ? bytes.subarray(start) : bytes.subarray(start, start + len);
  return makeTextDecoder('utf-8').decode(sub);
}
async function xlsxUnzip(bytes, keep) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 22) throw new Error('不是有效的 .xlsx 文件（ZIP 过短）');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  const from = Math.max(0, b.length - 66000);
  for (let i = b.length - 22; i >= from; i--) {
    if (dv.getUint8(i) === 0x50 && dv.getUint8(i + 1) === 0x4b &&
      dv.getUint8(i + 2) === 0x05 && dv.getUint8(i + 3) === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 .xlsx 文件（未找到 ZIP 目录）');
  const count = dv.getUint16(eocd + 10, true);
  if (count > XLSX_MAX_ENTRIES) throw new Error('.xlsx 条目数超过安全上限');
  let p = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new Error('暂不支持 ZIP64，请另存为普通 .xlsx');
  const out = {};
  let totalBytes = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true), rawSize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), cmtLen = dv.getUint16(p + 32, true);
    const loOff = dv.getUint32(p + 42, true);
    if (loOff === 0xffffffff) throw new Error('暂不支持 ZIP64，请另存为普通 .xlsx');
    const name = xlsxUtf8(b, p + 46, nameLen);
    const next = p + 46 + nameLen + extraLen + cmtLen;
    if (next > b.length || loOff + 30 > b.length) throw new Error('ZIP 条目目录越界');
    const lnLen = dv.getUint16(loOff + 26, true), leLen = dv.getUint16(loOff + 28, true);
    const dataStart = loOff + 30 + lnLen + leLen;
    if (dataStart > b.length || compSize > b.length - dataStart) throw new Error('ZIP 条目数据越界');
    p = next;
    if (keep && !keep(name)) continue;
    if (rawSize > XLSX_MAX_ENTRY_BYTES || totalBytes + rawSize > XLSX_MAX_TOTAL_BYTES) {
      throw new Error('.xlsx 解压总量超过安全上限');
    }
    if (method !== 0 && method !== 8) throw new Error('暂不支持此 ZIP 压缩方式：' + method);
    const raw = b.subarray(dataStart, dataStart + compSize);
    let decoded;
    if (method === 0) decoded = raw;
    else decoded = await xlsxInflateRaw(raw, Math.min(rawSize, XLSX_MAX_TOTAL_BYTES - totalBytes));
    if (decoded.length !== rawSize) throw new Error('ZIP 条目实际大小与目录不一致');
    totalBytes += rawSize;
    out[name] = xlsxUtf8(decoded, 0, -1);
  }
  return out;
}
function xlsxXmlDec(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, '&');
}
function xlsxHasSheetRef(expr) {
  return String(expr == null ? '' : expr).replace(/"[^"]*"/g, '').indexOf('!') >= 0;
}
function xlsxColIndex(ref) {
  const s = String(ref || '').toUpperCase();
  let n = 0, hit = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64); hit = true;
  }
  return hit ? n - 1 : -1;
}
function xlsxNormPath(t) {
  let s = String(t || '');
  if (!s) return '';
  if (s.charAt(0) === '/') return s.slice(1);
  s = 'xl/' + s;
  const parts = [];
  s.split('/').forEach(function (seg) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  });
  return parts.join('/');
}
function xlsxParseSi(seg) {
  if (seg === undefined || seg === null) return '';
  const inner = String(seg).replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  const ts = inner.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [];
  let s = '';
  for (let j = 0; j < ts.length; j++) {
    const mm = ts[j].match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
    s += mm ? xlsxXmlDec(mm[1]) : '';
  }
  return s;
}
function xlsxShared(xml) {
  const out = [];
  if (!xml) return out;
  const re = /<si\b[^>]*\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(String(xml)))) out.push(xlsxParseSi(m[1]));
  return out;
}
/* W17（审计项 #6）：sharedStrings.xml 分块流式解析——不再整读条目文本。
   语义与 xlsxShared 完全一致（<si> 条目、rPh 剔除、<t> 拼接、实体解码），
   只是「整文本正则扫描」换成「块到达即扫、缓冲只留未闭合尾巴」。
   依赖 xlsxPumpEntry（file-io-stream.js，运行时解析——加载序在其后）。 */
async function xlsxSharedStream(source, index, name) {
  const out = [];
  if (!index || !index.byPath || !index.byPath[name]) return out;
  const re = /<si\b[^>]*\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let buf = '';
  async function drain() {
    let m, last = 0;
    while ((m = re.exec(buf))) { out.push(xlsxParseSi(m[1])); last = re.lastIndex; }
    if (last > 0) buf = buf.slice(last);
    /* 防病态巨型条目撑爆缓冲：超 4 MB 仍无完整条目时从最后一个 '<' 截断
       （任何 <si> 必以 '<' 开头，安全） */
    if (buf.length > 4194304) { const cut = buf.lastIndexOf('<'); if (cut > 0) buf = buf.slice(cut); }
  }
  await xlsxPumpEntry(source, index, name, function (text) { buf += text; return drain(); }, {});
  await drain();
  return out;
}
function xlsxInlineText(inner) {
  const seg = String(inner || '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  const ts = seg.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [];
  let out = '';
  for (let i = 0; i < ts.length; i++) {
    const m = ts[i].match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
    if (m) out += xlsxXmlDec(m[1]);
  }
  return out;
}
function xlsxSheetRows(xml, shared) {
  const rows = [];
  if (!xml) return rows;
  const rowRe = /<row\b[^>]*\/>|<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm, seq = 0;
  while ((rm = rowRe.exec(String(xml)))) {
    const head = rm[0], body = rm[1] || '';
    const rn = (head.match(/<row\b[^>]*\br="(\d+)"/) || [])[1];
    let at = rn ? (+rn - 1) : seq;
    if (!(at >= 0)) at = seq;
    const cells = {};
    let ci = 0;
    const cellRe = /<c\b[^>]*\/>|<c\b[^>]*>([\s\S]*?)<\/c>/g;
    let cm;
    while ((cm = cellRe.exec(body))) {
      const whole = cm[0], attrs = (whole.match(/^<c\b([^>]*?)\/?>/) || [])[1] || '', inner = cm[1] || '';
      const refm = attrs.match(/\br="([A-Za-z]+)\d+/), tm = attrs.match(/\bt="([^"]+)"/);
      const t = tm ? tm[1] : '';
      let val = '';
      const fm = inner.match(/<f\b[^>]*>([\s\S]*?)<\/f>/);
      const vraw = (inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/) || [])[1] || '';
      if (t === 'inlineStr') {
        val = xlsxInlineText(inner);
      } else if (fm && !xlsxHasSheetRef(fm[1])) {
        val = '=' + xlsxXmlDec(fm[1]);
      } else if (t === 's') {
        const ix = +vraw;
        val = shared[ix] != null ? shared[ix] : '';
      } else if (t === 'b') val = vraw === '1' ? 'TRUE' : 'FALSE';
      else val = xlsxXmlDec(vraw);
      const col = refm ? xlsxColIndex(refm[1]) : ci;
      if (col >= 0) cells[col] = val;
      ci++;
    }
    let max = 0;
    Object.keys(cells).forEach(function (k) { const n = +k + 1; if (n > max) max = n; });
    const arr = [];
    for (let x = 0; x < max; x++) arr.push(cells[x] != null ? cells[x] : '');
    while (rows.length < at) rows.push([]);
    rows[at] = arr;
    seq = at + 1;
  }
  return rows;
}
function xlsxSheetList(files) {
  const wb = files['xl/workbook.xml'] || '';
  if (!wb) return [];
  const relMap = {}, rels = files['xl/_rels/workbook.xml.rels'] || '';
  const relRe = /<Relationship\b[^>]*\/>/g;
  let m;
  while ((m = relRe.exec(String(rels)))) {
    const attr = m[0];
    if (!/Type="[^"]*worksheet"/.test(attr)) continue;
    const id = (attr.match(/\bId="([^"]*)"/) || [])[1];
    const tg = (attr.match(/\bTarget="([^"]*)"/) || [])[1];
    if (id && tg) relMap[id] = xlsxNormPath(tg);
  }
  const out = [], sheetRe = /<sheet\b[^>]*\/>/g;
  while ((m = sheetRe.exec(String(wb)))) {
    const attr = m[0];
    const nm = xlsxXmlDec((attr.match(/\bname="([^"]*)"/) || [])[1] || '');
    const rid = (attr.match(/\br:id="([^"]*)"/) || [])[1];
    const path = rid ? relMap[rid] : null;
    if (path && files[path] !== undefined) out.push({ name: nm, path: path });
  }
  return out;
}
function xlsxFallbackSheets(files) {
  const keys = Object.keys(files).filter(function (k) { return /^xl\/worksheets\/[^/]*\.xml$/.test(k); });
  keys.sort(function (a, b) {
    const na = parseInt((a.match(/(\d+)\.xml$/) || [])[1] || '0', 10);
    const nb = parseInt((b.match(/(\d+)\.xml$/) || [])[1] || '0', 10);
    return na - nb;
  });
  return keys.map(function (k, i) { return { name: 'Sheet' + (i + 1), path: k }; });
}
function xlsxKeepEntry(name) {
  return name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' ||
    name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]*\.xml$/.test(name);
}
async function xlsxReadWorkbook(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('当前环境不支持直接打开 .xlsx（缺少解压能力），请另存为 CSV 后再试');
  }
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > XLSX_MAX_BUFFER_BYTES) {
    throw new Error('.xlsx 文件超过 ' + (XLSX_MAX_BUFFER_BYTES / 1048576).toFixed(0) + ' MiB 安全上限，请改用支持大文件的打开方式或拆分为 CSV');
  }
  const files = await xlsxUnzip(b, xlsxKeepEntry);
  const shared = xlsxShared(files['xl/sharedStrings.xml']);
  let list = xlsxSheetList(files);
  const named = list.length > 0;
  if (!named) list = xlsxFallbackSheets(files);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const rows = xlsxSheetRows(files[list[i].path], shared);
    out.push({ name: list[i].name || ('Sheet' + (i + 1)), rows: rows, named: named });
  }
  return out;
}

/* W5：打开 .json 主流程——支持两种形状：
   ① 应用快照格式 { sheets: [{ name, cells: { "r_c": {v,f,s,cmt,err,link} } }] }
   ② 纯二维数组 [[..],[..]]（每格一个值，字符串/数字皆可）
   说明：本函数在 file-io.js（早加载、无 boot），UI 覆盖层 impShow/impDone/impHide
   由 bootstrap.js 提供——调用时（点击打开）早已加载完毕。 */
function importJsonFile(file) {
  if (typeof impBusy !== 'undefined' && impBusy) { toast('正在导入，请稍候'); return; }
  if (typeof impBusy !== 'undefined') impBusy = true;
  const show = function (name) { return (typeof impShow === 'function') ? impShow(name) : null; };
  const done = function (ov, msg) {
    if (typeof impBusy !== 'undefined') impBusy = false;
    if (typeof impDone === 'function' && ov) impDone(ov, msg); else toast(msg);
  };
  const ov = show(file.name);
  const reader = new FileReader();
  reader.onerror = function () { done(ov, '读取文件失败'); };
  reader.onload = function () {
    let data;
    try { data = JSON.parse(String(reader.result)); }
    catch (e) { done(ov, 'JSON 解析失败：' + e.message); return; }
    if (Array.isArray(data)) {
      /* ② 二维数组 */
      pushUndo();
      sheets = [mkSheet('Sheet1')]; curSheet = 0;
      const s = CS();
      for (let r = 0; r < data.length && r < MAXR; r++) {
        const row = data[r] || [];
        for (let c = 0; c < row.length && c < MAXC; c++) {
          const v = row[c];
          if (v === null || v === undefined || v === '') continue;
          const o = ensureCell(r, c);
          o.v = typeof v === 'object' ? JSON.stringify(v) : String(v);
        }
      }
      layout(); renderSheetTabs(); renderGrid();
      done(ov, '已导入 ' + data.length + ' 行 JSON 数组');
      toast('已打开 JSON 文件（' + data.length + ' 行）');
      return;
    }
    if (!data || !Array.isArray(data.sheets)) { done(ov, 'JSON 形状不认识：需要 {sheets:[...]} 或二维数组'); return; }
    /* ① 应用快照格式 */
    pushUndo();
    sheets = []; curSheet = 0;
    for (let i = 0; i < data.sheets.length && i < 32; i++) {
      const src = data.sheets[i] || {};
      const s = mkSheet(src.name || ('Sheet' + (i + 1)));
      sheets.push(s);
      curSheet = i;
      const cells = src.cells || src.rows || {};
      for (const key in cells) {
        if (!Object.prototype.hasOwnProperty.call(cells, key)) continue;
        const parts = String(key).split('_');
        const r = parseInt(parts[0], 10), c = parseInt(parts[1], 10);
        if (!(r >= 0 && r < MAXR && c >= 0 && c < MAXC)) continue;
        const o = ensureCell(r, c);
        const cell = cells[key] || {};
        o.v = cell.v !== undefined ? String(cell.v) : '';
        o.f = cell.f || '';
        o.cmt = cell.cmt || '';
        o.err = cell.err || null;
        o.link = cell.link || '';
        if (cell.s) o.s = (typeof cell.s === 'string') ? cell.s : JSON.stringify(cell.s);
      }
      if (i === 0) curSheet = 0;
    }
    if (!sheets.length) { done(ov, 'JSON 里没有工作表'); return; }
    layout(); renderSheetTabs(); renderGrid();
    done(ov, '已导入 ' + sheets.length + ' 张工作表');
    toast('已打开 JSON 文件（' + sheets.length + ' 张工作表）');
  };
  reader.readAsText(file);
}
