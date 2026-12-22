// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { CAPSULE_PALETTES } from '../scene/machineCalibration';

const STORAGE_PREFIX = 'aioz-gift-lottery-appearance:';
const memoryFallback = new Map<string, number>();

function makeKey(sessionId: string, round: number): string {
  return `${STORAGE_PREFIX}${sessionId}:${round}`;
}

function normalizeColorIndex(value: number): number {
  const len = CAPSULE_PALETTES.length;
  const n = Math.floor(value);
  return ((n % len) + len) % len;
}

/**
 * Deterministic fallback color for legacy sessions or mid-draw reloads
 * before a visual capsule color was recorded.
 */
export function getFallbackRoundColor(round: number): number {
  return normalizeColorIndex(Math.max(0, round - 1));
}

/**
 * Stores the visual capsule colorIndex for a specific sessionId + round.
 * Completely isolated from IndexedDB session versioning and BroadcastChannel
 * so writing appearance metadata never causes tab conflicts or alters CSV/QR data.
 */
export function saveRoundColor(
  sessionId: string,
  round: number,
  colorIndex: number,
): void {
  const key = makeKey(sessionId, round);
  const normalized = normalizeColorIndex(colorIndex);
  memoryFallback.set(key, normalized);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, String(normalized));
    }
  } catch {
    // Ignore storage quota/privacy mode failures; appearance never blocks drawing
  }
}

export function loadRoundColor(
  sessionId: string,
  round: number,
): number | null {
  const key = makeKey(sessionId, round);
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          return normalizeColorIndex(parsed);
        }
      }
    }
  } catch {
    // Fall back to memory map
  }
  const mem = memoryFallback.get(key);
  return mem !== undefined ? mem : null;
}

export function resolveRoundColor(sessionId: string, round: number): number {
  return loadRoundColor(sessionId, round) ?? getFallbackRoundColor(round);
}

export function clearSessionColors(sessionId: string): void {
  const prefix = `${STORAGE_PREFIX}${sessionId}:`;
  for (const key of Array.from(memoryFallback.keys())) {
    if (key.startsWith(prefix)) {
      memoryFallback.delete(key);
    }
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith(prefix)) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage failures during cleanup
  }
}
