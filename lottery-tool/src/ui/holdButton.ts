// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

const SVG_NS = 'http://www.w3.org/2000/svg';
export const HOLD_DURATION_MS = 300;

export interface HoldButtonController {
  readonly element: HTMLButtonElement;
  setLabel(label: string): void;
  setDisabled(disabled: boolean): void;
  cancel(): void;
  destroy(): void;
}

/**
 * Creates a "长按进入下一位" pill button with a smooth circular progress ring.
 * Releasing early, leaving the button, pointercancel, or window blur cancels immediately.
 */
export function createHoldButton(
  initialLabel: string,
  onComplete: () => void,
): HoldButtonController {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hold-next-btn';
  button.setAttribute('aria-label', initialLabel);

  const ringWrap = document.createElement('span');
  ringWrap.className = 'hold-ring-wrap';
  ringWrap.setAttribute('aria-hidden', 'true');

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('class', 'hold-ring-svg');

  const radius = 14;
  const circumference = 2 * Math.PI * radius;

  const track = document.createElementNS(SVG_NS, 'circle');
  track.setAttribute('cx', '18');
  track.setAttribute('cy', '18');
  track.setAttribute('r', String(radius));
  track.setAttribute('class', 'hold-ring-track');

  const progress = document.createElementNS(SVG_NS, 'circle');
  progress.setAttribute('cx', '18');
  progress.setAttribute('cy', '18');
  progress.setAttribute('r', String(radius));
  progress.setAttribute('class', 'hold-ring-progress');
  progress.style.strokeDasharray = `${circumference}`;
  progress.style.strokeDashoffset = `${circumference}`;

  svg.appendChild(track);
  svg.appendChild(progress);
  ringWrap.appendChild(svg);

  const labelSpan = document.createElement('span');
  labelSpan.className = 'hold-next-label';
  labelSpan.textContent = initialLabel;

  button.appendChild(ringWrap);
  button.appendChild(labelSpan);

  let activePointerId: number | null = null;
  let startTime = 0;
  let rafId = 0;
  let disabled = false;

  const setProgress = (ratio: number) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    progress.style.strokeDashoffset = `${circumference * (1 - clamped)}`;
  };

  const cancel = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    activePointerId = null;
    button.classList.remove('is-holding');
    setProgress(0);
  };

  const step = (now: number) => {
    if (activePointerId === null || disabled) {
      cancel();
      return;
    }
    const elapsed = now - startTime;
    const ratio = elapsed / HOLD_DURATION_MS;
    setProgress(ratio);
    if (elapsed >= HOLD_DURATION_MS) {
      cancel();
      onComplete();
      return;
    }
    rafId = requestAnimationFrame(step);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (disabled) return;
    if (activePointerId !== null) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    e.preventDefault();
    e.stopPropagation();
    activePointerId = e.pointerId;
    startTime = performance.now();
    button.classList.add('is-holding');
    try {
      button.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
    rafId = requestAnimationFrame(step);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (activePointerId !== e.pointerId) return;
    const rect = button.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left - 8 &&
      e.clientX <= rect.right + 8 &&
      e.clientY >= rect.top - 8 &&
      e.clientY <= rect.bottom + 8;
    if (!inside) {
      cancel();
    }
  };

  const onPointerEnd = (e: PointerEvent) => {
    if (activePointerId !== e.pointerId) return;
    cancel();
  };

  const onBlur = () => cancel();

  // Prevent normal click/Enter from bypassing hold duration on pointer button
  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  button.addEventListener('pointerdown', onPointerDown);
  button.addEventListener('pointermove', onPointerMove);
  button.addEventListener('pointerup', onPointerEnd);
  button.addEventListener('pointerleave', onPointerEnd);
  button.addEventListener('pointercancel', onPointerEnd);
  button.addEventListener('click', onClick);
  window.addEventListener('blur', onBlur);

  return {
    element: button,
    setLabel(label: string) {
      labelSpan.textContent = label;
      button.setAttribute('aria-label', label);
    },
    setDisabled(nextDisabled: boolean) {
      disabled = nextDisabled;
      button.disabled = nextDisabled;
      if (nextDisabled) cancel();
    },
    cancel,
    destroy() {
      cancel();
      button.removeEventListener('pointerdown', onPointerDown);
      button.removeEventListener('pointermove', onPointerMove);
      button.removeEventListener('pointerup', onPointerEnd);
      button.removeEventListener('pointerleave', onPointerEnd);
      button.removeEventListener('pointercancel', onPointerEnd);
      button.removeEventListener('click', onClick);
      window.removeEventListener('blur', onBlur);
    },
  };
}
