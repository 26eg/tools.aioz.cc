// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SeededRandomSource } from '../../src/core/random';
import { buildRehearsalEntries } from '../../src/core/rehearsal';
import {
  advanceFromSharing,
  completeRehearsalInstantly,
  confirmOrderReveal,
  createSession,
  getPoolCounts,
  getRemainingGiftSummary,
  performDraw,
} from '../../src/core/session';
import { MemorySessionStorage, StorageError } from '../../src/storage/idb';

describe('Session state, pool counts, and atomic storage transitions', () => {
  it('uses 20 rehearsal entries, starts in order_reveal, and transitions to ready', () => {
    const rng = new SeededRandomSource(7);
    const entries = buildRehearsalEntries();
    assert.equal(entries.length, 20);
    const initial = createSession(
      {
        title: '演练场',
        mode: 'rehearsal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
        entries,
      },
      rng,
    );
    assert.equal(initial.phase, 'order_reveal');

    let session = confirmOrderReveal(initial);
    assert.equal(session.phase, 'ready');
    assert.equal(session.version, initial.version + 1);

    const before = getRemainingGiftSummary(session.gifts);
    const thermosBefore = before.find((x) => x.name === '保温杯');
    assert.equal(thermosBefore?.count, 2);

    // Draw all 20 gifts and verify summary reaches empty
    for (let i = 0; i < 20; i += 1) {
      const { nextSession } = performDraw(session, rng);
      session = advanceFromSharing(nextSession);
    }
    assert.equal(getRemainingGiftSummary(session.gifts).length, 0);
  });

  it('computes chamber capacity and pending refill accurately for 120 gifts', () => {
    const gifts = Array.from({ length: 120 }, (_, i) => ({
      id: `g_${i + 1}`,
      name: `礼物${i + 1}`,
      donorId: `p_${i + 1}`,
      donorName: `成员${i + 1}`,
      drawn: false,
    }));

    assert.deepEqual(getPoolCounts(gifts, 50), {
      totalRemaining: 120,
      inChamber: 50,
      pendingRefill: 70,
      capacity: 50,
    });

    // Mark 70 drawn -> remaining 50 -> pendingRefill 0
    for (let i = 0; i < 70; i += 1) {
      gifts[i] = { ...gifts[i]!, drawn: true };
    }
    assert.deepEqual(getPoolCounts(gifts, 50), {
      totalRemaining: 50,
      inChamber: 50,
      pendingRefill: 0,
      capacity: 50,
    });

    // Mark 1 more drawn -> remaining 49 -> chamber drops to 49
    gifts[70] = { ...gifts[70]!, drawn: true };
    assert.deepEqual(getPoolCounts(gifts, 50), {
      totalRemaining: 49,
      inChamber: 49,
      pendingRefill: 0,
      capacity: 50,
    });
  });

  it('rejects duplicate round commits and stale tab versions atomically', async () => {
    const storage = new MemorySessionStorage();
    const rng = new SeededRandomSource(123);
    const session = confirmOrderReveal(createSession(
      {
        title: '正式场',
        mode: 'formal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
        entries: buildRehearsalEntries().slice(0, 5),
      },
      rng,
    ));
    await storage.saveNewActive(session);

    const drawA = performDraw(session, new SeededRandomSource(1));
    const drawB = performDraw(session, new SeededRandomSource(2));

    // First commit succeeds
    await storage.commitTransition(
      session.sessionId,
      session.version,
      session.currentRoundIndex,
      drawA.nextSession,
    );

    // Second commit from stale version/tab fails with CONFLICT
    await assert.rejects(
      () =>
        storage.commitTransition(
          session.sessionId,
          session.version,
          session.currentRoundIndex,
          drawB.nextSession,
        ),
      (err: unknown) => err instanceof StorageError && err.code === 'CONFLICT',
    );

    // Reloaded state matches drawA locked in sharing phase
    const loaded = await storage.loadActive();
    assert.ok(loaded);
    assert.equal(loaded.phase, 'sharing');
    assert.equal(loaded.records.length, 1);
    assert.equal(loaded.records[0]!.giftId, drawA.record.giftId);
  });

  it('replaces active session atomically only when sessionId and version match', async () => {
    const storage = new MemorySessionStorage();
    const rng = new SeededRandomSource(321);
    const oldSession = createSession(
      {
        title: '旧场次',
        mode: 'formal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
        entries: buildRehearsalEntries().slice(0, 4),
      },
      rng,
    );
    await storage.saveNewActive(oldSession);

    const newSession = createSession(
      {
        title: '新场次',
        mode: 'formal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
        entries: buildRehearsalEntries().slice(0, 3),
      },
      rng,
    );

    // Reject stale version
    await assert.rejects(
      () => storage.replaceActive(oldSession.sessionId, oldSession.version + 99, newSession),
      (err: unknown) => err instanceof StorageError && err.code === 'CONFLICT',
    );
    // Reject mismatched sessionId
    await assert.rejects(
      () => storage.replaceActive('wrong-id', oldSession.version, newSession),
      (err: unknown) => err instanceof StorageError && err.code === 'CONFLICT',
    );

    // Succeed with matching sessionId and version
    await storage.replaceActive(oldSession.sessionId, oldSession.version, newSession);
    const loaded = await storage.loadActive();
    assert.ok(loaded);
    assert.equal(loaded.sessionId, newSession.sessionId);
    assert.equal(loaded.title, '新场次');
    assert.equal(loaded.participants.length, 3);
  });

  it('blocks clearActive when expected sessionId or version is stale', async () => {
    const storage = new MemorySessionStorage();
    const rng = new SeededRandomSource(654);
    const session = createSession(
      {
        title: '待清除场次',
        mode: 'formal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
        entries: buildRehearsalEntries().slice(0, 3),
      },
      rng,
    );
    await storage.saveNewActive(session);

    await assert.rejects(
      () => storage.clearActive(session.sessionId, session.version + 1),
      (err: unknown) => err instanceof StorageError && err.code === 'CONFLICT',
    );
    assert.ok(await storage.loadActive());

    await assert.rejects(
      () => storage.clearActive('other-session', session.version),
      (err: unknown) => err instanceof StorageError && err.code === 'CONFLICT',
    );
    assert.ok(await storage.loadActive());

    await storage.clearActive(session.sessionId, session.version);
    assert.equal(await storage.loadActive(), null);
  });

  it('completeRehearsalInstantly finishes all 20 rounds and rejects formal mode', () => {
    const rng = new SeededRandomSource(888);
    const rehearsal = createSession(
      {
        title: '快速演练',
        mode: 'rehearsal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'random' },
        entries: buildRehearsalEntries(),
      },
      rng,
    );
    const done = completeRehearsalInstantly(rehearsal, rng);
    assert.equal(done.phase, 'summary');
    assert.equal(done.records.length, 20);
    for (const rec of done.records) {
      assert.notEqual(rec.drawerId, rec.donorId);
    }

    const readyStart = confirmOrderReveal(rehearsal);
    const doneFromReady = completeRehearsalInstantly(readyStart, rng);
    assert.equal(doneFromReady.phase, 'summary');
    assert.equal(doneFromReady.records.length, 20);

    const formal = createSession(
      {
        title: '正式场',
        mode: 'formal',
        rules: { allowSelfDraw: false, showRemainingList: true, orderMode: 'table' },
        entries: buildRehearsalEntries().slice(0, 3),
      },
      rng,
    );
    assert.throws(() => completeRehearsalInstantly(formal, rng));
  });
});
