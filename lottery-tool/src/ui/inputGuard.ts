// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

export type QuietPhase = 'ready' | 'waiting_release' | 'cooling_down';

export interface InputGuardOptions {
  readonly quietMs?: number;
  readonly getPresenterKeys: () => readonly string[];
  readonly isModalOpen: () => boolean;
  readonly isCaptureMode: () => boolean;
  readonly onPresenterKey: (key: string) => void;
  readonly onQuietChange?: (isReady: boolean) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

/**
 * Enforces anti-accidental-touch and presenter-remote safety rules:
 * - Tracks all active keys and pointers.
 * - After any screen transition, waits until ALL keys and pointers are released,
 *   followed by `quietMs` (default 600ms) of total input silence.
 * - Any input arriving during the quiet window is discarded (never queued)
 *   and resets the quiet timer.
 * - Ignores key repeat (`e.repeat`) and ignores keyboard input while typing
 *   in form fields or when a modal is open.
 */
export class InputGuard {
  private readonly quietMs: number;
  private readonly options: InputGuardOptions;

  private readonly pressedKeys = new Set<string>();
  private readonly activePointers = new Set<number>();
  private phase: QuietPhase = 'ready';
  private timerId: number | null = null;
  private destroyed = false;

  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private readonly onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);
  private readonly onPointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);
  private readonly onPointerUpBound = (e: PointerEvent) => this.handlePointerUp(e);
  private readonly onBlurBound = () => this.handleBlur();

  constructor(options: InputGuardOptions) {
    this.options = options;
    this.quietMs = options.quietMs ?? 600;

    window.addEventListener('keydown', this.onKeyDownBound, { capture: true });
    window.addEventListener('keyup', this.onKeyUpBound, { capture: true });
    window.addEventListener('pointerdown', this.onPointerDownBound, { capture: true });
    window.addEventListener('pointerup', this.onPointerUpBound, { capture: true });
    window.addEventListener('pointercancel', this.onPointerUpBound, { capture: true });
    window.addEventListener('blur', this.onBlurBound);
  }

  isQuietReady(): boolean {
    return this.phase === 'ready';
  }

  getPhase(): QuietPhase {
    return this.phase;
  }

  /**
   * Arms the post-transition quiet guard.
   * Must be called whenever switching screens (e.g. sharing -> ready).
   */
  armQuietPeriod(): void {
    this.clearTimer();
    this.phase =
      this.pressedKeys.size > 0 || this.activePointers.size > 0
        ? 'waiting_release'
        : 'cooling_down';
    this.options.onQuietChange?.(false);

    if (this.phase === 'cooling_down') {
      this.startQuietTimer();
    }
  }

  /**
   * Immediately sets guard to ready (used on initial setup load, not transitions).
   */
  resetToReady(): void {
    this.clearTimer();
    this.phase = 'ready';
    this.options.onQuietChange?.(true);
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimer();
    window.removeEventListener('keydown', this.onKeyDownBound, { capture: true });
    window.removeEventListener('keyup', this.onKeyUpBound, { capture: true });
    window.removeEventListener('pointerdown', this.onPointerDownBound, { capture: true });
    window.removeEventListener('pointerup', this.onPointerUpBound, { capture: true });
    window.removeEventListener('pointercancel', this.onPointerUpBound, { capture: true });
    window.removeEventListener('blur', this.onBlurBound);
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private startQuietTimer(): void {
    this.clearTimer();
    this.timerId = window.setTimeout(() => {
      if (this.destroyed) return;
      this.timerId = null;
      if (this.pressedKeys.size === 0 && this.activePointers.size === 0) {
        this.phase = 'ready';
        this.options.onQuietChange?.(true);
      } else {
        this.phase = 'waiting_release';
      }
    }, this.quietMs);
  }

  private checkReleaseAndStartTimer(): void {
    if (this.phase === 'waiting_release') {
      if (this.pressedKeys.size === 0 && this.activePointers.size === 0) {
        this.phase = 'cooling_down';
        this.startQuietTimer();
      }
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.pressedKeys.add(e.code || e.key);

    if (this.options.isCaptureMode()) {
      return;
    }

    if (this.phase !== 'ready') {
      // Discard input during cooldown and reset wait until all inputs release
      this.clearTimer();
      this.phase = 'waiting_release';
      return;
    }

    if (e.repeat) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }
    if (this.options.isModalOpen() || isEditableElement(e.target)) {
      return;
    }

    const keys = this.options.getPresenterKeys();
    const matched = keys.includes(e.key) || keys.includes(e.code);
    if (matched) {
      // Prevent space/enter from double-firing a focused button
      e.preventDefault();
      this.options.onPresenterKey(e.key);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.pressedKeys.delete(e.code || e.key);
    this.checkReleaseAndStartTimer();
  }

  private handlePointerDown(e: PointerEvent): void {
    this.activePointers.add(e.pointerId);
    if (this.phase !== 'ready') {
      this.clearTimer();
      this.phase = 'waiting_release';
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    this.checkReleaseAndStartTimer();
  }

  private handleBlur(): void {
    this.pressedKeys.clear();
    this.activePointers.clear();
    this.checkReleaseAndStartTimer();
  }
}
