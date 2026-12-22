// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

export interface RandomSource {
  /**
   * Returns a uniformly distributed integer in [0, maxExclusive).
   */
  nextInt(maxExclusive: number): number;
}

/**
 * Unbiased cryptographic random integer generator using rejection sampling.
 */
export class CryptoRandomSource implements RandomSource {
  private readonly buffer = new Uint32Array(1);

  nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`maxExclusive must be a positive integer, got ${maxExclusive}`);
    }
    if (maxExclusive === 1) return 0;

    const maxUint32 = 0x1_0000_0000;
    const limit = maxUint32 - (maxUint32 % maxExclusive);
    let value = 0;
    do {
      crypto.getRandomValues(this.buffer);
      value = this.buffer[0] ?? 0;
    } while (value >= limit);
    return value % maxExclusive;
  }
}

/**
 * Deterministic Mulberry32 PRNG for reproducible unit tests.
 */
export class SeededRandomSource implements RandomSource {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  private nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`maxExclusive must be a positive integer, got ${maxExclusive}`);
    }
    if (maxExclusive === 1) return 0;

    const maxUint32 = 0x1_0000_0000;
    const limit = maxUint32 - (maxUint32 % maxExclusive);
    let value = 0;
    do {
      value = this.nextUint32();
    } while (value >= limit);
    return value % maxExclusive;
  }
}

/**
 * Returns a new uniformly shuffled array using Fisher-Yates.
 */
export function fisherYatesShuffle<T>(items: readonly T[], rng: RandomSource): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = rng.nextInt(i + 1);
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}
