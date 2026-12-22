// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { fisherYatesShuffle, type RandomSource } from './random';
import type { GiftItem, Participant } from './types';

export class DrawInvariantError extends Error {
  readonly code:
    | 'NO_REMAINING_GIFTS'
    | 'COUNT_MISMATCH'
    | 'NO_VALID_ASSIGNMENT'
    | 'RETRY_EXHAUSTED';

  constructor(
    code:
      | 'NO_REMAINING_GIFTS'
      | 'COUNT_MISMATCH'
      | 'NO_VALID_ASSIGNMENT'
      | 'RETRY_EXHAUSTED',
    message: string,
  ) {
    super(message);
    this.name = 'DrawInvariantError';
    this.code = code;
  }
}

export const DEFAULT_MAX_DERANGEMENT_ATTEMPTS = 256;

/**
 * Checks whether a valid bijection exists between remaining drawers and remaining gifts
 * such that no drawer receives a gift they donated.
 */
export function hasValidCompletion(
  remainingDrawers: readonly Participant[],
  remainingGifts: readonly GiftItem[],
): boolean {
  const n = remainingDrawers.length;
  if (n !== remainingGifts.length) return false;
  if (n === 0) return true;
  if (n === 1) {
    return remainingGifts[0]!.donorId !== remainingDrawers[0]!.id;
  }
  // Each participant brings at most 1 gift, so every drawer forbids at most 1 distinct gift.
  // Verify no drawer is forbidden from all remaining gifts (defensive check for malformed pools).
  for (const drawer of remainingDrawers) {
    let allowedCount = 0;
    for (const gift of remainingGifts) {
      if (gift.donorId !== drawer.id) {
        allowedCount += 1;
        break;
      }
    }
    if (allowedCount === 0) return false;
  }
  return true;
}

/**
 * Picks the gift for remainingDrawers[0] in real time.
 *
 * - When allowSelfDraw is true: picks uniformly from remainingGifts.
 * - When allowSelfDraw is false: samples a uniformly random valid complete
 *   assignment over all remaining drawers and remaining gifts via rejection
 *   sampling, then returns ONLY the gift assigned to remainingDrawers[0].
 *   This guarantees:
 *     1. Every subsequent participant can still finish without self-draw.
 *     2. Every valid complete assignment is equally likely.
 *     3. Future rounds remain undecided until triggered.
 *   Never bypasses the no-self-draw rule; throws DrawInvariantError if
 *   impossible or if retry budget is exhausted.
 */
export function pickNextGift(
  remainingDrawers: readonly Participant[],
  remainingGifts: readonly GiftItem[],
  allowSelfDraw: boolean,
  rng: RandomSource,
  maxAttempts: number = DEFAULT_MAX_DERANGEMENT_ATTEMPTS,
): GiftItem {
  if (remainingDrawers.length === 0 || remainingGifts.length === 0) {
    throw new DrawInvariantError('NO_REMAINING_GIFTS', '没有剩余可抽取的礼物。');
  }
  if (remainingDrawers.length !== remainingGifts.length) {
    throw new DrawInvariantError(
      'COUNT_MISMATCH',
      `剩余抽奖人数 (${remainingDrawers.length}) 与剩余礼物份数 (${remainingGifts.length}) 不一致。`,
    );
  }

  if (allowSelfDraw) {
    const idx = rng.nextInt(remainingGifts.length);
    return remainingGifts[idx]!;
  }

  if (!hasValidCompletion(remainingDrawers, remainingGifts)) {
    throw new DrawInvariantError(
      'NO_VALID_ASSIGNMENT',
      '当前剩余名单无法满足“不抽到自己礼物”的完整分配，已暂停抽取。',
    );
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const candidate = fisherYatesShuffle(remainingGifts, rng);
    let valid = true;
    for (let i = 0; i < remainingDrawers.length; i += 1) {
      if (candidate[i]!.donorId === remainingDrawers[i]!.id) {
        valid = false;
        break;
      }
    }
    if (valid) {
      return candidate[0]!;
    }
  }

  throw new DrawInvariantError(
    'RETRY_EXHAUSTED',
    `在 ${maxAttempts} 次随机尝试内未能生成合规分配，已暂停以保护回避规则。`,
  );
}
