// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

export interface Participant {
  readonly id: string;
  readonly name: string;
}

export interface GiftItem {
  readonly id: string;
  readonly name: string;
  readonly donorId: string;
  readonly donorName: string;
  readonly drawn: boolean;
}

export interface DrawRecord {
  readonly round: number; // 1-based round number
  readonly drawerId: string;
  readonly drawerName: string;
  readonly giftId: string;
  readonly giftName: string;
  readonly donorId: string;
  readonly donorName: string;
  readonly timestamp: number;
}

export type OrderMode = 'random' | 'table';
export type SessionMode = 'formal' | 'rehearsal';
export type SessionPhase = 'order_reveal' | 'ready' | 'sharing' | 'summary';

export interface SessionRules {
  readonly allowSelfDraw: boolean;
  readonly showRemainingList: boolean;
  readonly orderMode: OrderMode;
}

export interface EventSession {
  readonly sessionId: string;
  readonly version: number;
  readonly title: string;
  readonly mode: SessionMode;
  readonly rules: SessionRules;
  readonly participants: readonly Participant[];
  readonly gifts: readonly GiftItem[];
  readonly records: readonly DrawRecord[];
  readonly currentRoundIndex: number; // 0-based index into participants
  readonly phase: SessionPhase;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly exportedAt?: number;
  readonly presenterKeys: readonly string[];
}

export interface ImportedEntry {
  readonly rowNumber: number;
  readonly name: string;
  readonly giftName: string;
  readonly giftGraphemeCount: number;
  readonly nameGraphemeCount: number;
}

export interface ImportIssue {
  readonly rowNumber: number;
  readonly field: 'header' | 'name' | 'giftName' | 'file';
  readonly message: string;
}

export interface ImportResult {
  readonly entries: readonly ImportedEntry[];
  readonly errors: readonly ImportIssue[];
  readonly warnings: readonly ImportIssue[];
  readonly totalRows: number;
}

export interface GiftSummaryItem {
  readonly name: string;
  readonly count: number;
}

export interface PoolCounts {
  readonly totalRemaining: number;
  readonly inChamber: number;
  readonly pendingRefill: number;
  readonly capacity: number;
}

export interface DrawTransitionResult {
  readonly nextSession: EventSession;
  readonly record: DrawRecord;
}

export interface PlayModeSceneState {
  readonly remainingCount: number;
  readonly chamberCapacity: number;
  readonly interactive: boolean;
  readonly reducedMotion: boolean;
  readonly soundEnabled: boolean;
}

export interface LotteryPlayAdapter {
  mount(container: HTMLElement): void;
  syncState(state: PlayModeSceneState): void;
  playDrawAnimation(options: {
    readonly totalBeforeDraw: number;
    readonly totalAfterDraw: number;
    readonly reducedMotion: boolean;
  }): Promise<void>;
  setKnobEnabled(enabled: boolean): void;
  destroy(): void;
}

export const DEFAULT_CHAMBER_CAPACITY = 50;
export const MAX_GIFT_GRAPHEMES = 8;
export const RECOMMENDED_NAME_GRAPHEMES = 4;
export const DEFAULT_PRESENTER_KEYS: readonly string[] = [
  'PageDown',
  'ArrowRight',
  ' ',
  'Enter',
];
