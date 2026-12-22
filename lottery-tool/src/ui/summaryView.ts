// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import type { EventSession } from '../core/types';
import { buildResultQrPages, renderQrToCanvas } from '../io/qrcode';
import { el } from './dom';
import { createBowSvg } from './svgAssets';

export interface SummaryViewCallbacks {
  readonly onExportCsv: () => void;
  readonly onRequestClearSession: () => void;
  readonly onExitRehearsal: () => void;
  readonly onBackToSetup: () => void;
}

export class SummaryView {
  readonly element: HTMLElement;

  constructor(session: EventSession, callbacks: SummaryViewCallbacks) {
    const isRehearsal = session.mode === 'rehearsal';

    const exportBtn = el('button', {
      className: 'setup-btn-primary',
      text: '导出 CSV 结果',
      attrs: { type: 'button', 'data-testid': 'export-csv-btn' },
    });
    exportBtn.addEventListener('click', () => callbacks.onExportCsv());

    const qrBtn = el('button', {
      className: 'setup-btn-rehearsal',
      text: '扫码带走结果',
      attrs: { type: 'button', 'data-testid': 'show-qr-btn' },
    });
    qrBtn.addEventListener('click', () => this.openQrModal(session));

    const actions: HTMLElement[] = [qrBtn, exportBtn];

    if (isRehearsal) {
      const exitBtn = el('button', {
        className: 'setup-btn-secondary',
        text: '退出演练并返回配置',
        attrs: { type: 'button', 'data-testid': 'summary-exit-rehearsal-btn' },
      });
      exitBtn.addEventListener('click', () => callbacks.onExitRehearsal());
      actions.push(exitBtn);
    } else {
      const clearBtn = el('button', {
        className: 'setup-btn-danger-ghost',
        text: '清除本场数据',
        attrs: { type: 'button', 'data-testid': 'summary-clear-btn' },
      });
      clearBtn.addEventListener('click', () => callbacks.onRequestClearSession());

      const backBtn = el('button', {
        className: 'setup-btn-secondary',
        text: '返回配置页（保留本场记录）',
        attrs: { type: 'button' },
      });
      backBtn.addEventListener('click', () => callbacks.onBackToSetup());

      actions.push(clearBtn, backBtn);
    }

    const tbody = el('tbody');
    for (const rec of session.records) {
      tbody.appendChild(
        el('tr', {
          children: [
            el('td', { text: String(rec.round) }),
            el('td', { text: rec.drawerName }),
            el('td', { text: rec.giftName }),
            el('td', { text: rec.donorName }),
          ],
        }),
      );
    }

    const table = el('table', {
      className: 'summary-table',
      attrs: { 'data-testid': 'summary-table' },
      children: [
        el('thead', {
          children: [
            el('tr', {
              children: [
                el('th', { text: '轮次' }),
                el('th', { text: '抽奖人' }),
                el('th', { text: '礼物名称' }),
                el('th', { text: '选礼人' }),
              ],
            }),
          ],
        }),
        tbody,
      ],
    });

    const exportedHint =
      !isRehearsal && session.exportedAt
        ? el('p', {
            className: 'summary-exported-note',
            text: '本场结果已导出。确认文件无误后，可点击「清除本场数据」清理本机缓存（系统不会自动删除）。',
          })
        : null;

    this.element = el('div', {
      className: 'summary-page',
      attrs: { 'data-testid': 'summary-screen' },
      children: [
        el('header', {
          className: 'summary-header',
          children: [
            el('div', {
              className: 'setup-brand',
              children: [
                createBowSvg('setup-bow-svg'),
                el('div', {
                  children: [
                    el('h1', {
                      className: 'setup-title',
                      text: isRehearsal
                        ? `${session.title} · 演练汇总`
                        : `${session.title} · 活动结果汇总`,
                    }),
                    el('p', {
                      className: 'setup-subtitle',
                      text: `共完成 ${session.records.length} / ${session.participants.length} 轮抽奖`,
                    }),
                  ],
                }),
              ],
            }),
            el('div', { className: 'summary-actions', children: actions }),
          ],
        }),
        exportedHint,
        el('div', {
          className: 'setup-card summary-table-card',
          children: [el('div', { className: 'summary-table-wrap', children: [table] })],
        }),
      ],
    });
  }

  private openQrModal(session: EventSession): void {
    const pages = buildResultQrPages(session.title, session.records);
    let pageIdx = 0;

    const overlay = el('div', {
      className: 'modal-overlay',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'data-testid': 'qr-modal' },
    });

    const titleEl = el('h2', {
      className: 'modal-title',
      text: '扫码带走抽奖结果',
    });

    const metaEl = el('p', { className: 'qr-modal-meta' });
    const canvas = document.createElement('canvas');
    canvas.className = 'qr-canvas';
    canvas.setAttribute('aria-label', '抽奖结果二维码');

    const hintEl = el('p', {
      className: 'qr-modal-hint',
      text: '使用微信或系统相机扫码，即可直接查看并复制本页文字结果（纯离线生成）。',
    });

    const prevBtn = el('button', {
      className: 'setup-btn-secondary',
      text: '上一页',
      attrs: { type: 'button', 'data-testid': 'qr-prev-btn' },
    });
    const nextBtn = el('button', {
      className: 'setup-btn-secondary',
      text: '下一页',
      attrs: { type: 'button', 'data-testid': 'qr-next-btn' },
    });
    const pageLabelEl = el('span', {
      className: 'qr-page-label',
      attrs: { 'data-testid': 'qr-page-label' },
    });

    const pager = el('div', {
      className: 'qr-pager',
      children: [prevBtn, pageLabelEl, nextBtn],
    });

    const closeBtn = el('button', {
      className: 'setup-btn-primary',
      text: '关闭',
      attrs: { type: 'button', 'data-testid': 'qr-close-btn' },
    });

    const close = () => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    window.addEventListener('keydown', onKeyDown);

    const renderPage = () => {
      const page = pages[pageIdx];
      if (!page) {
        metaEl.textContent = '暂无可展示的抽奖记录。';
        pager.hidden = true;
        return;
      }
      metaEl.textContent =
        page.totalPages > 1
          ? `第 ${page.pageIndex + 1} / ${page.totalPages} 页 · 第 ${page.startRound}～${page.endRound} 轮（约 ${page.byteLength} 字节）`
          : `共 ${page.endRound - page.startRound + 1} 轮 · 第 ${page.startRound}～${page.endRound} 轮（约 ${page.byteLength} 字节）`;
      pageLabelEl.textContent = `${page.pageIndex + 1} / ${page.totalPages}`;
      pager.hidden = page.totalPages <= 1;
      prevBtn.disabled = pageIdx === 0;
      nextBtn.disabled = pageIdx >= pages.length - 1;
      renderQrToCanvas(canvas, page.text, 280);
    };

    prevBtn.addEventListener('click', () => {
      if (pageIdx > 0) {
        pageIdx -= 1;
        renderPage();
      }
    });
    nextBtn.addEventListener('click', () => {
      if (pageIdx < pages.length - 1) {
        pageIdx += 1;
        renderPage();
      }
    });

    const dialog = el('div', {
      className: 'modal-dialog qr-modal-dialog',
      children: [
        titleEl,
        metaEl,
        el('div', { className: 'qr-canvas-wrap', children: [canvas] }),
        pager,
        hintEl,
        el('div', { className: 'modal-actions', children: [closeBtn] }),
      ],
    });

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    renderPage();
  }
}
