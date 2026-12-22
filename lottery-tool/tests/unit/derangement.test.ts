// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DrawInvariantError,
  pickNextGift,
} from '../../src/core/derangement';
import { SeededRandomSource, type RandomSource } from '../../src/core/random';
import {
  advanceFromSharing,
  confirmOrderReveal,
  createSession,
  performDraw,
} from '../../src/core/session';
import type { ImportedEntry, SessionRules } from '../../src/core/types';

function makeSyntheticEntries(count: number, sameGiftName?: string): ImportedEntry[] {
  const entries: ImportedEntry[] = [];
  for (let i = 1; i <= count; i += 1) {
    const name = `成员${i}`;
    const giftName = sameGiftName ?? `礼物${(i % 7) + 1}`;
    entries.push({
      rowNumber: i + 1,
      name,
      giftName,
      giftGraphemeCount: giftName.length,
      nameGraphemeCount: name.length,
    });
  }
  return entries;
}

describe('Real-time derangement & draw consistency', () => {
  const sizes = [2, 3, 37, 49, 50, 51, 120];

  for (const n of sizes) {
    it(`completes all ${n} rounds with allowSelfDraw=false and maintains invariants`, () => {
      const rng = new SeededRandomSource(1000 + n);
      const rules: SessionRules = {
        allowSelfDraw: false,
        showRemainingList: true,
        orderMode: 'random',
      };
      let session = confirmOrderReveal(createSession(
        {
          title: `测试-${n}`,
          mode: 'formal',
          rules,
          entries: makeSyntheticEntries(n),
          now: 1700000000000,
        },
        rng,
      ));

      const seenDrawers = new Set<string>();
      const seenGifts = new Set<string>();

      for (let round = 0; round < n; round += 1) {
        const beforeRemaining = session.gifts.filter((g) => !g.drawn).length;
        assert.equal(session.records.length + beforeRemaining, n);

        const { nextSession, record } = performDraw(session, rng);
        assert.notEqual(record.drawerId, record.donorId);
        assert.ok(!seenDrawers.has(record.drawerId));
        assert.ok(!seenGifts.has(record.giftId));
        seenDrawers.add(record.drawerId);
        seenGifts.add(record.giftId);

        const afterRemaining = nextSession.gifts.filter((g) => !g.drawn).length;
        assert.equal(nextSession.records.length + afterRemaining, n);
        assert.equal(nextSession.phase, 'sharing');

        session = advanceFromSharing(nextSession);
      }

      assert.equal(session.phase, 'summary');
      assert.equal(session.records.length, n);
      assert.equal(seenDrawers.size, n);
      assert.equal(seenGifts.size, n);
    });
  }

  it('handles 1 participant only when allowSelfDraw=true, rejects when false', () => {
    const rng = new SeededRandomSource(42);
    const single = makeSyntheticEntries(1);

    assert.throws(() => {
      createSession(
        {
          title: '单人回避',
          mode: 'formal',
          rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
          entries: single,
        },
        rng,
      );
    });

    const allowed = confirmOrderReveal(createSession(
      {
        title: '单人允许',
        mode: 'formal',
        rules: { allowSelfDraw: true, showRemainingList: true, orderMode: 'table' },
        entries: single,
      },
      rng,
    ));
    const { nextSession, record } = performDraw(allowed, rng);
    assert.equal(record.drawerId, record.donorId);
    assert.equal(advanceFromSharing(nextSession).phase, 'summary');
  });

  it('handles all identical gift names while preserving distinct donor identities', () => {
    const rng = new SeededRandomSource(999);
    const entries = makeSyntheticEntries(37, '保温杯');
    let session = confirmOrderReveal(createSession(
      {
        title: '同名礼物',
        mode: 'formal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'random' },
        entries,
      },
      rng,
    ));

    const giftIds = new Set<string>();
    for (let i = 0; i < 37; i += 1) {
      const { nextSession, record } = performDraw(session, rng);
      assert.equal(record.giftName, '保温杯');
      assert.notEqual(record.drawerId, record.donorId);
      assert.ok(!giftIds.has(record.giftId));
      giftIds.add(record.giftId);
      session = advanceFromSharing(nextSession);
    }
    assert.equal(giftIds.size, 37);
  });

  it('produces uniform distribution over valid 3-person derangements (2 valid cycles)', () => {
    const rng = new SeededRandomSource(2026);
    const entries = makeSyntheticEntries(3);
    const outcomes = new Map<string, number>();
    const trials = 1200;

    for (let t = 0; t < trials; t += 1) {
      let session = confirmOrderReveal(createSession(
        {
          title: '三人穷举',
          mode: 'formal',
          rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
          entries,
        },
        rng,
      ));
      const seq: string[] = [];
      for (let r = 0; r < 3; r += 1) {
        const { nextSession, record } = performDraw(session, rng);
        assert.notEqual(record.drawerId, record.donorId);
        seq.push(record.donorId);
        session = advanceFromSharing(nextSession);
      }
      const key = seq.join('->');
      outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
    }

    // Exactly 2 valid derangements for 3 people: p_2->p_3->p_1 and p_3->p_1->p_2
    assert.equal(outcomes.size, 2);
    const c1 = outcomes.get('p_2->p_3->p_1') ?? 0;
    const c2 = outcomes.get('p_3->p_1->p_2') ?? 0;
    assert.equal(c1 + c2, trials);
    // Statistical sanity bound around 50/50
    assert.ok(c1 > 500 && c1 < 700, `Expected balanced split, got ${c1}/${c2}`);
  });

  it('throws DrawInvariantError and never bypasses no-self-draw if retries exhaust', () => {
    // Pathological RNG that always leaves Fisher-Yates identity permutation
    const identityRng: RandomSource = {
      nextInt(maxExclusive: number) {
        return maxExclusive - 1;
      },
    };
    const drawers = [
      { id: 'p_1', name: '甲' },
      { id: 'p_2', name: '乙' },
      { id: 'p_3', name: '丙' },
    ];
    const gifts = [
      { id: 'g_1', name: '礼1', donorId: 'p_1', donorName: '甲', drawn: false },
      { id: 'g_2', name: '礼2', donorId: 'p_2', donorName: '乙', drawn: false },
      { id: 'g_3', name: '礼3', donorId: 'p_3', donorName: '丙', drawn: false },
    ];

    assert.throws(
      () => pickNextGift(drawers, gifts, false, identityRng, 10),
      (err: unknown) =>
        err instanceof DrawInvariantError && err.code === 'RETRY_EXHAUSTED',
    );
  });
});
