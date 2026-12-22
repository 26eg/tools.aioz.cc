// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { DrawInvariantError, hasValidCompletion, pickNextGift } from './derangement';
import { fisherYatesShuffle, type RandomSource } from './random';
import {
  DEFAULT_CHAMBER_CAPACITY,
  DEFAULT_PRESENTER_KEYS,
  type DrawRecord,
  type DrawTransitionResult,
  type EventSession,
  type GiftItem,
  type GiftSummaryItem,
  type ImportedEntry,
  type Participant,
  type PoolCounts,
  type SessionMode,
  type SessionRules,
} from './types';

export interface CreateSessionInput {
  readonly title: string;
  readonly mode: SessionMode;
  readonly rules: SessionRules;
  readonly entries: readonly ImportedEntry[];
  readonly presenterKeys?: readonly string[];
  readonly sessionId?: string;
  readonly now?: number;
}

export interface StartCheckResult {
  readonly ok: boolean;
  readonly reason?: string;
}

export function validateStartable(
  entries: readonly ImportedEntry[],
  rules: SessionRules,
): StartCheckResult {
  if (entries.length === 0) {
    return { ok: false, reason: '请先导入有效名单或使用 20 人演练数据。' };
  }
  const seenNames = new Set<string>();
  for (const entry of entries) {
    if (seenNames.has(entry.name)) {
      return {
        ok: false,
        reason: `存在重名「${entry.name}」，请加部门或昵称区分后再开场。`,
      };
    }
    seenNames.add(entry.name);
  }
  if (!rules.allowSelfDraw && entries.length < 2) {
    return {
      ok: false,
      reason: '关闭“允许抽到自己的礼物”时，至少需要 2 位参加者才能完成分配。',
    };
  }
  return { ok: true };
}

function generateSessionId(now: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${now}_${Math.floor(Math.random() * 1e9)}`;
}

export function createSession(
  input: CreateSessionInput,
  rng: RandomSource,
): EventSession {
  const check = validateStartable(input.entries, input.rules);
  if (!check.ok) {
    throw new Error(check.reason ?? '无法创建活动场次。');
  }

  const now = input.now ?? Date.now();
  const baseParticipants: Participant[] = input.entries.map((entry, idx) => ({
    id: `p_${idx + 1}`,
    name: entry.name,
  }));

  const gifts: GiftItem[] = input.entries.map((entry, idx) => ({
    id: `g_${idx + 1}`,
    name: entry.giftName,
    donorId: `p_${idx + 1}`,
    donorName: entry.name,
    drawn: false,
  }));

  const orderedParticipants =
    input.rules.orderMode === 'random'
      ? fisherYatesShuffle(baseParticipants, rng)
      : baseParticipants;

  if (!input.rules.allowSelfDraw && !hasValidCompletion(orderedParticipants, gifts)) {
    throw new DrawInvariantError(
      'NO_VALID_ASSIGNMENT',
      '当前名单无法满足回避自己礼物的完整分配。',
    );
  }

  const cleanTitle = input.title.trim() || '礼物交换';
  const presenterKeys =
    input.presenterKeys && input.presenterKeys.length > 0
      ? [...input.presenterKeys]
      : [...DEFAULT_PRESENTER_KEYS];

  return {
    sessionId: input.sessionId ?? generateSessionId(now),
    version: 1,
    title: cleanTitle,
    mode: input.mode,
    rules: { ...input.rules },
    participants: orderedParticipants,
    gifts,
    records: [],
    currentRoundIndex: 0,
    phase: 'order_reveal',
    createdAt: now,
    updatedAt: now,
    presenterKeys,
  };
}

/**
 * Confirms the generated participant order and moves to Round 1 ready screen.
 */
export function confirmOrderReveal(
  session: EventSession,
  now: number = Date.now(),
): EventSession {
  if (session.phase !== 'order_reveal') {
    throw new Error(`当前阶段为 ${session.phase}，不可从顺序公示页开始抽奖。`);
  }
  return {
    ...session,
    version: session.version + 1,
    phase: 'ready',
    updatedAt: now,
  };
}

/**
 * Executes a single round draw and returns the locked nextSession (phase = 'sharing').
 * The caller MUST persist nextSession atomically before revealing/animating the draw.
 */
export function performDraw(
  session: EventSession,
  rng: RandomSource,
  now: number = Date.now(),
  maxAttempts?: number,
): DrawTransitionResult {
  if (session.phase !== 'ready') {
    throw new Error(`当前阶段为 ${session.phase}，不可执行抽奖。`);
  }
  const remainingDrawers = session.participants.slice(session.currentRoundIndex);
  const remainingGifts = session.gifts.filter((g) => !g.drawn);

  const chosenGift = pickNextGift(
    remainingDrawers,
    remainingGifts,
    session.rules.allowSelfDraw,
    rng,
    maxAttempts,
  );

  const currentDrawer = remainingDrawers[0]!;
  const record: DrawRecord = {
    round: session.currentRoundIndex + 1,
    drawerId: currentDrawer.id,
    drawerName: currentDrawer.name,
    giftId: chosenGift.id,
    giftName: chosenGift.name,
    donorId: chosenGift.donorId,
    donorName: chosenGift.donorName,
    timestamp: now,
  };

  const nextGifts = session.gifts.map((g) =>
    g.id === chosenGift.id ? { ...g, drawn: true } : g,
  );

  const nextSession: EventSession = {
    ...session,
    version: session.version + 1,
    gifts: nextGifts,
    records: [...session.records, record],
    phase: 'sharing',
    updatedAt: now,
  };

  return { nextSession, record };
}

/**
 * Advances from the sharing screen to either the next participant's ready screen
 * or the final summary screen after the last participant finishes sharing.
 */
export function advanceFromSharing(
  session: EventSession,
  now: number = Date.now(),
): EventSession {
  if (session.phase !== 'sharing') {
    throw new Error(`当前阶段为 ${session.phase}，不可进入下一位。`);
  }
  const nextIndex = session.currentRoundIndex + 1;
  if (nextIndex < session.participants.length) {
    return {
      ...session,
      version: session.version + 1,
      currentRoundIndex: nextIndex,
      phase: 'ready',
      updatedAt: now,
    };
  }
  return {
    ...session,
    version: session.version + 1,
    phase: 'summary',
    updatedAt: now,
  };
}

export function markSessionExported(
  session: EventSession,
  now: number = Date.now(),
): EventSession {
  return {
    ...session,
    version: session.version + 1,
    exportedAt: now,
    updatedAt: now,
  };
}

/**
 * Completes all remaining rounds of a rehearsal session immediately using the
 * exact same real-time draw rules and invariants, returning phase = 'summary'.
 * Strictly rejected for formal sessions.
 */
export function completeRehearsalInstantly(
  session: EventSession,
  rng: RandomSource,
  now: number = Date.now(),
): EventSession {
  if (session.mode !== 'rehearsal') {
    throw new Error('仅演练模式支持一键得出结果。');
  }
  let cur = session;
  if (cur.phase === 'order_reveal') {
    cur = confirmOrderReveal(cur, now);
  } else if (cur.phase === 'sharing') {
    cur = advanceFromSharing(cur, now);
  }
  while (cur.phase === 'ready') {
    const { nextSession } = performDraw(cur, rng, now);
    cur = advanceFromSharing(nextSession, now);
  }
  return cur;
}

export function getCurrentDrawer(session: EventSession): Participant | null {
  return session.participants[session.currentRoundIndex] ?? null;
}

export function getNextDrawer(session: EventSession): Participant | null {
  return session.participants[session.currentRoundIndex + 1] ?? null;
}

export function getLatestRecord(session: EventSession): DrawRecord | null {
  if (session.records.length === 0) return null;
  return session.records[session.records.length - 1] ?? null;
}

export function getRemainingGiftSummary(
  gifts: readonly GiftItem[],
): GiftSummaryItem[] {
  const counts = new Map<string, number>();
  for (const gift of gifts) {
    if (gift.drawn) continue;
    counts.set(gift.name, (counts.get(gift.name) ?? 0) + 1);
  }
  const summary: GiftSummaryItem[] = [];
  for (const [name, count] of counts.entries()) {
    if (count > 0) {
      summary.push({ name, count });
    }
  }
  return summary;
}

export function getPoolCounts(
  gifts: readonly GiftItem[],
  capacity: number = DEFAULT_CHAMBER_CAPACITY,
): PoolCounts {
  let totalRemaining = 0;
  for (const g of gifts) {
    if (!g.drawn) totalRemaining += 1;
  }
  const inChamber = Math.min(totalRemaining, capacity);
  const pendingRefill = Math.max(0, totalRemaining - capacity);
  return {
    totalRemaining,
    inChamber,
    pendingRefill,
    capacity,
  };
}
