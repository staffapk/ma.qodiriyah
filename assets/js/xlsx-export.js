(() => {
  'use strict';

  // Pure offline OOXML (.xlsx) generator using PKZIP (Store / method 0).
  // No external CDN dependencies; works offline in Staff Pendidik PWA.

  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(str) {
    return new TextEncoder().encode(String(str));
  }

  function dosDateTime(date) {
    const d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date();
    const year = Math.max(1980, Math.min(2107, d.getFullYear()));
    const dosTime =
      ((d.getHours() & 0x1f) << 11) |
      ((d.getMinutes() & 0x3f) << 5) |
      (Math.floor(d.getSeconds() / 2) & 0x1f);
    const dosDate =
      (((year - 1980) & 0x7f) << 9) |
      (((d.getMonth() + 1) & 0x0f) << 5) |
      (d.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  function makeZipBytes(entries) {
    const { dosTime, dosDate } = dosDateTime(new Date());
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encodeUtf8(entry.name);
      const dataBytes = entry.data instanceof Uint8Array ? entry.data : encodeUtf8(entry.data);
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true); // signature
      lv.setUint16(4, 20, true); // version needed
      lv.setUint16(6, 0x0800, true); // UTF-8 flag
      lv.setUint16(8, 0, true); // compression: store
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, dataBytes);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true); // signature
      cv.setUint16(4, 20, true); // version made by
      cv.setUint16(6, 20, true); // version needed
      cv.setUint16(8, 0x0800, true); // UTF-8 flag
      cv.setUint16(10, 0, true); // compression: store
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + size;
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const part of centralParts) centralSize += part.length;

    const endRecord = new Uint8Array(22);
    const ev = new DataView(endRecord.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, centralOffset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + endRecord.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const part of localParts) {
      out.set(part, pos);
      pos += part.length;
    }
    for (const part of centralParts) {
      out.set(part, pos);
      pos += part.length;
    }
    out.set(endRecord, pos);
    return out;
  }

  function stripInvalidXmlChars(str) {
    // Strip XML 1.0 illegal control characters (keep tab \x09, LF \x0A, CR \x0D)
    return String(str).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  }

  function xmlEsc(str) {
    return stripInvalidXmlChars(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function sanitizeFormulaText(raw) {
    const s = stripInvalidXmlChars(raw ?? '');
    if (!s) return '';
    // Keep harmless single dash placeholder "-" untouched
    if (s.trim() === '-') return s;
    // Neutralize formula-injection triggers when copied/opened in spreadsheets
    if (/^[=+@\t\r]/.test(s) || /^-(?![\s]*$|\d+(?:[.,]\d+)?$)/.test(s)) {
      return `'${s}`;
    }
    return s;
  }

  function sanitizeSheetName(name, usedSet) {
    let base = stripInvalidXmlChars(name || 'Sheet')
      .replace(/[\[\]*?/\\:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!base) base = 'Sheet';
    base = base.slice(0, 31).trim() || 'Sheet';

    if (!usedSet) return base;
    let candidate = base;
    let counter = 2;
    while (usedSet.has(candidate.toLowerCase())) {
      const suffix = ` (${counter})`;
      candidate = `${base.slice(0, 31 - suffix.length).trim()}${suffix}`;
      counter++;
    }
    usedSet.add(candidate.toLowerCase());
    return candidate;
  }

  function sanitizeFileName(name) {
    const cleaned = stripInvalidXmlChars(name || 'ekspor-penilaian')
      .replace(/\.xlsx$/i, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
      .replace(/\s+/g, '_')
      .replace(/-+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 120);
    return `${cleaned || 'ekspor-penilaian'}.xlsx`;
  }

  function colLetters(colIdxZero) {
    let n = colIdxZero + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function buildStylesXml() {
    // Style indices (cellXfs):
    // 0: body text left
    // 1: header bold white on navy (#0F2342)
    // 2: body centered
    // 3: body integer (numFmtId=1)
    // 4: body decimal (numFmtId=2)
    // 5: body wrapped text left
    // 6: zebra text left
    // 7: zebra centered
    // 8: zebra integer
    // 9: zebra decimal
    // 10: zebra wrapped text left
    // 11: body bold text left (info labels)
    // 12: kop title bold 13pt centered, no border
    // 13: kop subtitle bold 11pt centered, no border
    // 14: kop meta bold 10pt left, no border
    // 15: KKM row bold centered on soft sky fill (#E0F2FE)
    // 16: highlight yellow centered
    // 17: highlight yellow bold integer
    // 18: highlight yellow bold decimal
    // 19: highlight yellow left wrapped (Catatan Wali Kelas)
    // 20: rotated vertical header (90 deg) bold white on navy (#0F2342)
    // 21: summary slate bold integer (#E2E8F0)
    // 22: summary slate decimal (#E2E8F0)
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="5">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F2342"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FF0F2342"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F2342"/><name val="Calibri"/></font>
  </fonts>
  <fills count="7">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F2342"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF9C3"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF0F2342"/></left>
      <right style="thin"><color rgb="FF0F2342"/></right>
      <top style="thin"><color rgb="FF0F2342"/></top>
      <bottom style="medium"><color rgb="FF0F2342"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF334155"/></left>
      <right style="thin"><color rgb="FF334155"/></right>
      <top style="thin"><color rgb="FF334155"/></top>
      <bottom style="thin"><color rgb="FF334155"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="23">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="1" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="1" fontId="2" fillId="4" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="1" fontId="2" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="2" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="bottom" wrapText="1" textRotation="90"/></xf>
    <xf numFmtId="1" fontId="2" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="2" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
  }

  function cellXml(ref, rawVal, styleIdx) {
    if (rawVal === null || rawVal === undefined) {
      return `<c r="${ref}" s="${styleIdx}"/>`;
    }
    if (typeof rawVal === 'object' && !Array.isArray(rawVal) && ('v' in rawVal)) {
      const sIdx = typeof rawVal.s === 'number' ? rawVal.s : styleIdx;
      const val = rawVal.v;
      if (val === null || val === undefined || val === '') {
        return `<c r="${ref}" s="${sIdx}"/>`;
      }
      if (rawVal.t === 'n' && typeof val === 'number' && Number.isFinite(val)) {
        return `<c r="${ref}" s="${sIdx}"><v>${val}</v></c>`;
      }
      const txt = sanitizeFormulaText(val);
      return `<c r="${ref}" t="inlineStr" s="${sIdx}"><is><t xml:space="preserve">${xmlEsc(txt)}</t></is></c>`;
    }
    if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      return `<c r="${ref}" s="${styleIdx}"><v>${rawVal}</v></c>`;
    }
    if (typeof rawVal === 'boolean') {
      const txt = rawVal ? 'Ya' : 'Tidak';
      return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${xmlEsc(txt)}</t></is></c>`;
    }
    const txt = sanitizeFormulaText(rawVal);
    if (!txt) return `<c r="${ref}" s="${styleIdx}"/>`;
    return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${xmlEsc(txt)}</t></is></c>`;
  }

  function buildWorksheetXml(sheet) {
    const topRows = Array.isArray(sheet.topRows) ? sheet.topRows : [];
    const headers = Array.isArray(sheet.headers) ? sheet.headers : [];
    const subHeaderRows = Array.isArray(sheet.subHeaderRows) ? sheet.subHeaderRows : [];
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const merges = Array.isArray(sheet.merges) ? sheet.merges : [];
    const headerStyles = Array.isArray(sheet.headerStyles) ? sheet.headerStyles : [];

    const colCount = Math.max(
      headers.length,
      topRows.reduce((max, r) => Math.max(max, r && Array.isArray(r.values) ? r.values.length : 0), 0),
      subHeaderRows.reduce((max, r) => Math.max(max, r && Array.isArray(r.values) ? r.values.length : 0), 0),
      rows.reduce((max, r) => Math.max(max, Array.isArray(r) ? r.length : 0), 0),
      1
    );
    const headerRowNum = topRows.length + 1;
    const totalRows = topRows.length + (headers.length ? 1 : 0) + subHeaderRows.length + rows.length;
    const lastCol = colLetters(colCount - 1);
    const dimensionRef = `A1:${lastCol}${Math.max(totalRows, 1)}`;

    const widths = Array.isArray(sheet.widths) ? sheet.widths : [];
    const aligns = Array.isArray(sheet.alignments) ? sheet.alignments : [];
    const wraps = Array.isArray(sheet.wraps) ? sheet.wraps : [];
    const numFmts = Array.isArray(sheet.numberFormats) ? sheet.numberFormats : [];
    const zebra = sheet.zebra !== false;
    const freezeRow = typeof sheet.freezeRow === 'number' && sheet.freezeRow > 0
      ? Math.floor(sheet.freezeRow)
      : (headers.length > 0 && sheet.freezeHeader !== false ? headerRowNum : 0);
    const autoFilter = headers.length > 0 && rows.length > 0 && sheet.autoFilter !== false && subHeaderRows.length === 0;
    const isLandscape = sheet.orientation === 'landscape';
    const fitToWidth = typeof sheet.fitToWidth === 'number' ? sheet.fitToWidth : (isLandscape ? 1 : 0);

    const colsXml = [];
    for (let c = 0; c < colCount; c++) {
      let w = widths[c];
      if (!w) {
        let maxLen = headers[c] ? String(headers[c]).length : 8;
        const limit = Math.min(rows.length, 60);
        for (let r = 0; r < limit; r++) {
          const cell = rows[r] && rows[r][c];
          const val = cell && typeof cell === 'object' && 'v' in cell ? cell.v : cell;
          if (val !== null && val !== undefined) {
            const len = String(val).length;
            if (len > maxLen) maxLen = len;
          }
        }
        w = Math.min(Math.max(maxLen + 3, 8), 46);
      }
      colsXml.push(`<col min="${c + 1}" max="${c + 1}" width="${Number(w).toFixed(1)}" customWidth="1"/>`);
    }

    const sheetRowsXml = [];
    let rowNum = 1;

    const pushCustomRow = (rowObj, fallbackStyle) => {
      const vals = Array.isArray(rowObj && rowObj.values) ? rowObj.values : [];
      const rowStyle = typeof (rowObj && rowObj.style) === 'number' ? rowObj.style : fallbackStyle;
      const htAttr = rowObj && typeof rowObj.height === 'number' ? ` ht="${rowObj.height}" customHeight="1"` : '';
      const cells = [];
      for (let c = 0; c < colCount; c++) {
        cells.push(cellXml(`${colLetters(c)}${rowNum}`, c < vals.length ? vals[c] : null, rowStyle));
      }
      sheetRowsXml.push(`<row r="${rowNum}"${htAttr}>${cells.join('')}</row>`);
      rowNum++;
    };

    for (const tr of topRows) pushCustomRow(tr, 0);

    if (headers.length) {
      const ht = typeof sheet.headerHeight === 'number' ? sheet.headerHeight : 26;
      const cells = [];
      for (let c = 0; c < colCount; c++) {
        const hs = typeof headerStyles[c] === 'number' ? headerStyles[c] : 1;
        cells.push(cellXml(`${colLetters(c)}${rowNum}`, c < headers.length ? String(headers[c] ?? '') : '', hs));
      }
      sheetRowsXml.push(`<row r="${rowNum}" ht="${ht}" customHeight="1">${cells.join('')}</row>`);
      rowNum++;
    }

    for (const sr of subHeaderRows) pushCustomRow(sr, 15);

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = Array.isArray(rows[rIdx]) ? rows[rIdx] : [];
      const isZebra = zebra && (rIdx % 2 === 1);
      const cells = [];
      let needsTall = false;

      for (let c = 0; c < colCount; c++) {
        const raw = row[c];
        const unwrapped = raw && typeof raw === 'object' && 'v' in raw ? raw.v : raw;
        const isNum =
          (typeof raw === 'number' && Number.isFinite(raw)) ||
          (raw && typeof raw === 'object' && raw.t === 'n' && typeof raw.v === 'number' && Number.isFinite(raw.v));

        let sIdx = isZebra ? 6 : 0;
        if (wraps[c]) {
          sIdx = isZebra ? 10 : 5;
          if (unwrapped && String(unwrapped).length > 55) needsTall = true;
        } else if (isNum && numFmts[c] === 'dec') {
          sIdx = isZebra ? 9 : 4;
        } else if (isNum && numFmts[c] === 'int') {
          sIdx = isZebra ? 8 : 3;
        } else if (aligns[c] === 'center') {
          sIdx = isZebra ? 7 : 2;
        }

        cells.push(cellXml(`${colLetters(c)}${rowNum}`, raw, sIdx));
      }

      const htAttr = needsTall ? '' : ' ht="20" customHeight="1"';
      sheetRowsXml.push(`<row r="${rowNum}"${htAttr}>${cells.join('')}</row>`);
      rowNum++;
    }

    const sheetPrXml = fitToWidth > 0 ? `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` : '';

    const sheetViewsXml = freezeRow > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

    const filterXml = autoFilter ? `<autoFilter ref="A${headerRowNum}:${lastCol}${totalRows}"/>` : '';

    const mergeRefs = merges
      .map((m) => {
        if (typeof m === 'string') return m;
        if (m && typeof m.r1 === 'number' && typeof m.c1 === 'number' && typeof m.r2 === 'number' && typeof m.c2 === 'number') {
          return `${colLetters(m.c1)}${m.r1 + 1}:${colLetters(m.c2)}${m.r2 + 1}`;
        }
        return '';
      })
      .filter(Boolean);
    const mergeXml = mergeRefs.length
      ? `<mergeCells count="${mergeRefs.length}">${mergeRefs.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
      : '';

    const pageSetupXml = isLandscape || fitToWidth > 0
      ? `<pageSetup paperSize="9" orientation="${isLandscape ? 'landscape' : 'portrait'}"${fitToWidth > 0 ? ` fitToWidth="${fitToWidth}" fitToHeight="0"` : ''}/>`
      : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${sheetPrXml}
  <dimension ref="${dimensionRef}"/>
  ${sheetViewsXml}
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml.join('')}</cols>
  <sheetData>${sheetRowsXml.join('')}</sheetData>
  ${filterXml}
  ${mergeXml}
  <pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>
  ${pageSetupXml}
</worksheet>`;
  }

  function buildXlsxBytes(sheetsInput) {
    const sheets = (Array.isArray(sheetsInput) ? sheetsInput : []).filter(Boolean);
    if (!sheets.length) {
      throw new Error('Tidak ada sheet untuk diekspor.');
    }

    const usedNames = new Set();
    const normalizedSheets = sheets.map((s) => ({
      ...s,
      safeName: sanitizeSheetName(s.name, usedNames)
    }));

    const contentTypesOverrides = normalizedSheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('');

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentTypesOverrides}
</Types>`;

    const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const wbSheetsXml = normalizedSheets
      .map(
        (s, i) =>
          `<sheet name="${xmlEsc(s.safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('');

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${wbSheetsXml}</sheets>
</workbook>`;

    const wbRelsSheets = normalizedSheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('');
    const stylesRelId = normalizedSheets.length + 1;

    const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRelsSheets}
  <Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const entries = [
      { name: '[Content_Types].xml', data: contentTypesXml },
      { name: '_rels/.rels', data: rootRelsXml },
      { name: 'xl/workbook.xml', data: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
      { name: 'xl/styles.xml', data: buildStylesXml() }
    ];

    normalizedSheets.forEach((s, i) => {
      entries.push({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        data: buildWorksheetXml(s)
      });
    });

    return makeZipBytes(entries);
  }

  function buildXlsxBlob(sheetsInput) {
    const bytes = buildXlsxBytes(sheetsInput);
    return new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function downloadXlsx(filename, sheetsInput) {
    const safeName = sanitizeFileName(filename);
    const blob = buildXlsxBlob(sheetsInput);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { filename: safeName, bytes: blob.size };
  }

  window.SP_XLSX = {
    buildXlsxBytes,
    buildXlsxBlob,
    downloadXlsx,
    sanitizeSheetName,
    sanitizeFileName,
    sanitizeFormulaText
  };
})();
