// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import type { GiftSummaryItem, PoolCounts } from '../core/types';
import { clearChildren, el } from './dom';

const ITEMS_PER_PAGE = 8;

export class GiftListPanel {
  readonly element: HTMLElement;
  private readonly countBadge: HTMLElement;
  private readonly poolSubline: HTMLElement;
  private readonly listBody: HTMLElement;
  private readonly paginationBar: HTMLElement;

  private items: readonly GiftSummaryItem[] = [];
  private showList = true;
  private currentPage = 0;

  constructor() {
    this.countBadge = el('span', { className: 'gift-card-count', text: '0 份' });
    this.poolSubline = el('div', { className: 'gift-pool-subline' });
    this.listBody = el('div', { className: 'gift-list-body' });
    this.paginationBar = el('div', {
      className: 'gift-pagination',
      attrs: { role: 'navigation', 'aria-label': '剩余礼物分页' },
    });

    const header = el('div', {
      className: 'gift-card-header',
      children: [
        el('h2', { className: 'gift-card-title', text: '剩余礼物' }),
        this.countBadge,
      ],
    });

    this.element = el('aside', {
      className: 'gift-list-card',
      attrs: { 'aria-label': '剩余礼物清单' },
      children: [header, this.poolSubline, this.listBody, this.paginationBar],
    });

    // Prevent clicks/taps inside the gift list from bubbling to stage handlers
    this.element.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.element.addEventListener('click', (e) => e.stopPropagation());
  }

  update(options: {
    readonly summary: readonly GiftSummaryItem[];
    readonly poolCounts: PoolCounts;
    readonly showRemainingList: boolean;
    readonly reducedMotion: boolean;
  }): void {
    this.items = options.summary;
    this.showList = options.showRemainingList;

    this.countBadge.textContent = `${options.poolCounts.totalRemaining} 份`;

    if (options.poolCounts.pendingRefill > 0) {
      this.poolSubline.hidden = false;
      this.poolSubline.textContent = `舱内 ${options.poolCounts.inChamber} · 待补入 ${options.poolCounts.pendingRefill}`;
    } else {
      this.poolSubline.hidden = true;
      this.poolSubline.textContent = '';
    }

    const totalPages = this.getTotalPages();
    if (this.currentPage >= totalPages) {
      this.currentPage = Math.max(0, totalPages - 1);
    }

    this.renderPage();
  }

  destroy(): void {
    // Pure click pagination; no timers to clean up
  }

  private getTotalPages(): number {
    if (!this.showList || this.items.length === 0) return 0;
    return Math.ceil(this.items.length / ITEMS_PER_PAGE);
  }

  private renderPage(): void {
    clearChildren(this.listBody);
    clearChildren(this.paginationBar);

    if (!this.showList) {
      this.paginationBar.hidden = true;
      this.listBody.appendChild(
        el('div', {
          className: 'gift-list-hidden-note',
          children: [
            el('p', { className: 'hidden-title', text: '礼物明细已隐藏' }),
            el('p', {
              className: 'hidden-sub',
              text: '每份惊喜将在扭蛋开启时揭晓',
            }),
          ],
        }),
      );
      return;
    }

    if (this.items.length === 0) {
      this.paginationBar.hidden = true;
      this.listBody.appendChild(
        el('div', {
          className: 'gift-list-hidden-note',
          children: [el('p', { className: 'hidden-title', text: '礼物已全部抽完' })],
        }),
      );
      return;
    }

    const totalPages = this.getTotalPages();
    const start = this.currentPage * ITEMS_PER_PAGE;
    const pageItems = this.items.slice(start, start + ITEMS_PER_PAGE);

    const listEl = el('ul', { className: 'gift-items-ul' });
    for (const item of pageItems) {
      const li = el('li', {
        className: 'gift-item-row',
        children: [
          el('span', { className: 'gift-item-name', text: item.name }),
          el('span', { className: 'gift-item-qty', text: `× ${item.count}` }),
        ],
      });
      listEl.appendChild(li);
    }
    this.listBody.appendChild(listEl);

    if (totalPages <= 1) {
      this.paginationBar.hidden = true;
      return;
    }

    this.paginationBar.hidden = false;
    this.paginationBar.appendChild(
      el('span', {
        className: 'gift-page-indicator',
        text: `${this.currentPage + 1} / ${totalPages}`,
        attrs: { 'data-testid': 'gift-page-indicator' },
      }),
    );

    const dotsWrap = el('div', { className: 'gift-page-dots' });
    for (let i = 0; i < totalPages; i += 1) {
      const pageIdx = i;
      const dotBtn = el('button', {
        className: `gift-page-dot${pageIdx === this.currentPage ? ' is-active' : ''}`,
        attrs: {
          type: 'button',
          'aria-label': `查看第 ${pageIdx + 1} 页礼物`,
          'aria-current': pageIdx === this.currentPage ? 'page' : 'false',
        },
        children: [el('span', { className: 'gift-page-dot-inner' })],
      });
      dotBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.currentPage === pageIdx) return;
        this.currentPage = pageIdx;
        this.renderPage();
      });
      dotsWrap.appendChild(dotBtn);
    }
    this.paginationBar.appendChild(dotsWrap);
  }
}
