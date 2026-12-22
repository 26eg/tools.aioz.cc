// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { countGraphemes } from './grapheme';
import type { ImportedEntry } from './types';

/**
 * 20 synthetic participants and gifts for one-click rehearsal mode.
 * Contains 1-4 character names and up to 8-grapheme gift names with duplicates.
 */
const REHEARSAL_RAW: readonly (readonly [string, string])[] = [
  ['欧阳小雨', '保温杯'],
  ['云', '便携无线蓝牙音箱'],
  ['司马星辰', '便携无线蓝牙音箱'],
  ['小林', '保温杯'],
  ['小周', '咖啡豆'],
  ['小陈', '咖啡豆'],
  ['林知夏', '折叠伞'],
  ['苏白', '折叠伞'],
  ['顾清晏', '小夜灯'],
  ['沈墨', '耳机'],
  ['陆星河', '积木'],
  ['江晚风', '拍立得'],
  ['许安', '香薰蜡烛'],
  ['唐果', '手冲壶'],
  ['宋辞', '机械键盘'],
  ['谢予安', '护颈枕'],
  ['叶蓁', '加湿器'],
  ['韩澈', '蓝牙鼠标'],
  ['周叙', '晴雨伞'],
  ['程屿', '马克杯'],
];

export function buildRehearsalEntries(): ImportedEntry[] {
  return REHEARSAL_RAW.map(([name, giftName], idx) => ({
    rowNumber: idx + 2,
    name,
    giftName,
    giftGraphemeCount: countGraphemes(giftName),
    nameGraphemeCount: countGraphemes(name),
  }));
}
