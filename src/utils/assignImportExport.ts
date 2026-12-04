import { CalendarAssignScope, CalendarEvent, OperationalRoleId, RoleConfig } from '../types/outlet';
import { downloadXlsxWorkbook } from './exportXlsx';
import {
  AssignablePicOption,
  BUILT_IN_ROLE_IDS,
  CALENDAR_TIME_SLOTS,
  ROLE_LABELS,
  normalizePicName,
  todayIso,
} from './outletLogic';

export interface ParseAssignImportOptions {
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  allowedRoleIds?: OperationalRoleId[];
}

export interface ParsedAssignImportRow {
  rowNumber: number;
  date: string;
  startTime: string;
  assignScope: CalendarAssignScope;
  assignedDivision: OperationalRoleId | '';
  assignedPic: string;
  assignedPicUpper: string;
  assignedRole: OperationalRoleId;
  assignedEmail: string;
  assignedOutlet: string;
  title: string;
  notes: string;
}

export interface AssignImportParseResult {
  validRows: ParsedAssignImportRow[];
  errors: Array<{ rowNumber: number; message: string }>;
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB safety cap
const MAX_IMPORT_ROWS = 300;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i) - 64;
    if (code >= 1 && code <= 26) {
      idx = idx * 26 + code;
    }
  }
  return Math.max(0, idx - 1);
}

// Synchronous RFC-1951 raw DEFLATE decompressor — eliminates browser DecompressionStream backpressure deadlocks
const FIXED_LIT_LENGTHS = new Uint8Array(288);
for (let i = 0; i <= 143; i++) FIXED_LIT_LENGTHS[i] = 8;
for (let i = 144; i <= 255; i++) FIXED_LIT_LENGTHS[i] = 9;
for (let i = 256; i <= 279; i++) FIXED_LIT_LENGTHS[i] = 7;
for (let i = 280; i <= 287; i++) FIXED_LIT_LENGTHS[i] = 8;

const FIXED_DIST_LENGTHS = new Uint8Array(32);
FIXED_DIST_LENGTHS.fill(5);

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

interface HuffmanTable {
  counts: Int32Array;
  symbols: Int32Array;
}

function buildHuffmanTable(lengths: Uint8Array, numSymbols: number): HuffmanTable {
  const counts = new Int32Array(16);
  for (let i = 0; i < numSymbols; i++) {
    const len = lengths[i];
    if (len > 0 && len < 16) counts[len]++;
  }
  const offsets = new Int32Array(16);
  let total = 0;
  for (let len = 1; len < 16; len++) {
    offsets[len] = total;
    total += counts[len];
  }
  const symbols = new Int32Array(total);
  for (let i = 0; i < numSymbols; i++) {
    const len = lengths[i];
    if (len > 0 && len < 16) {
      symbols[offsets[len]++] = i;
    }
  }
  return { counts, symbols };
}

const FIXED_LIT_TABLE = buildHuffmanTable(FIXED_LIT_LENGTHS, 288);
const FIXED_DIST_TABLE = buildHuffmanTable(FIXED_DIST_LENGTHS, 32);

export function inflateRawBytesSync(compressed: Uint8Array): Uint8Array {
  let bitPos = 0;
  const maxBits = compressed.byteLength * 8;

  const readBits = (n: number): number => {
    let val = 0;
    for (let i = 0; i < n; i++) {
      if (bitPos >= maxBits) {
        throw new Error('Data kompresi XLSX terpotong atau rusak.');
      }
      const byteIdx = bitPos >>> 3;
      const bitIdx = bitPos & 7;
      val |= ((compressed[byteIdx] >>> bitIdx) & 1) << i;
      bitPos++;
    }
    return val;
  };

  const decodeSymbol = (table: HuffmanTable): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      if (bitPos >= maxBits) {
        throw new Error('Data simbol Huffman XLSX terpotong.');
      }
      code |= (compressed[bitPos >>> 3] >>> (bitPos & 7)) & 1;
      bitPos++;
      const count = table.counts[len];
      if (code - count < first) {
        return table.symbols[index + (code - first)];
      }
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('Kode kompresi XLSX tidak valid.');
  };

  let out = new Uint8Array(Math.max(4096, compressed.byteLength * 3));
  let outLen = 0;
  const MAX_DECOMPRESSED = 20 * 1024 * 1024;

  const ensureCapacity = (extra: number) => {
    if (outLen + extra > MAX_DECOMPRESSED) {
      throw new Error('Isi file XLSX terlalu besar untuk diproses.');
    }
    if (outLen + extra <= out.byteLength) return;
    let nextCap = out.byteLength;
    while (nextCap < outLen + extra) {
      nextCap = Math.min(MAX_DECOMPRESSED, nextCap * 2);
    }
    const next = new Uint8Array(nextCap);
    next.set(out.subarray(0, outLen));
    out = next;
  };

  let isFinal = 0;
  while (!isFinal) {
    isFinal = readBits(1);
    const blockType = readBits(2);

    if (blockType === 0) {
      // Uncompressed stored block: align to next byte boundary
      bitPos = (bitPos + 7) & ~7;
      const len = readBits(16);
      const nlen = readBits(16);
      if ((len ^ 0xffff) !== nlen) {
        throw new Error('Blok data XLSX tidak konsisten.');
      }
      const bytePos = bitPos >>> 3;
      if (bytePos + len > compressed.byteLength) {
        throw new Error('Blok data XLSX melebihi ukuran file.');
      }
      ensureCapacity(len);
      out.set(compressed.subarray(bytePos, bytePos + len), outLen);
      outLen += len;
      bitPos = (bytePos + len) * 8;
    } else if (blockType === 1 || blockType === 2) {
      let litTable = FIXED_LIT_TABLE;
      let distTable = FIXED_DIST_TABLE;

      if (blockType === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const codeLengths = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) {
          codeLengths[CODE_LENGTH_ORDER[i]] = readBits(3);
        }
        const codeTable = buildHuffmanTable(codeLengths, 19);
        const allLengths = new Uint8Array(hlit + hdist);
        let idx = 0;
        while (idx < hlit + hdist) {
          const sym = decodeSymbol(codeTable);
          if (sym < 16) {
            allLengths[idx++] = sym;
          } else if (sym === 16) {
            const prev = idx > 0 ? allLengths[idx - 1] : 0;
            const repeat = readBits(2) + 3;
            for (let r = 0; r < repeat && idx < allLengths.length; r++) {
              allLengths[idx++] = prev;
            }
          } else if (sym === 17) {
            const repeat = readBits(3) + 3;
            for (let r = 0; r < repeat && idx < allLengths.length; r++) {
              allLengths[idx++] = 0;
            }
          } else if (sym === 18) {
            const repeat = readBits(7) + 11;
            for (let r = 0; r < repeat && idx < allLengths.length; r++) {
              allLengths[idx++] = 0;
            }
          }
        }
        litTable = buildHuffmanTable(allLengths.subarray(0, hlit), hlit);
        distTable = buildHuffmanTable(allLengths.subarray(hlit, hlit + hdist), hdist);
      }

      while (true) {
        const sym = decodeSymbol(litTable);
        if (sym === 256) break;
        if (sym < 256) {
          ensureCapacity(1);
          out[outLen++] = sym;
        } else {
          const lenIdx = sym - 257;
          if (lenIdx < 0 || lenIdx >= LENGTH_BASE.length) {
            throw new Error('Kode panjang DEFLATE tidak valid.');
          }
          const copyLen = LENGTH_BASE[lenIdx] + (LENGTH_EXTRA[lenIdx] > 0 ? readBits(LENGTH_EXTRA[lenIdx]) : 0);
          const distSym = decodeSymbol(distTable);
          if (distSym < 0 || distSym >= DIST_BASE.length) {
            throw new Error('Kode jarak DEFLATE tidak valid.');
          }
          const copyDist = DIST_BASE[distSym] + (DIST_EXTRA[distSym] > 0 ? readBits(DIST_EXTRA[distSym]) : 0);
          if (copyDist > outLen) {
            throw new Error('Referensi jarak DEFLATE keluar batas.');
          }
          ensureCapacity(copyLen);
          for (let i = 0; i < copyLen; i++) {
            out[outLen] = out[outLen - copyDist];
            outLen++;
          }
        }
      }
    } else {
      throw new Error('Tipe blok kompresi XLSX tidak dikenal.');
    }
  }

  return out.subarray(0, outLen);
}

function extractZipEntriesSync(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, Uint8Array>();

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the tail
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('File XLSX tidak valid (struktur ZIP tidak ditemukan).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let i = 0; i < totalEntries && cdOffset + 46 <= bytes.byteLength; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const fileNameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const rawName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + fileNameLen));
    const normalizedName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    cdOffset += 46 + fileNameLen + extraLen + commentLen;

    // Only decompress XML files needed for spreadsheet parsing (sharedStrings + worksheets)
    const lowerName = normalizedName.toLowerCase();
    if (
      lowerName !== 'xl/sharedstrings.xml' &&
      !lowerName.startsWith('xl/worksheets/')
    ) {
      continue;
    }

    if (localHeaderOffset + 30 > bytes.byteLength) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) continue;

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    if (method === 0) {
      entries.set(lowerName, rawSlice);
    } else if (method === 8) {
      entries.set(lowerName, inflateRawBytesSync(rawSlice));
    }
  }

  return entries;
}

function parseSharedStringsXml(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const tParts: string[] = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      tParts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(tParts.join(''));
  }
  return strings;
}

function parseWorksheetRowsXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;

  // Match both paired <c ...>...</c> and self-closing <c .../> cells
  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowContent = rowMatch[1];
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let fallbackCol = 0;

    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const attrs = cellMatch[1] || '';
      const inner = cellMatch[2] || '';
      const refMatch = /\br="([A-Za-z]+)[0-9]+"/.exec(attrs);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1].toUpperCase()) : fallbackCol;
      fallbackCol = colIdx + 1;

      if (!inner) continue;

      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : '';

      let value: string;
      if (cellType === 'inlineStr') {
        const tParts: string[] = [];
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(inner)) !== null) {
          tParts.push(decodeXmlEntities(tMatch[1]));
        }
        value = tParts.join('');
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = parseInt(rawV, 10);
          value = Number.isInteger(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length
            ? sharedStrings[sIdx]
            : '';
        } else if (cellType === 'b') {
          value = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = rawV;
        }
      }

      while (cells.length < colIdx) {
        cells.push('');
      }
      cells[colIdx] = value;
    }

    if (cells.some((c) => c.trim().length > 0)) {
      rows.push(cells);
      if (rows.length >= MAX_IMPORT_ROWS + 5) break;
    }
  }

  return rows;
}

export async function parseXlsxRows(buffer: ArrayBuffer | Uint8Array): Promise<string[][]> {
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Ukuran file maksimal 5 MB.');
  }
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const entries = extractZipEntriesSync(bytes);
  const decoder = new TextDecoder('utf-8');

  const sharedBytes = entries.get('xl/sharedstrings.xml');
  const sharedStrings = sharedBytes ? parseSharedStringsXml(decoder.decode(sharedBytes)) : [];

  let sheetBytes = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetBytes) {
    for (const [name, data] of entries.entries()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) {
        sheetBytes = data;
        break;
      }
    }
  }
  if (!sheetBytes) {
    throw new Error('Worksheet tidak ditemukan di dalam file XLSX.');
  }

  return parseWorksheetRowsXml(decoder.decode(sheetBytes), sharedStrings);
}

export function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] || '';
  const delimiter =
    (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

function normalizeImportedDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Excel serial date number (e.g., 46353)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 40000 && serial <= 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const dt = new Date(utcMs);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  return null;
}

function normalizeImportedStartTime(raw: string): string | null {
  const s = raw.trim().replace(/\s*WIB$/i, '');
  if (!s) return '09:00';

  // Excel time fraction (e.g., 0.375 = 09:00)
  if (/^0?\.\d+$/.test(s)) {
    const frac = Number(s);
    if (frac >= 0 && frac < 1) {
      const totalMins = Math.round((frac * 24 * 60) / 30) * 30;
      const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
      const mm = String(totalMins % 60).padStart(2, '0');
      const slot = `${hh}:${mm}`;
      return CALENDAR_TIME_SLOTS.includes(slot) ? slot : null;
    }
  }

  // HH:MM or H:MM or HH.MM
  const hmMatch = /^(\d{1,2})[:.](\d{2})(?::\d{2})?$/.exec(s);
  if (hmMatch) {
    const h = Number(hmMatch[1]);
    const m = Number(hmMatch[2]);
    if (h >= 8 && h <= 19 && m >= 0 && m <= 59) {
      const snappedMin = m < 15 ? 0 : m < 45 ? 30 : 60;
      const adjH = snappedMin === 60 ? h + 1 : h;
      const adjM = snappedMin === 60 ? 0 : snappedMin;
      const slot = `${String(adjH).padStart(2, '0')}:${String(adjM).padStart(2, '0')}`;
      return CALENDAR_TIME_SLOTS.includes(slot) ? slot : null;
    }
  }

  return null;
}

function buildMasterRoleMatcher(
  assignablePics: AssignablePicOption[],
  options?: ParseAssignImportOptions
): {
  knownRoles: Set<OperationalRoleId>;
  getRoleLabel: (roleId: OperationalRoleId) => string;
  matchRole: (raw: string) => OperationalRoleId | null;
} {
  const knownRoles = new Set<OperationalRoleId>();
  if (options?.allowedRoleIds && options.allowedRoleIds.length > 0) {
    for (const rId of options.allowedRoleIds) {
      knownRoles.add(rId);
    }
  } else {
    for (const rId of BUILT_IN_ROLE_IDS) {
      knownRoles.add(rId);
    }
    if (options?.roleConfigs) {
      for (const rId of Object.keys(options.roleConfigs) as OperationalRoleId[]) {
        knownRoles.add(rId);
      }
    }
    for (const p of assignablePics) {
      if (p.roleId) knownRoles.add(p.roleId);
    }
  }

  const getRoleLabel = (roleId: OperationalRoleId): string =>
    options?.roleConfigs?.[roleId]?.label || ROLE_LABELS[roleId] || roleId;

  const aliasMap = new Map<string, OperationalRoleId>();
  const registerAlias = (alias: string, roleId: OperationalRoleId) => {
    const clean = alias.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
    if (clean && knownRoles.has(roleId)) {
      aliasMap.set(clean, roleId);
    }
  };

  registerAlias('stock accounting', 'stock_accounting');
  registerAlias('sa', 'stock_accounting');
  registerAlias('stock', 'stock_accounting');
  registerAlias('gl', 'gl');
  registerAlias('general ledger', 'gl');
  registerAlias('accounting', 'accounting');
  registerAlias('acc', 'accounting');

  for (const rId of knownRoles) {
    registerAlias(rId, rId);
    registerAlias(rId.replace(/_/g, ' '), rId);
    registerAlias(getRoleLabel(rId), rId);
  }

  const matchRole = (raw: string): OperationalRoleId | null => {
    const clean = raw.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
    if (!clean) return null;
    const direct = aliasMap.get(clean);
    if (direct) return direct;
    const slug = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (slug && knownRoles.has(slug as OperationalRoleId)) {
      return slug as OperationalRoleId;
    }
    return null;
  };

  return { knownRoles, getRoleLabel, matchRole };
}

export function parseAssignImportRows(
  rows: string[][],
  assignablePics: AssignablePicOption[],
  options?: ParseAssignImportOptions
): AssignImportParseResult {
  const validRows: ParsedAssignImportRow[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];

  if (rows.length < 2) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, message: 'File harus memiliki baris header dan minimal 1 baris data.' }],
    };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const findColExact = (aliases: string[]): number =>
    headers.findIndex((h) => aliases.some((a) => h.includes(a)));

  const matchedScope = findColExact(['tipe', 'scope', 'jenis', 'target']);
  const matchedDate = findColExact(['tanggal', 'date', 'tgl']);
  const matchedTime = findColExact(['jam', 'waktu', 'time', 'mulai', 'berangkat']);
  const matchedPic = findColExact(['pic', 'nama', 'personil', 'user']);
  const matchedRole = findColExact(['divisi', 'role', 'departemen']);
  const matchedOutlet = findColExact(['outlet', 'cabang', 'toko']);
  const matchedTitle = findColExact(['judul', 'tugas', 'title', 'agenda', 'kegiatan']);
  const matchedNotes = findColExact(['catatan', 'keterangan', 'notes', 'note']);

  const claimedCols = new Set<number>(
    [
      matchedScope,
      matchedDate,
      matchedTime,
      matchedPic,
      matchedRole,
      matchedOutlet,
      matchedTitle,
      matchedNotes,
    ].filter((idx) => idx >= 0)
  );
  const resolveCol = (matchedIdx: number, fallbackIdx: number): number => {
    if (matchedIdx >= 0) return matchedIdx;
    return claimedCols.has(fallbackIdx) ? -1 : fallbackIdx;
  };

  const colScope = matchedScope;
  const colDate = resolveCol(matchedDate, 0);
  const colTime = resolveCol(matchedTime, 1);
  const colPic = resolveCol(matchedPic, 2);
  const colRole = resolveCol(matchedRole, 3);
  const colOutlet = resolveCol(matchedOutlet, 4);
  const colTitle = resolveCol(matchedTitle, 5);
  const colNotes = resolveCol(matchedNotes, 6);

  const { getRoleLabel, matchRole } = buildMasterRoleMatcher(assignablePics, options);

  const picByUpper = new Map<string, AssignablePicOption[]>();
  const picByRoleUpper = new Map<string, AssignablePicOption>();
  for (const p of assignablePics) {
    const normUpper = normalizePicName(p.picUpper || p.pic);
    if (!normUpper) continue;
    const list = picByUpper.get(normUpper) || [];
    if (!list.some((item) => item.roleId === p.roleId)) {
      list.push(p);
      picByUpper.set(normUpper, list);
    }
    const roleKey = `${p.roleId}|${normUpper}`;
    if (!picByRoleUpper.has(roleKey)) {
      picByRoleUpper.set(roleKey, p);
    }
  }

  const dataRows = rows.slice(1, MAX_IMPORT_ROWS + 1);
  if (rows.length - 1 > MAX_IMPORT_ROWS) {
    errors.push({
      rowNumber: MAX_IMPORT_ROWS + 2,
      message: `Maksimal ${MAX_IMPORT_ROWS} baris per upload. Kurangi jumlah baris lalu unggah ulang.`,
    });
  }

  dataRows.forEach((cols, idx) => {
    const rowNumber = idx + 2;
    const rawScope = colScope >= 0 ? (cols[colScope] || '').trim().toLowerCase() : '';
    const rawDate = colDate >= 0 ? (cols[colDate] || '').trim() : '';
    const rawTime = colTime >= 0 ? (cols[colTime] || '').trim() : '';
    const rawPic = colPic >= 0 ? (cols[colPic] || '').replace(/\s+/g, ' ').trim() : '';
    const rawRole = colRole >= 0 ? (cols[colRole] || '').replace(/\s+/g, ' ').trim() : '';
    const rawOutlet = colOutlet >= 0 ? (cols[colOutlet] || '').trim() : '';
    const rawTitle = colTitle >= 0 ? (cols[colTitle] || '').trim() : '';
    const rawNotes = colNotes >= 0 ? (cols[colNotes] || '').trim() : '';

    if (!rawDate && !rawPic && !rawRole && !rawTitle) return;

    const date = normalizeImportedDate(rawDate);
    if (!date) {
      errors.push({
        rowNumber,
        message: `Format tanggal tidak valid ("${rawDate || '-'}"). Gunakan YYYY-MM-DD atau DD/MM/YYYY.`,
      });
      return;
    }

    const startTime = normalizeImportedStartTime(rawTime);
    if (!startTime) {
      errors.push({
        rowNumber,
        message: `Jam berangkat tidak valid ("${rawTime}"). Gunakan jam antara 08:00 – 19:00.`,
      });
      return;
    }

    const picLower = rawPic.toLowerCase();
    const isWildcardPic =
      !rawPic ||
      picLower === '-' ||
      picLower === 'semua' ||
      picLower === 'all' ||
      picLower === 'divisi' ||
      picLower === 'semua pic' ||
      picLower === 'semua pic divisi';
    const explicitDivisionScope =
      rawScope === 'divisi' || rawScope === 'division' || rawScope === 'team' || rawScope === 'tim';

    const rawPicUpper = normalizePicName(rawPic);
    const parsedRoleFromCol = matchRole(rawRole);
    const parsedRoleFromPic = !picByUpper.has(rawPicUpper) ? matchRole(rawPic) : null;

    const isDivisionRow =
      explicitDivisionScope ||
      (isWildcardPic && (Boolean(parsedRoleFromCol) || Boolean(rawRole))) ||
      (!rawRole && Boolean(parsedRoleFromPic));

    const cleanOutletUpper = rawOutlet.toUpperCase().slice(0, 40);
    const title = (
      rawTitle || (cleanOutletUpper ? `KUNJUNGAN ${cleanOutletUpper}` : 'ASSIGN KUNJUNGAN')
    )
      .toUpperCase()
      .slice(0, 120);
    const cleanNotesUpper = rawNotes.toUpperCase().slice(0, 500);

    if (isDivisionRow) {
      const targetDivision = parsedRoleFromCol || parsedRoleFromPic;
      if (!targetDivision) {
        errors.push({
          rowNumber,
          message: `Divisi tujuan tidak terdaftar di Master ("${rawRole || rawPic || '-'}").`,
        });
        return;
      }

      validRows.push({
        rowNumber,
        date,
        startTime,
        assignScope: 'division',
        assignedDivision: targetDivision,
        assignedPic: '',
        assignedPicUpper: '',
        assignedRole: targetDivision,
        assignedEmail: '',
        assignedOutlet: cleanOutletUpper,
        title,
        notes: cleanNotesUpper,
      });
      return;
    }

    if (!rawPic) {
      errors.push({
        rowNumber,
        message: 'Nama PIC wajib diisi (atau kosongkan PIC & isi kolom Divisi untuk Assign Divisi).',
      });
      return;
    }

    if (rawRole && !parsedRoleFromCol) {
      errors.push({
        rowNumber,
        message: `Divisi "${rawRole}" tidak terdaftar di Master.`,
      });
      return;
    }

    const matchedByName = picByUpper.get(rawPicUpper) || [];
    if (matchedByName.length === 0) {
      errors.push({
        rowNumber,
        message: `Nama PIC "${rawPic}" tidak terdaftar di Master. Samakan persis dengan nama di Master User/PIC (tanpa singkatan).`,
      });
      return;
    }

    let matchedPic: AssignablePicOption | undefined;
    if (parsedRoleFromCol) {
      matchedPic = picByRoleUpper.get(`${parsedRoleFromCol}|${rawPicUpper}`);
      if (!matchedPic) {
        const registeredDivs = matchedByName.map((m) => getRoleLabel(m.roleId)).join(', ');
        errors.push({
          rowNumber,
          message: `PIC "${rawPic}" tidak terdaftar pada divisi "${getRoleLabel(parsedRoleFromCol)}" di Master (divisi terdaftar: ${registeredDivs}).`,
        });
        return;
      }
    } else if (matchedByName.length > 1) {
      const registeredDivs = matchedByName.map((m) => getRoleLabel(m.roleId)).join(', ');
      errors.push({
        rowNumber,
        message: `Nama PIC "${rawPic}" terdaftar di beberapa divisi (${registeredDivs}). Isi kolom Divisi untuk menentukan tujuan yang tepat.`,
      });
      return;
    } else {
      matchedPic = matchedByName[0];
    }

    const canonicalPicUpper = normalizePicName(matchedPic.picUpper || matchedPic.pic);

    validRows.push({
      rowNumber,
      date,
      startTime,
      assignScope: 'pic',
      assignedDivision: '',
      assignedPic: canonicalPicUpper.slice(0, 60),
      assignedPicUpper: canonicalPicUpper.slice(0, 60),
      assignedRole: matchedPic.roleId,
      assignedEmail: (matchedPic.email || '').trim().toLowerCase().slice(0, 120),
      assignedOutlet: cleanOutletUpper,
      title,
      notes: cleanNotesUpper,
    });
  });

  return { validRows, errors };
}

export function formatAssignStatusLabel(status?: CalendarEvent['assignStatus']): string {
  if (status === 'completed') return 'Selesai';
  if (status === 'cancelled') return 'Tidak Jadi Pergi (0)';
  return 'Ditugaskan';
}

function summarizeDivisionResponses(evt: CalendarEvent): { statusText: string; returnText: string } {
  if (evt.assignStatus === 'cancelled') {
    return { statusText: 'Dibatalkan Admin (0)', returnText: '-' };
  }
  const entries = Object.entries(evt.picResponses || {});
  if (entries.length === 0) {
    return { statusText: formatAssignStatusLabel(evt.assignStatus), returnText: '-' };
  }
  const done = entries.filter(([, r]) => r.status === 'completed');
  const cancelled = entries.filter(([, r]) => r.status === 'cancelled');
  const statusParts: string[] = [];
  if (done.length > 0) statusParts.push(`${done.length} selesai`);
  if (cancelled.length > 0) statusParts.push(`${cancelled.length} batal`);
  const returnParts = done.map(([pic, r]) => `${pic}: ${r.returnTime}`);
  return {
    statusText: statusParts.length > 0 ? statusParts.join(', ') : 'Ditugaskan',
    returnText: returnParts.length > 0 ? returnParts.join('; ') : '-',
  };
}

export function exportAssignsToXlsx(events: CalendarEvent[], filename?: string): void {
  const assignEvents = events
    .filter((evt) => evt.eventType === 'assign')
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  const columns = [
    'Tanggal',
    'Jam Berangkat',
    'Tipe Target',
    'PIC',
    'Divisi',
    'Outlet',
    'Judul / Tugas',
    'Catatan',
    'Status',
    'Jam Pulang',
    'Alasan Batal',
    'Dibuat Oleh',
  ];

  const rows = assignEvents.map((evt) => {
    const isDivision = evt.assignScope === 'division';
    const roleKey = evt.assignedDivision || evt.assignedRole;
    const divSummary = isDivision ? summarizeDivisionResponses(evt) : null;
    return [
      evt.date,
      evt.startTime,
      isDivision ? 'Divisi' : 'PIC',
      isDivision ? 'Semua PIC Divisi' : evt.assignedPic || '-',
      roleKey ? ROLE_LABELS[roleKey] || roleKey : '-',
      evt.assignedOutlet || '-',
      evt.title,
      evt.notes || '',
      divSummary ? divSummary.statusText : formatAssignStatusLabel(evt.assignStatus),
      divSummary ? divSummary.returnText : evt.returnTime || '-',
      evt.cancelReason || '',
      evt.createdByName || evt.createdByEmail || '-',
    ];
  });

  downloadXlsxWorkbook(filename || `assign-kalender-${todayIso()}.xlsx`, [
    {
      name: 'Daftar Assign',
      columns,
      rows,
    },
  ]);
}

export function downloadAssignTemplateXlsx(assignablePics: AssignablePicOption[]): void {
  const samplePic = assignablePics[0];
  const today = todayIso();
  downloadXlsxWorkbook('template-upload-assign-kalender.xlsx', [
    {
      name: 'Template Assign',
      columns: ['Tanggal', 'Jam Berangkat', 'PIC', 'Divisi', 'Outlet', 'Judul', 'Catatan'],
      rows: [
        [
          today,
          '09:00',
          samplePic?.pic || 'Peter',
          samplePic ? ROLE_LABELS[samplePic.roleId] : 'Stock Accounting',
          samplePic?.outlets[0] || 'DLS',
          'Stock Opname Outlet',
          'Assign khusus 1 PIC',
        ],
        [
          today,
          '10:00',
          'SEMUA',
          'Stock Accounting',
          '',
          'Briefing Tim Stock Accounting',
          'Isi PIC dengan SEMUA atau kosongkan untuk Assign Divisi',
        ],
      ],
    },
  ]);
}
