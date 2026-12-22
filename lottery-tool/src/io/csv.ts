// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import type { DrawRecord } from '../core/types';

const UTF8_BOM = '\uFEFF';
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const MAX_CSV_TEXT_LENGTH = 5 * 1024 * 1024;
const MAX_CSV_ROWS = 5000;
const MAX_CSV_COLUMNS = 100;

/**
 * Strips leading UTF-8 BOM if present.
 */
export function stripBom(text: string): string {
  return text.startsWith(UTF8_BOM) ? text.slice(1) : text;
}

/**
 * Strict RFC 4180 CSV parser supporting UTF-8 BOM, quoted fields,
 * escaped quotes (""), embedded commas, and embedded newlines.
 * Rejects unclosed quotes, illegal quotes, and abnormally large inputs.
 */
export function parseCsv(rawText: string): string[][] {
  if (rawText.length > MAX_CSV_TEXT_LENGTH) {
    throw new Error('CSV 文件内容过大（上限 5 MB），请精简后重试。');
  }

  const text = stripBom(rawText);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let justClosedQuote = false;
  let currentLine = 1;
  let quoteStartLine = 1;
  let i = 0;

  const pushCell = () => {
    row.push(field);
    if (row.length > MAX_CSV_COLUMNS) {
      throw new Error(
        `CSV 第 ${currentLine} 行列数超出上限（最多 ${MAX_CSV_COLUMNS} 列），请检查分隔符或精简列数。`,
      );
    }
    field = '';
    justClosedQuote = false;
  };

  const pushRow = () => {
    rows.push(row);
    if (rows.length > MAX_CSV_ROWS) {
      throw new Error(
        `CSV 行数超出上限（最多 ${MAX_CSV_ROWS} 行），请精简数据后重试。`,
      );
    }
    row = [];
  };

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          justClosedQuote = true;
          i += 1;
        }
      } else if (ch === '\r') {
        currentLine += 1;
        if (text[i + 1] === '\n') {
          field += '\r\n';
          i += 2;
        } else {
          field += '\r';
          i += 1;
        }
      } else if (ch === '\n') {
        currentLine += 1;
        field += '\n';
        i += 1;
      } else {
        field += ch;
        i += 1;
      }
    } else if (justClosedQuote) {
      if (ch === ',') {
        pushCell();
        i += 1;
      } else if (ch === '\r') {
        pushCell();
        pushRow();
        currentLine += 1;
        i += text[i + 1] === '\n' ? 2 : 1;
      } else if (ch === '\n') {
        pushCell();
        pushRow();
        currentLine += 1;
        i += 1;
      } else {
        throw new Error(
          `CSV 格式错误：第 ${currentLine} 行闭合引号后存在非法字符，请检查引号配对。`,
        );
      }
    } else {
      if (ch === '"') {
        if (field.length === 0) {
          inQuotes = true;
          quoteStartLine = currentLine;
          i += 1;
        } else {
          throw new Error(
            `CSV 格式错误：第 ${currentLine} 行非引号字段中出现非法引号，请使用双引号包裹并转义。`,
          );
        }
      } else if (ch === ',') {
        pushCell();
        i += 1;
      } else if (ch === '\r') {
        pushCell();
        pushRow();
        currentLine += 1;
        i += text[i + 1] === '\n' ? 2 : 1;
      } else if (ch === '\n') {
        pushCell();
        pushRow();
        currentLine += 1;
        i += 1;
      } else {
        field += ch;
        i += 1;
      }
    }
  }

  if (inQuotes) {
    throw new Error(
      `CSV 格式错误：第 ${quoteStartLine} 行存在未闭合的引号。`,
    );
  }

  if (field.length > 0 || row.length > 0 || justClosedQuote) {
    pushCell();
    pushRow();
  }

  return rows;
}

/**
 * Neutralizes CSV formula injection and quotes fields per RFC 4180.
 */
export function escapeCsvCell(value: string): string {
  let safe = value;
  if (FORMULA_PREFIX_RE.test(safe)) {
    safe = `'${safe}`;
  }
  if (
    safe.includes(',') ||
    safe.includes('"') ||
    safe.includes('\n') ||
    safe.includes('\r')
  ) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Generates the UTF-8 BOM CSV template containing only the required headers.
 */
export function generateTemplateCsv(): string {
  return `${UTF8_BOM}人名,礼物名称\r\n`;
}

/**
 * Generates the UTF-8 BOM CSV export for completed draw records.
 */
export function generateResultCsv(records: readonly DrawRecord[]): string {
  const lines: string[] = ['抽奖人,礼物名称,选礼人'];
  for (const rec of records) {
    lines.push(
      [
        escapeCsvCell(rec.drawerName),
        escapeCsvCell(rec.giftName),
        escapeCsvCell(rec.donorName),
      ].join(','),
    );
  }
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
