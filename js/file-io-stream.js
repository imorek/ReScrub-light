/* ===========================================================================
 * file-io-stream.js —— S4.5.2 xlsx 流式导入
 * ---------------------------------------------------------------------------
 * file-io.js 的 xlsxReadWorkbook 需要先把整个文件读进 ArrayBuffer、再把每张
 * 工作表解析成完整 rows 数组；几十 MB 的表会让两条路径同时放大内存。这里改为：
 *   · 只读 ZIP 中央目录定位条目（不解压）；
 *   · 工作表条目按 256 KiB 分段读入，边读边送进 DecompressionStream；
 *   · 文本块增量喂给行扫描器，只缓冲半行，完整行立即交回；
 *   · 调用方按批写入 SheetStore，从而不必在 JS 堆里保留整表。
 * 依赖 file-io.js（共享常量与 XML 取值口径）。不依赖 DOM。
 * ========================================================================== */
'use strict';

const XLSX_STREAM_CHUNK = 256 * 1024;      /* 单次从 Blob 读入的压缩字节数 */
const XLSX_MAX_CD_BYTES = 8 * 1024 * 1024; /* 中央目录区间上限 */
const XLSX_MAX_ROW_BUF = 64 * 1024 * 1024; /* 行扫描缓冲上限：异常文件不会无限堆积 */
const XLSX_MAX_ELEM_BYTES = 16 * 1024 * 1024; /* 单个 <row> 上限：畸形膨胀行不会吃掉整份预算 */

function xlsxSourceSize(source) {
  if (source instanceof Uint8Array) return source.length;
  if (source && typeof source.size === 'number') return source.size;
  throw new Error('xlsx 数据源缺少大小信息');
}
async function xlsxSlice(source, start, end) {
  if (source instanceof Uint8Array) return source.subarray(start, end);
  if (source && typeof source.slice === 'function') {
    const part = source.slice(start, end);
    if (part && typeof part.arrayBuffer === 'function') return new Uint8Array(await part.arrayBuffer());
  }
  throw new Error('xlsx 数据源不支持分段读取');
}

/* 只解析 ZIP 中央目录：不解压任何条目内容。 */
async function xlsxIndexEntries(source) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('当前环境不支持直接打开 .xlsx（缺少解压能力），请另存为 CSV 后再试');
  }
  const size = xlsxSourceSize(source);
  if (size < 22) throw new Error('不是有效的 .xlsx 文件（ZIP 过短）');
  if (size > XLSX_MAX_FILE_BYTES) {
    throw new Error('.xlsx 文件超过 ' + (XLSX_MAX_FILE_BYTES / 1048576).toFixed(0) + ' MiB 安全上限，请拆分或改用 CSV');
  }
  const tailStart = Math.max(0, size - 66022);
  const tail = await xlsxSlice(source, tailStart, size);
  const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (dv.getUint8(i) === 0x50 && dv.getUint8(i + 1) === 0x4b &&
      dv.getUint8(i + 2) === 0x05 && dv.getUint8(i + 3) === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 .xlsx 文件（未找到 ZIP 目录）');
  const count = dv.getUint16(eocd + 10, true), cdOffset = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('暂不支持 ZIP64，请另存为普通 .xlsx');
  if (count > XLSX_MAX_ENTRIES) throw new Error('.xlsx 条目数超过安全上限');
  const eocdAt = tailStart + eocd;
  if (cdOffset > eocdAt || eocdAt - cdOffset > XLSX_MAX_CD_BYTES) throw new Error('ZIP 中央目录越界');
  const cd = await xlsxSlice(source, cdOffset, eocdAt);
  const cdv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const byPath = Object.create(null);
  let totalRaw = 0, p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cdv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const method = cdv.getUint16(p + 10, true);
    const compSize = cdv.getUint32(p + 20, true), rawSize = cdv.getUint32(p + 24, true);
    const nameLen = cdv.getUint16(p + 28, true), extraLen = cdv.getUint16(p + 30, true), cmtLen = cdv.getUint16(p + 32, true);
    const loOff = cdv.getUint32(p + 42, true);
    if (loOff === 0xffffffff) throw new Error('暂不支持 ZIP64，请另存为普通 .xlsx');
    if (nameLen > 4096 || loOff + 30 > size) throw new Error('ZIP 条目目录越界');
    const name = xlsxUtf8(cd, p + 46, nameLen);
    p += 46 + nameLen + extraLen + cmtLen;
    if (byPath[name] !== undefined) continue;                 /* 重名取首条，不重复累计上限 */
    if (rawSize > XLSX_MAX_ENTRY_BYTES) throw new Error(name + ' 解压后超过安全上限');
    totalRaw += rawSize;
    if (totalRaw > XLSX_STREAM_TOTAL_BYTES) throw new Error('.xlsx 解压总量超过安全上限');
    byPath[name] = { name: name, method: method, compSize: compSize, rawSize: rawSize, loOff: loOff };
  }
  return { size: size, byPath: byPath, totalRaw: totalRaw };
}

/* 读条目的局部头并算出数据起点；局部头与目录不一致时拒绝，避免按坏偏移读数据。 */
async function xlsxEntryStart(source, index, entry) {
  const size = index.size;
  if (entry._start != null) return entry._start;
  const head = await xlsxSlice(source, entry.loOff, entry.loOff + 30);
  if (head.length < 30) throw new Error('ZIP 局部头不完整');
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (hv.getUint32(0, true) !== 0x04034b50) throw new Error('ZIP 局部头签名无效');
  const lnLen = hv.getUint16(26, true), leLen = hv.getUint16(28, true);
  const start = entry.loOff + 30 + lnLen + leLen;
  if (start > size || entry.compSize > size - start) throw new Error('ZIP 条目数据越界');
  entry._start = start;
  return start;
}
/* 整读小条目：workbook.xml / rels / sharedStrings.xml。 */
async function xlsxReadEntry(index, source, name) {
  const entry = index.byPath[name];
  if (!entry) return '';
  if (entry.method !== 0 && entry.method !== 8) throw new Error('暂不支持此 ZIP 压缩方式：' + entry.method);
  if (entry.rawSize > XLSX_MAX_BUFFER_ENTRY) throw new Error(name + ' 整读后超过安全上限');
  const start = await xlsxEntryStart(source, index, entry);
  if (entry.method === 0) {
    return xlsxUtf8(await xlsxSlice(source, start, start + entry.compSize), 0, -1);
  }
  const raw = await xlsxSlice(source, start, start + entry.compSize);
  const decoded = await xlsxInflateRaw(raw, entry.rawSize);
  if (decoded.length !== entry.rawSize) throw new Error('ZIP 条目实际大小与目录不一致');
  return xlsxUtf8(decoded, 0, -1);
}

/* 分段解压条目：onText 每收到一个文本块调用一次，回调不得持有整个条目。 */
async function xlsxPumpEntry(source, index, name, onText, opts) {
  const entry = index.byPath[name];
  if (!entry) throw new Error('找不到 ZIP 条目：' + name);
  const start = await xlsxEntryStart(source, index, entry);
  const stop = opts && opts.shouldStop ? opts.shouldStop : function () { return false; };
  if (entry.method !== 0 && entry.method !== 8) throw new Error('暂不支持此 ZIP 压缩方式：' + entry.method);
  const decoder = makeTextDecoder('utf-8');
  async function emit(text) { if (text) await onText(text); }
  let got = 0;
  if (entry.method === 0) {
    for (let off = 0; off < entry.compSize; off += XLSX_STREAM_CHUNK) {
      if (stop()) return 'stop';
      const end = Math.min(off + XLSX_STREAM_CHUNK, entry.compSize);
      const bytes = await xlsxSlice(source, start + off, start + end);
      got += bytes.length;
      await emit(decoder.decode(bytes, { stream: true }));
    }
    await emit(decoder.decode());
    if (got !== entry.rawSize) throw new Error('ZIP 条目实际大小与目录不一致');
    return 'ok';
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter(), reader = ds.readable.getReader();
  let writeError = null;
  (async function pump() {
    try {
      for (let off = 0; off < entry.compSize; off += XLSX_STREAM_CHUNK) {
        const end = Math.min(off + XLSX_STREAM_CHUNK, entry.compSize);
        const bytes = await xlsxSlice(source, start + off, start + end);
        await writer.write(bytes);
      }
      await writer.close();
    } catch (e) {
      writeError = e;
      try { await writer.abort(e); } catch (ignore) {}
    }
  })();
  try {
    for (;;) {
      if (stop()) { try { await reader.cancel(); } catch (ignore) {} return 'stop'; }
      const r = await reader.read();
      if (r.done) break;
      if (r.value && r.value.length) {
        got += r.value.length;
        if (got > entry.rawSize) throw new Error('.xlsx 条目解压大小超过目录声明');
        await emit(decoder.decode(r.value, { stream: true }));
      }
    }
    await emit(decoder.decode());
  } finally {
    try { reader.releaseLock(); } catch (ignore) {}
  }
  if (writeError) throw writeError;
  if (got !== entry.rawSize) throw new Error('ZIP 条目实际大小与目录不一致');
  return 'ok';
}

/* 一条完整 <row> → { at, arr }；自闭合行返回空行（仍占其行号槽位），与 xlsxSheetRows 一致。 */
function xlsxParseRowXml(rowXml, shared) {
  const gt = rowXml.indexOf('>');
  if (gt < 0) return null;
  const head = rowXml.slice(0, gt + 1), body = rowXml.slice(gt + 1);
  const rn = (head.match(/<row\b[^>]*\br="(\d+)"/) || [])[1];
  if (rowXml.slice(-2) === '/>') return { at: rn ? (+rn - 1) : -1, arr: [] };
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
    if (t === 'inlineStr') val = xlsxInlineText(inner);
    else if (fm && !xlsxHasSheetRef(fm[1])) val = '=' + xlsxXmlDec(fm[1]);
    else if (t === 's') { const ix = +vraw; val = shared[ix] != null ? shared[ix] : ''; }
    else if (t === 'b') val = vraw === '1' ? 'TRUE' : 'FALSE';
    else val = xlsxXmlDec(vraw);
    const col = refm ? xlsxColIndex(refm[1]) : ci;
    if (col >= 0) cells[col] = val;
    ci++;
  }
  let max = 0;
  Object.keys(cells).forEach(function (k) { const n = +k + 1; if (n > max) max = n; });
  const arr = [];
  for (let x = 0; x < max; x++) arr.push(cells[x] != null ? cells[x] : '');
  return { at: rn ? (+rn - 1) : -1, arr: arr };
}

/* 增量行扫描：feed 只缓冲半行；rows() 取走已累积的行，交由调用方批量写入。
   行号语义与 xlsxSheetRows 对齐：按 <row r> 绝对定位、中间补空行、空行也占槽位、
   未交付区间内的行号倒退按「后写覆盖」（与整读一致），已交付后的倒退只能追加（不丢数据）。
   只把 `<row` 后紧跟 空白 / > / / 的当行元素——`<rowBreaks>` 等近亲标签必须跳过。 */
const XLSX_MAX_ROW_GAP = 5000000;      /* 行号跳跃上限：畸形 r 值不会撑出巨型稀疏数组 */
function xlsxRowSink(shared) {
  let buf = '', rows = [], base = 0, max = -1;   /* base = rows[0] 对应的绝对行号 */
  return {
    feed: function (text) {
      buf += text;
      if (buf.length > XLSX_MAX_ROW_BUF) throw new Error('.xlsx 工作表内容超过安全上限');
      let pos = 0;
      for (;;) {
        const start = buf.indexOf('<row', pos);
        if (start < 0) break;
        const tagChar = buf.charAt(start + 4);
        if (tagChar !== ' ' && tagChar !== '\t' && tagChar !== '\n' && tagChar !== '\r' &&
          tagChar !== '>' && tagChar !== '/') { pos = start + 4; continue; }
        const gt = buf.indexOf('>', start);
        if (gt < 0) break;
        const selfClose = buf.charAt(gt - 1) === '/';
        const close = selfClose ? -1 : buf.indexOf('</row>', gt);
        if (!selfClose && close < 0) break;
        const rowEnd = selfClose ? gt + 1 : close + 6;
        if (rowEnd - start > XLSX_MAX_ELEM_BYTES) throw new Error('.xlsx 单个 <row> 超过安全上限');
        const parsed = xlsxParseRowXml(buf.slice(start, rowEnd), shared);
        buf = buf.slice(rowEnd);
        pos = 0;
        if (!parsed) continue;
        let at = parsed.at >= 0 ? parsed.at : max + 1;
        if (at < base) at = base + rows.length;     /* 已交付序号被改写：追加，避免丢数据 */
        const rel = at - base;
        if (rel > XLSX_MAX_ROW_GAP) throw new Error('.xlsx 行号跳跃超过安全上限');
        while (rows.length < rel) rows.push(undefined);
        rows[rel] = parsed.arr;
        if (at > max) max = at;
      }
    },
    rows: function () {
      const out = [];
      for (let i = 0; i <= max - base; i++) out.push(rows[i] !== undefined ? rows[i] : []);
      base = max + 1; rows = []; max = -1;
      return out;
    },
    pending: function () { return Math.max(0, max - base + 1); }
  };
}

/* 顺序读取工作簿：小条目整读，工作表条目流式；handlers 可暂停、可取消。 */
async function xlsxReadSheets(source, handlers, opts) {
  opts = opts || {};
  const index = await xlsxIndexEntries(source);
  const files = {
    'xl/workbook.xml': await xlsxReadEntry(index, source, 'xl/workbook.xml'),
    'xl/_rels/workbook.xml.rels': await xlsxReadEntry(index, source, 'xl/_rels/workbook.xml.rels')
  };
  /* 让 files[path] 的存在性判断覆盖全部 ZIP 条目（工作表内容不在此读，只判存在）。 */
  Object.keys(index.byPath).forEach(function (k) { if (files[k] === undefined) files[k] = ''; });
  /* W17（审计项 #6）：共享串表分块流式解析（不再整读 sharedStrings.xml） */
  const shared = await xlsxSharedStream(source, index, 'xl/sharedStrings.xml');
  let list = xlsxSheetList(files);
  const named = list.length > 0;
  if (!named) {
    list = Object.keys(index.byPath).filter(function (k) { return /^xl\/worksheets\/[^/]*\.xml$/.test(k); })
      .sort(function (a, b) {
        const na = parseInt((a.match(/(\d+)\.xml$/) || [])[1] || '0', 10);
        const nb = parseInt((b.match(/(\d+)\.xml$/) || [])[1] || '0', 10);
        return na - nb;
      }).map(function (k, i) { return { name: 'Sheet' + (i + 1), path: k }; });
  }
  if (handlers.onSheets) await handlers.onSheets(list.map(function (s) { return s.name; }), { named: named, sheets: list.length });
  let total = { sheets: 0, rows: 0 };
  let sheetRows = 0;
  const batch = opts.batch || 500;
  for (let i = 0; i < list.length; i++) {
    if (opts.shouldStop && opts.shouldStop()) return { stopped: true, sheets: total.sheets, rows: total.rows };
    const item = list[i];
    sheetRows = 0;
    if (handlers.onSheetStart) await handlers.onSheetStart(item.name, i, named);
    const sink = xlsxRowSink(shared);
    async function flush() {
      if (!sink.pending()) return 0;
      const rows = sink.rows();
      await handlers.onRows(rows, i);
      total.rows += rows.length; sheetRows += rows.length;
      return rows.length;
    }
    const result = await xlsxPumpEntry(source, index, item.path, async function (text) {
      sink.feed(text);
      if (sink.pending() >= batch) await flush();
    }, opts);
    if (result === 'stop') return { stopped: true, sheets: total.sheets, rows: total.rows };
    await flush();
    total.sheets++;
    if (handlers.onSheetEnd) await handlers.onSheetEnd(item.name, i, sheetRows);
  }
  return { stopped: false, sheets: total.sheets, rows: total.rows };
}