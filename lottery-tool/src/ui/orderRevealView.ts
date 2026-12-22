// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import type { EventSession } from '../core/types';
import { clearChildren, el } from './dom';
import { createBowSvg } from './svgAssets';

export interface OrderRevealViewCallbacks {
  readonly onConfirmStart: () => void;
  readonly onBackToSetup: () => void;
  readonly onInstantFinishRehearsal?: () => void;
}

const SHUFFLE_DURATION_MS = 1500;
const SHUFFLE_STEP_MS = 85;

export class OrderRevealView {
  readonly element: HTMLElement;
  private readonly session: EventSession;
  private readonly callbacks: OrderRevealViewCallbacks;
  private readonly statusPillEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly gridEl: HTMLElement;
  private readonly confirmBtn: HTMLButtonElement;

  private shuffleIntervalId: number | null = null;
  private shuffleFinishTimerId: number | null = null;
  private ready = false;

  constructor(
    session: EventSession,
    reducedMotion: boolean,
    callbacks: OrderRevealViewCallbacks,
  ) {
    this.session = session;
    this.callbacks = callbacks;

    const isRehearsal = session.mode === 'rehearsal';
    const isRandom = session.rules.orderMode === 'random';
    const shouldAnimate = isRandom && !reducedMotion && session.participants.length > 1;
    const total = session.participants.length;

    const rehearsalBadge = isRehearsal
      ? el('span', {
          className: 'stage-rehearsal-badge',
          text: '演练模式 · 不计入正式记录',
          attrs: { 'data-testid': 'rehearsal-badge' },
        })
      : null;

    this.statusPillEl = el('div', {
      className: 'order-status-pill',
      text: shouldAnimate
        ? '正在随机排列顺序…'
        : isRandom
          ? `随机出场顺序已生成 · 共 ${total} 位`
          : `按表格顺序就绪 · 共 ${total} 位`,
    });

    this.subtitleEl = el('p', {
      className: 'order-subtitle',
      text: shouldAnimate
        ? '请稍候，即将揭晓本场抽奖出场顺序'
        : '每位参加者仅在自己上台时实时抽取礼物，后续顺序已锁定不变',
    });

    const header = el('header', {
      className: 'order-header',
      children: [
        el('div', {
          className: 'stage-brand',
          children: [
            createBowSvg('stage-bow-svg'),
            el('span', { className: 'stage-brand-title', text: session.title }),
            rehearsalBadge,
          ],
        }),
        this.statusPillEl,
      ],
    });

    this.gridEl = el('div', {
      className: `order-grid${shouldAnimate ? ' is-shuffling' : ''}`,
      attrs: { 'data-testid': 'order-reveal-grid' },
    });

    const backBtn = el('button', {
      className: 'setup-btn-secondary',
      text: isRehearsal ? '退出演练' : '返回配置',
      attrs: { type: 'button', 'data-testid': 'order-back-btn' },
    });
    backBtn.addEventListener('click', () => {
      this.stopTimers();
      this.callbacks.onBackToSetup();
    });

    this.confirmBtn = el('button', {
      className: 'setup-btn-primary order-confirm-btn',
      text: shouldAnimate ? '生成顺序中…' : '开始第 1 位抽奖',
      attrs: { type: 'button', 'data-testid': 'confirm-order-btn' },
    });
    this.confirmBtn.disabled = shouldAnimate;
    this.confirmBtn.addEventListener('click', () => {
      if (!this.ready) return;
      this.callbacks.onConfirmStart();
    });

    const footerActions: HTMLElement[] = [backBtn];
    if (isRehearsal && this.callbacks.onInstantFinishRehearsal) {
      const instantBtn = el('button', {
        className: 'setup-btn-rehearsal',
        text: '一键得出结果',
        attrs: { type: 'button', 'data-testid': 'rehearsal-instant-finish-btn' },
      });
      instantBtn.addEventListener('click', () => {
        this.stopTimers();
        this.callbacks.onInstantFinishRehearsal?.();
      });
      footerActions.push(instantBtn);
    }
    footerActions.push(this.confirmBtn);

    const footer = el('footer', {
      className: 'order-footer',
      children: [
        this.subtitleEl,
        el('div', {
          className: 'order-footer-actions',
          children: footerActions,
        }),
      ],
    });

    this.element = el('div', {
      className: `order-reveal-page${isRehearsal ? ' is-rehearsal' : ''}`,
      attrs: { 'data-testid': 'order-reveal-screen' },
      children: [
        header,
        el('div', { className: 'order-grid-scroll', children: [this.gridEl] }),
        footer,
      ],
    });

    if (shouldAnimate) {
      this.startShuffleAnimation();
    } else {
      this.ready = true;
      this.renderNames(
        session.participants.map((p) => p.name),
        false,
      );
    }
  }

  isReady(): boolean {
    return this.ready;
  }

  destroy(): void {
    this.stopTimers();
  }

  private stopTimers(): void {
    if (this.shuffleIntervalId !== null) {
      window.clearInterval(this.shuffleIntervalId);
      this.shuffleIntervalId = null;
    }
    if (this.shuffleFinishTimerId !== null) {
      window.clearTimeout(this.shuffleFinishTimerId);
      this.shuffleFinishTimerId = null;
    }
  }

  private startShuffleAnimation(): void {
    const names = this.session.participants.map((p) => p.name);
    const total = names.length;

    const showShuffledPreview = () => {
      const copy = [...names];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = copy[i]!;
        copy[i] = copy[j]!;
        copy[j] = tmp;
      }
      this.renderNames(copy, true);
    };

    showShuffledPreview();
    this.shuffleIntervalId = window.setInterval(showShuffledPreview, SHUFFLE_STEP_MS);

    this.shuffleFinishTimerId = window.setTimeout(() => {
      this.stopTimers();
      this.ready = true;
      this.gridEl.classList.remove('is-shuffling');
      this.gridEl.classList.add('is-settled');
      this.renderNames(names, false);
      this.statusPillEl.textContent = `随机出场顺序已生成 · 共 ${total} 位`;
      this.subtitleEl.textContent =
        '每位参加者仅在自己上台时实时抽取礼物，后续顺序已锁定不变';
      this.confirmBtn.disabled = false;
      this.confirmBtn.textContent = '开始第 1 位抽奖';
    }, SHUFFLE_DURATION_MS);
  }

  private renderNames(names: readonly string[], shuffling: boolean): void {
    clearChildren(this.gridEl);
    for (let i = 0; i < names.length; i += 1) {
      const isFirst = i === 0 && !shuffling;
      const children: HTMLElement[] = [
        el('span', { className: 'order-card-num', text: String(i + 1) }),
        el('span', { className: 'order-card-name', text: names[i]! }),
      ];
      if (isFirst) {
        children.push(
          el('span', { className: 'order-first-tag', text: '首位上台' }),
        );
      }
      this.gridEl.appendChild(
        el('div', {
          className: `order-card${isFirst ? ' is-first' : ''}`,
          attrs: isFirst ? { 'data-testid': 'order-first-card' } : {},
          children,
        }),
      );
    }
  }
}
