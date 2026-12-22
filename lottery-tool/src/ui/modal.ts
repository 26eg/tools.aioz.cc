// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { el } from './dom';

export interface ModalAction {
  readonly label: string;
  readonly variant?: 'primary' | 'secondary' | 'danger';
  readonly onClick: () => void;
}

export interface ModalOptions {
  readonly title: string;
  readonly message: string;
  readonly actions: readonly ModalAction[];
}

export class ModalManager {
  private overlay: HTMLElement | null = null;
  private onStateChange?: (open: boolean) => void;

  constructor(onStateChange?: (open: boolean) => void) {
    this.onStateChange = onStateChange;
  }

  isOpen(): boolean {
    return this.overlay !== null;
  }

  close(): void {
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
      this.onStateChange?.(false);
    }
  }

  show(options: ModalOptions): void {
    this.close();

    const btnRow = el('div', { className: 'modal-actions' });
    for (const action of options.actions) {
      const btn = el('button', {
        className: `modal-btn modal-btn-${action.variant ?? 'secondary'}`,
        text: action.label,
        attrs: { type: 'button' },
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.close();
        action.onClick();
      });
      btnRow.appendChild(btn);
    }

    const dialog = el('div', {
      className: 'modal-dialog',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': options.title,
      },
      children: [
        el('h3', { className: 'modal-title', text: options.title }),
        el('p', { className: 'modal-message', text: options.message }),
        btnRow,
      ],
    });

    const overlay = el('div', {
      className: 'modal-overlay',
      children: [dialog],
    });

    overlay.addEventListener('pointerdown', (e) => e.stopPropagation());
    overlay.addEventListener('click', (e) => e.stopPropagation());

    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.onStateChange?.(true);

    const firstBtn = btnRow.querySelector('button');
    firstBtn?.focus();
  }
}
