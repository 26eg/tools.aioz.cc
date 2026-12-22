// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { countGraphemes } from '../core/grapheme';
import {
  MAX_GIFT_GRAPHEMES,
  RECOMMENDED_NAME_GRAPHEMES,
  type ImportedEntry,
  type ImportIssue,
  type ImportResult,
} from '../core/types';
import { parseCsv, stripBom } from './csv';
import { parseXlsxBuffer } from './xlsx';

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 5000;

// Extraneous zero-width / bidi / format chars to strip (preserves U+200D ZWJ inside compound emojis)
const STRIP_ZERO_WIDTH_RE =
  /[\u200B\u200C\u2060\uFEFF\u00AD\u180E\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
// Detects any zero-width / invisible format char (including U+200D ZWJ)
const ANY_ZERO_WIDTH_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u00AD\u180E]/;
// Strips leading/trailing whitespace and stray leading/trailing ZWJ
const EDGE_TRIM_RE = /^[\s\u200D]+|[\s\u200D]+$/g;
// Checks if only invisible joiners / variation selectors / whitespace remain
const INVISIBLE_ONLY_RE = /^[\s\u200D\uFE0E\uFE0F]*$/;

function normalizeCell(raw: string | undefined): string {
  if (!raw) return '';
  const cleaned = stripBom(raw)
    .replace(STRIP_ZERO_WIDTH_RE, '')
    .replace(EDGE_TRIM_RE, '')
    .normalize('NFC');
  if (INVISIBLE_ONLY_RE.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function isZeroWidthOnly(raw: string | undefined): boolean {
  if (!raw) return false;
  if (!ANY_ZERO_WIDTH_RE.test(raw)) return false;
  return normalizeCell(raw).length === 0;
}

function makeFileErrorResult(message: string): ImportResult {
  return {
    entries: [],
    errors: [
      {
        rowNumber: 1,
        field: 'file',
        message,
      },
    ],
    warnings: [],
    totalRows: 0,
  };
}

/**
 * Shared validation pipeline for rows extracted from CSV or XLSX.
 * Enforces:
 * - Bounded row count
 * - Required header columns: 「人名」 and 「礼物名称」, no duplicate headers
 * - Non-empty name and giftName on non-blank rows (rejects zero-width-only values)
 * - No unexpected non-empty data in extra columns
 * - Gift name length <= 8 graphemes (compound emoji = 1, ZWJ preserved, NFC normalized)
 * - No duplicate participant names (reports exact line numbers)
 * - Non-blocking layout warning if participant name > 4 graphemes
 */
export function validateImportedRows(rows: readonly (readonly string[])[]): ImportResult {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const entries: ImportedEntry[] = [];

  if (rows.length === 0) {
    return makeFileErrorResult('文件内容为空，请先填写「人名」和「礼物名称」两列。');
  }

  if (rows.length > MAX_IMPORT_ROWS) {
    return makeFileErrorResult(
      `表格行数超出上限（当前 ${rows.length} 行，最多支持 ${MAX_IMPORT_ROWS} 行），请清理多余空行或精简数据后重试。`,
    );
  }

  // Find first non-empty row as header
  let headerIdx = -1;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]!;
    if (r.some((cell) => normalizeCell(cell).length > 0 || isZeroWidthOnly(cell))) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    return {
      entries,
      errors: [
        {
          rowNumber: 1,
          field: 'header',
          message: '未找到表头，请确保第一行包含「人名」和「礼物名称」。',
        },
      ],
      warnings,
      totalRows: 0,
    };
  }

  const headerRowNumber = headerIdx + 1;
  const headerRow = rows[headerIdx]!.map((c) => normalizeCell(c));

  // Detect duplicate non-empty headers
  const headerSeen = new Map<string, number>();
  const duplicateHeaders = new Set<string>();
  for (let col = 0; col < headerRow.length; col += 1) {
    const h = headerRow[col]!;
    if (!h) continue;
    if (headerSeen.has(h)) {
      duplicateHeaders.add(h);
    } else {
      headerSeen.set(h, col);
    }
  }

  const nameCol = headerSeen.get('人名') ?? -1;
  const giftCol = headerSeen.get('礼物名称') ?? -1;

  if (duplicateHeaders.size > 0) {
    for (const dup of duplicateHeaders) {
      errors.push({
        rowNumber: headerRowNumber,
        field: 'header',
        message: `第 ${headerRowNumber} 行存在重复表头「${dup}」，请删除重复列后再导入。`,
      });
    }
  }

  if (nameCol === -1 || giftCol === -1) {
    const missing: string[] = [];
    if (nameCol === -1) missing.push('「人名」');
    if (giftCol === -1) missing.push('「礼物名称」');
    errors.push({
      rowNumber: headerRowNumber,
      field: 'header',
      message: `第 ${headerRowNumber} 行表头缺少必需列：${missing.join('、')}。`,
    });
  }

  if (errors.length > 0) {
    return {
      entries,
      errors,
      warnings,
      totalRows: 0,
    };
  }

  const nameFirstRow = new Map<string, number>();
  let totalDataRows = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const row = rows[i]!;
    const rowNumber = i + 1;

    // Ignore completely empty rows across all cells (but never ignore zero-width-only cells)
    const allEmpty = row.every(
      (cell) => normalizeCell(cell).length === 0 && !isZeroWidthOnly(cell),
    );
    if (allEmpty) {
      continue;
    }

    const rawNameCell = row[nameCol];
    const rawGiftCell = row[giftCol];
    const rawName = normalizeCell(rawNameCell);
    const rawGift = normalizeCell(rawGiftCell);

    totalDataRows += 1;
    let rowHasError = false;

    if (!rawName) {
      errors.push({
        rowNumber,
        field: 'name',
        message: isZeroWidthOnly(rawNameCell)
          ? `第 ${rowNumber} 行「人名」仅包含不可见零宽字符，请填写有效人名。`
          : `第 ${rowNumber} 行缺少「人名」。`,
      });
      rowHasError = true;
    }

    if (!rawGift) {
      errors.push({
        rowNumber,
        field: 'giftName',
        message: isZeroWidthOnly(rawGiftCell)
          ? `第 ${rowNumber} 行「礼物名称」仅包含不可见零宽字符，请填写有效礼物名称。`
          : `第 ${rowNumber} 行缺少「礼物名称」。`,
      });
      rowHasError = true;
    }

    // Reject non-empty data in any extra column beyond 「人名」 and 「礼物名称」
    for (let colIdx = 0; colIdx < row.length; colIdx += 1) {
      if (colIdx === nameCol || colIdx === giftCol) continue;
      const extraRaw = row[colIdx];
      const extraNorm = normalizeCell(extraRaw);
      if (extraNorm.length > 0 || isZeroWidthOnly(extraRaw)) {
        const preview = extraNorm ? `「${extraNorm}」` : '（不可见零宽字符）';
        errors.push({
          rowNumber,
          field: 'file',
          message: `第 ${rowNumber} 行第 ${colIdx + 1} 列包含未支持的额外数据${preview}，请仅保留「人名」和「礼物名称」两列。`,
        });
        rowHasError = true;
      }
    }

    const giftLen = countGraphemes(rawGift);
    const nameLen = countGraphemes(rawName);

    if (rawGift && giftLen > MAX_GIFT_GRAPHEMES) {
      errors.push({
        rowNumber,
        field: 'giftName',
        message: `第 ${rowNumber} 行礼物名称「${rawGift}」共 ${giftLen} 个字符，超出上限 ${MAX_GIFT_GRAPHEMES} 个字符。`,
      });
      rowHasError = true;
    }

    if (rawName) {
      const prevRow = nameFirstRow.get(rawName);
      if (prevRow !== undefined) {
        errors.push({
          rowNumber,
          field: 'name',
          message: `第 ${rowNumber} 行人名「${rawName}」与第 ${prevRow} 行重复，请加部门或昵称区分。`,
        });
        rowHasError = true;
      } else {
        nameFirstRow.set(rawName, rowNumber);
      }

      if (nameLen > RECOMMENDED_NAME_GRAPHEMES) {
        warnings.push({
          rowNumber,
          field: 'name',
          message: `第 ${rowNumber} 行人名「${rawName}」为 ${nameLen} 字（建议 1～4 字），已保留导入并将在大屏自动缩放单行显示。`,
        });
      }
    }

    if (!rowHasError) {
      entries.push({
        rowNumber,
        name: rawName,
        giftName: rawGift,
        giftGraphemeCount: giftLen,
        nameGraphemeCount: nameLen,
      });
    }
  }

  if (totalDataRows === 0) {
    errors.push({
      rowNumber: headerIdx + 2,
      field: 'file',
      message: '表头下方没有数据行，请至少填写 1 位参加者及礼物。',
    });
  }

  return {
    entries,
    errors,
    warnings,
    totalRows: totalDataRows,
  };
}

export async function importLotteryFile(file: File): Promise<ImportResult> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return makeFileErrorResult(
      `文件体积过大（当前 ${sizeMb} MB，上限 5 MB），请精简后重试。`,
    );
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv') || file.type === 'text/csv') {
    const buffer = await file.arrayBuffer();
    let text: string;
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      text = decoder.decode(buffer);
    } catch {
      return makeFileErrorResult(
        'CSV 文件不是有效的 UTF-8 编码（可能为 GBK 等其他编码），请另存为 UTF-8 格式后重试。',
      );
    }

    let rows: string[][];
    try {
      rows = parseCsv(text);
    } catch (err) {
      return makeFileErrorResult(
        err instanceof Error ? err.message : 'CSV 文件解析失败，请检查文件格式。',
      );
    }
    return validateImportedRows(rows);
  }

  if (
    lowerName.endsWith('.xlsx') ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    const buffer = await file.arrayBuffer();
    let rows: string[][];
    try {
      rows = await parseXlsxBuffer(buffer);
    } catch (err) {
      return makeFileErrorResult(
        err instanceof Error ? err.message : 'XLSX 文件解析失败，请检查文件格式。',
      );
    }
    return validateImportedRows(rows);
  }

  return makeFileErrorResult(
    `不支持的文件类型「${file.name}」，请上传 .xlsx 或 .csv 文件。`,
  );
}
