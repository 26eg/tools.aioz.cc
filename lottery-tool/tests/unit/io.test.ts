// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countGraphemes } from '../../src/core/grapheme';
import {
  escapeCsvCell,
  generateResultCsv,
  generateTemplateCsv,
  parseCsv,
} from '../../src/io/csv';
import { validateImportedRows } from '../../src/io/importer';

describe('Grapheme counting and CSV/XLSX import validation', () => {
  it('counts visible characters including ZWJ compound emojis accurately', () => {
    assert.equal(countGraphemes('便携无线蓝牙音箱'), 8);
    assert.equal(countGraphemes('1234567👨‍👩‍👧‍👦'), 8);
    assert.equal(countGraphemes('1234567👨‍👩‍👧‍👦!'), 9);
    assert.equal(countGraphemes('保温杯'), 3);
  });

  it('parses UTF-8 BOM CSV with quotes, commas, and blank lines', () => {
    const csv =
      '\uFEFF人名,礼物名称\r\n"欧阳小雨",便携无线蓝牙音箱\r\n\r\n云,"1234567👨‍👩‍👧‍👦"\r\n';
    const rows = parseCsv(csv);
    const result = validateImportedRows(rows);
    assert.equal(result.errors.length, 0);
    assert.equal(result.entries.length, 2);
    assert.equal(result.entries[0]!.name, '欧阳小雨');
    assert.equal(result.entries[0]!.giftName, '便携无线蓝牙音箱');
    assert.equal(result.entries[1]!.name, '云');
    assert.equal(result.entries[1]!.giftGraphemeCount, 8);
  });

  it('rejects gift names exceeding 8 graphemes with exact line number and length', () => {
    const rows = [
      ['人名', '礼物名称'],
      ['小林', '1234567👨‍👩‍👧‍👦!'],
      ['小周', '九个字礼物名称超长'],
    ];
    const result = validateImportedRows(rows);
    assert.equal(result.entries.length, 0);
    assert.equal(result.errors.length, 2);
    assert.equal(result.errors[0]!.rowNumber, 2);
    assert.match(result.errors[0]!.message, /9 个字符/);
    assert.equal(result.errors[1]!.rowNumber, 3);
    assert.match(result.errors[1]!.message, /9 个字符/);
  });

  it('blocks duplicate names with line numbers and allows >4 char names with warning', () => {
    const rows = [
      ['人名', '礼物名称'],
      ['设计部-欧阳小雨', '保温杯'],
      ['小陈', '咖啡豆'],
      ['小陈', '折叠伞'],
    ];
    const result = validateImportedRows(rows);
    assert.equal(result.warnings.length, 1);
    assert.equal(result.warnings[0]!.rowNumber, 2);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0]!.rowNumber, 4);
    assert.match(result.errors[0]!.message, /第 3 行重复/);
  });

  it('generates UTF-8 BOM template with only required headers', () => {
    const tpl = generateTemplateCsv();
    assert.ok(tpl.startsWith('\uFEFF'));
    assert.equal(tpl, '\uFEFF人名,礼物名称\r\n');
  });

  it('exports UTF-8 BOM result CSV and neutralizes CSV formula injection', () => {
    assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
    assert.equal(escapeCsvCell('+SUM(A1)'), "'+SUM(A1)");
    assert.equal(escapeCsvCell('-1+1'), "'-1+1");
    assert.equal(escapeCsvCell('@evil'), "'@evil");

    const csv = generateResultCsv([
      {
        round: 1,
        drawerId: 'p_1',
        drawerName: '欧阳小雨',
        giftId: 'g_2',
        giftName: '1234567👨‍👩‍👧‍👦',
        donorId: 'p_2',
        donorName: '=测试名',
        timestamp: 1700000000000,
      },
    ]);
    assert.ok(csv.startsWith('\uFEFF'));
    const parsed = parseCsv(csv);
    assert.deepEqual(parsed[0], ['抽奖人', '礼物名称', '选礼人']);
    assert.deepEqual(parsed[1], ['欧阳小雨', '1234567👨‍👩‍👧‍👦', "'=测试名"]);
  });
});
