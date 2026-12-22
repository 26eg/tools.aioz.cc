// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrawRecord } from '../../src/core/types';
import { buildResultQrPages } from '../../src/io/qrcode';

function makeRecords(count: number): DrawRecord[] {
  return Array.from({ length: count }, (_, idx) => ({
    round: idx + 1,
    drawerId: `p_${idx + 1}`,
    drawerName: idx % 3 === 0 ? '欧阳小雨' : `成员${idx + 1}`,
    giftId: `g_${idx + 1}`,
    giftName: idx % 2 === 0 ? '便携无线蓝牙音箱' : '1234567👨‍👩‍👧‍👦',
    donorId: `p_${((idx + 1) % count) + 1}`,
    donorName: idx % 4 === 0 ? '司马星辰' : `选礼${idx + 1}`,
    timestamp: 1700000000000 + idx * 1000,
  }));
}

describe('Offline QR code result pagination', () => {
  it('returns empty array when there are no records', () => {
    assert.deepEqual(buildResultQrPages('空场次', []), []);
  });

  for (const count of [18, 20, 37, 120]) {
    it(`paginates ${count} records within byte limit without losing rounds`, () => {
      const records = makeRecords(count);
      const pages = buildResultQrPages('礼物交换测试', records);
      assert.ok(pages.length >= Math.ceil(count / 18));

      let covered = 0;
      for (let i = 0; i < pages.length; i += 1) {
        const page = pages[i]!;
        assert.equal(page.pageIndex, i);
        assert.equal(page.totalPages, pages.length);
        assert.ok(page.byteLength <= 900, `Page ${i + 1} exceeded 900 bytes: ${page.byteLength}`);
        assert.equal(page.startRound, covered + 1);
        assert.ok(page.endRound >= page.startRound);
        assert.ok(page.endRound - page.startRound + 1 <= 18);
        covered = page.endRound;
      }
      assert.equal(covered, count);
    });
  }
});
