// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

interface ExcelJsRichTextPart {
  readonly text?: unknown;
}

interface ExcelJsCell {
  readonly value: unknown;
}

interface ExcelJsRow {
  readonly values: unknown[] | Record<number, unknown>;
  readonly cellCount: number;
  getCell(col: number): ExcelJsCell;
  eachCell?(
    options: { includeEmpty: boolean },
    callback: (cell: ExcelJsCell, colNumber: number) => void,
  ): void;
}

interface ExcelJsWorksheet {
  readonly rowCount: number;
  eachRow(
    options: { includeEmpty: boolean },
    callback: (row: ExcelJsRow, rowNumber: number) => void,
  ): void;
}

interface ExcelJsWorkbook {
  readonly worksheets: readonly ExcelJsWorksheet[];
  xlsx: {
    load(buffer: ArrayBuffer): Promise<ExcelJsWorkbook>;
  };
}

interface ExcelJsNamespace {
  Workbook: new () => ExcelJsWorkbook;
}

declare global {
  interface Window {
    ExcelJS?: ExcelJsNamespace;
  }
}

const MAX_XLSX_BYTES = 5 * 1024 * 1024;
const MAX_XLSX_ROWS = 5000;
const MAX_XLSX_COLS = 100;

function extractRichText(
  parts: readonly unknown[],
  rowNumber: number,
  colNumber: number,
): string {
  let out = '';
  for (const part of parts) {
    if (!part || typeof part !== 'object') {
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无法解析的富文本单元格，请转换为纯文本后再导入。`,
      );
    }
    const text = (part as ExcelJsRichTextPart).text;
    if (text === undefined || text === null) {
      continue;
    }
    if (typeof text !== 'string') {
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无法解析的富文本片段，请转换为纯文本后再导入。`,
      );
    }
    out += text;
  }
  return out;
}

function cellValueToString(
  value: unknown,
  rowNumber: number,
  colNumber: number,
): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无效数值，请修正后再导入。`,
      );
    }
    return String(value);
  }
  if (typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无效日期，请转换为纯文本后再导入。`,
      );
    }
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;

    if ('formula' in obj || 'sharedFormula' in obj) {
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含不支持的公式单元格，请复制并粘贴为纯文本后再导入。`,
      );
    }

    if ('error' in obj) {
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含表格错误值，请修正后再导入。`,
      );
    }

    if (Array.isArray(obj.richText)) {
      return extractRichText(obj.richText, rowNumber, colNumber);
    }

    if ('hyperlink' in obj) {
      if (typeof obj.text === 'string') {
        return obj.text;
      }
      if (
        obj.text &&
        typeof obj.text === 'object' &&
        Array.isArray((obj.text as Record<string, unknown>).richText)
      ) {
        return extractRichText(
          (obj.text as Record<string, unknown>).richText as readonly unknown[],
          rowNumber,
          colNumber,
        );
      }
      throw new Error(
        `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无法解析的超链接单元格，请转换为纯文本后再导入。`,
      );
    }

    if (typeof obj.text === 'string') {
      return obj.text;
    }

    throw new Error(
      `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无法解析的单元格对象，请转换为纯文本后再导入。`,
    );
  }

  throw new Error(
    `XLSX 第 ${rowNumber} 行第 ${colNumber} 列包含无法解析的单元格类型，请转换为纯文本后再导入。`,
  );
}

/**
 * Parses an XLSX ArrayBuffer into a 2D array of cell strings using the
 * local vendor/exceljs.min.js build (window.ExcelJS).
 * Uses includeEmpty: false to avoid massive empty-row expansion and enforces
 * row/column/size bounds as well as rejecting formulas and unparseable objects.
 */
export async function parseXlsxBuffer(buffer: ArrayBuffer): Promise<string[][]> {
  if (buffer.byteLength > MAX_XLSX_BYTES) {
    throw new Error('XLSX 文件体积过大（上限 5 MB），请精简后重试。');
  }

  const ExcelJS = typeof window !== 'undefined' ? window.ExcelJS : undefined;
  if (!ExcelJS) {
    throw new Error('未检测到本地 ExcelJS 组件，无法解析 XLSX 文件。');
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('XLSX 文件中未找到工作表。');
  }

  const rows: string[][] = [];
  let nonEmptyRowCount = 0;

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    nonEmptyRowCount += 1;
    if (nonEmptyRowCount > MAX_XLSX_ROWS || rowNumber > MAX_XLSX_ROWS) {
      throw new Error(
        `XLSX 行数超出上限（最多支持 ${MAX_XLSX_ROWS} 行），请清理多余空行或精简数据后重试。`,
      );
    }

    const cells: string[] = [];

    if (typeof row.eachCell === 'function') {
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (colNumber > MAX_XLSX_COLS) {
          const text = cellValueToString(cell.value, rowNumber, colNumber);
          if (text.length > 0) {
            throw new Error(
              `XLSX 第 ${rowNumber} 行列数超出上限（最多 ${MAX_XLSX_COLS} 列），请清理多余列后重试。`,
            );
          }
          return;
        }
        while (cells.length < colNumber - 1) {
          cells.push('');
        }
        cells[colNumber - 1] = cellValueToString(cell.value, rowNumber, colNumber);
      });
    } else {
      const colCount = Math.max(row.cellCount, 2);
      if (colCount > MAX_XLSX_COLS) {
        throw new Error(
          `XLSX 第 ${rowNumber} 行列数超出上限（最多 ${MAX_XLSX_COLS} 列），请清理多余列后重试。`,
        );
      }
      for (let c = 1; c <= colCount; c += 1) {
        cells.push(cellValueToString(row.getCell(c).value, rowNumber, c));
      }
    }

    if (cells.length === 0) {
      return;
    }

    // Preserve exact 1-based row index alignment (bounded by MAX_XLSX_ROWS)
    while (rows.length < rowNumber - 1) {
      rows.push([]);
    }
    rows.push(cells);
  });

  return rows;
}
