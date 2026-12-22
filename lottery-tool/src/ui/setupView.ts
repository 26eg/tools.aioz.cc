// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { validateStartable } from '../core/session';
import {
  DEFAULT_PRESENTER_KEYS,
  MAX_GIFT_GRAPHEMES,
  type EventSession,
  type ImportResult,
  type OrderMode,
  type SessionRules,
} from '../core/types';
import { generateTemplateCsv, triggerCsvDownload } from '../io/csv';
import { importLotteryFile } from '../io/importer';
import { clearChildren, el } from './dom';
import { createSetupResourceStatus } from './setupResourceStatus';
import { createBowSvg } from './svgAssets';

export interface SetupConfigDraft {
  title: string;
  orderMode: OrderMode;
  allowSelfDraw: boolean;
  showRemainingList: boolean;
  reducedMotion: boolean;
  soundEnabled: boolean;
  presenterKeys: string[];
  importResult: ImportResult | null;
  importedFileName: string;
}

export interface SetupViewCallbacks {
  readonly onResumeSaved: () => void;
  readonly onExportSaved: () => void;
  readonly onRequestClearSaved: () => void;
  readonly onStartFormal: (draft: SetupConfigDraft) => void;
  readonly onStartRehearsal: (draft: SetupConfigDraft) => void;
  readonly onToggleReducedMotion: (enabled: boolean) => void;
  readonly onToggleSound: (enabled: boolean) => void;
  readonly onToggleFullscreen: () => void;
  readonly onPresenterCaptureChange: (capturing: boolean) => void;
}

function formatKeyName(key: string): string {
  if (key === ' ') return 'Space (空格)';
  if (key === 'PageDown') return 'PageDown (下一页)';
  if (key === 'ArrowRight') return 'ArrowRight (右方向键)';
  if (key === 'Enter') return 'Enter (回车)';
  return key;
}

export class SetupView {
  readonly element: HTMLElement;
  private readonly draft: SetupConfigDraft;
  private readonly callbacks: SetupViewCallbacks;

  private readonly resumeSlot: HTMLElement;
  private readonly previewSlot: HTMLElement;
  private readonly startHintEl: HTMLElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly testKeyStatusEl: HTMLElement;
  private readonly testKeyBtn: HTMLButtonElement;
  private readonly keyTagsSlot: HTMLElement;
  private readonly resourceStatus = createSetupResourceStatus();

  private isCapturingKey = false;
  private titleWarmTimer: number | null = null;
  private readonly onCaptureKeyDownBound = (e: KeyboardEvent) => this.handleCaptureKey(e);

  constructor(
    initialDraft: SetupConfigDraft,
    savedSession: EventSession | null,
    callbacks: SetupViewCallbacks,
  ) {
    this.draft = initialDraft;
    this.callbacks = callbacks;

    this.resumeSlot = el('div', { className: 'setup-resume-slot' });
    this.previewSlot = el('div', { className: 'setup-preview-slot' });
    this.startHintEl = el('p', { className: 'setup-start-hint' });
    this.startBtn = el('button', {
      className: 'setup-btn-primary setup-btn-launch',
      text: '开始正式抽奖',
      attrs: { type: 'button', 'data-testid': 'start-formal-btn' },
    });
    this.testKeyStatusEl = el('p', {
      className: 'presenter-test-status',
      text: '点击「开始试按」后按下翻页笔前进键，仅用于识别按键，不会触发抽奖。',
    });
    this.testKeyBtn = el('button', {
      className: 'setup-btn-secondary',
      text: '开始试按翻页笔',
      attrs: { type: 'button', 'data-testid': 'presenter-test-btn' },
    });
    this.keyTagsSlot = el('div', { className: 'presenter-key-tags' });

    this.element = el('div', { className: 'setup-page' });
    this.buildLayout();
    this.renderSavedBanner(savedSession);
    this.renderKeyTags();
    this.renderPreview();
  }

  updateSavedSession(savedSession: EventSession | null): void {
    this.renderSavedBanner(savedSession);
  }

  destroy(): void {
    if (this.titleWarmTimer !== null) {
      window.clearTimeout(this.titleWarmTimer);
      this.titleWarmTimer = null;
    }
    this.stopKeyCapture();
    this.resourceStatus.destroy();
  }

  private buildLayout(): void {
    const backLink = el('a', {
      className: 'aioz-back setup-aioz-back',
      text: '← 返回 AIOZ 效能工坊',
      attrs: { href: '/' },
    });

    const header = el('header', {
      className: 'setup-header',
      children: [
        el('div', {
          className: 'setup-brand',
          children: [
            createBowSvg('setup-bow-svg'),
            el('div', {
              children: [
                el('h1', { className: 'setup-title', text: '大屏抽奖工具' }),
                el('p', {
                  className: 'setup-subtitle',
                  text: '当前主题：扭蛋礼物交换 · 支持触屏、鼠标与翻页笔，全程本地离线运行',
                }),
                this.resourceStatus.element,
              ],
            }),
          ],
        }),
        el('div', {
          className: 'setup-top-actions',
          children: [
            this.createTopToggleBtn('全屏展示', 'toggle-fullscreen-setup', () => {
              this.callbacks.onToggleFullscreen();
            }),
            el('button', {
              className: 'setup-btn-rehearsal',
              text: '20 人一键演练',
              attrs: { type: 'button', 'data-testid': 'start-rehearsal-btn' },
            }),
          ],
        }),
      ],
    });

    const rehearsalBtn = header.querySelector('[data-testid="start-rehearsal-btn"]');
    rehearsalBtn?.addEventListener('click', () => {
      this.stopKeyCapture();
      this.callbacks.onStartRehearsal(this.draft);
    });

    // Left column: Activity & Rules + Presenter test
    const titleInput = el('input', {
      className: 'setup-text-input',
      attrs: {
        type: 'text',
        id: 'event-title-input',
        maxlength: '16',
        placeholder: '礼物交换（留空则默认显示此名称）',
      },
    });
    titleInput.value = this.draft.title;
    titleInput.addEventListener('input', () => {
      this.draft.title = titleInput.value;
      if (this.titleWarmTimer !== null) {
        window.clearTimeout(this.titleWarmTimer);
      }
      const rosterText = this.draft.importResult?.entries
        .map((entry) => `${entry.name}${entry.giftName}`)
        .join('') ?? '';
      const combined = `${this.draft.title}${rosterText}`;
      if (combined.trim()) {
        this.titleWarmTimer = window.setTimeout(() => {
          this.titleWarmTimer = null;
          this.resourceStatus.warmFontsForText(combined);
        }, 250);
      }
    });

    const orderSelect = el('div', {
      className: 'segmented-control',
      attrs: { role: 'radiogroup', 'aria-label': '出场顺序' },
    });
    const orderRandomBtn = el('button', {
      className: `seg-btn${this.draft.orderMode === 'random' ? ' is-active' : ''}`,
      text: '随机出场顺序',
      attrs: {
        type: 'button',
        role: 'radio',
        'aria-checked': String(this.draft.orderMode === 'random'),
        'data-testid': 'order-random-btn',
      },
    });
    const orderTableBtn = el('button', {
      className: `seg-btn${this.draft.orderMode === 'table' ? ' is-active' : ''}`,
      text: '按表格顺序',
      attrs: {
        type: 'button',
        role: 'radio',
        'aria-checked': String(this.draft.orderMode === 'table'),
        'data-testid': 'order-table-btn',
      },
    });
    const setOrderMode = (mode: OrderMode) => {
      this.draft.orderMode = mode;
      orderRandomBtn.classList.toggle('is-active', mode === 'random');
      orderTableBtn.classList.toggle('is-active', mode === 'table');
      orderRandomBtn.setAttribute('aria-checked', String(mode === 'random'));
      orderTableBtn.setAttribute('aria-checked', String(mode === 'table'));
    };
    orderRandomBtn.addEventListener('click', () => setOrderMode('random'));
    orderTableBtn.addEventListener('click', () => setOrderMode('table'));
    orderSelect.append(orderRandomBtn, orderTableBtn);

    const allowSelfToggle = this.createCheckboxRow(
      'rule-allow-self',
      '允许抽到自己的礼物',
      '默认关闭。关闭时自动保证全员及最后一位都不抽中本人准备的礼物。',
      this.draft.allowSelfDraw,
      (checked) => {
        this.draft.allowSelfDraw = checked;
        this.renderPreview();
      },
    );

    const showListToggle = this.createCheckboxRow(
      'rule-show-list',
      '大屏公开剩余礼物明细',
      '默认开启。公开时合并显示同名礼物及剩余份数，隐藏选礼人。',
      this.draft.showRemainingList,
      (checked) => {
        this.draft.showRemainingList = checked;
      },
    );

    const soundToggle = this.createCheckboxRow(
      'pref-sound',
      '开启现场音效',
      '本地合成旋钮咔哒声、扭蛋滚动及开奖提示音，无需联网。',
      this.draft.soundEnabled,
      (checked) => {
        this.draft.soundEnabled = checked;
        this.callbacks.onToggleSound(checked);
      },
    );

    const reducedMotionToggle = this.createCheckboxRow(
      'pref-reduced-motion',
      '低动态模式',
      '减少扭蛋滚动、灯带闪烁和自动轮播，缩短开奖过渡动画。',
      this.draft.reducedMotion,
      (checked) => {
        this.draft.reducedMotion = checked;
        this.callbacks.onToggleReducedMotion(checked);
      },
    );

    const settingsCard = el('section', {
      className: 'setup-card',
      children: [
        el('h2', { className: 'setup-card-heading', text: '1. 活动与规则配置' }),
        el('div', {
          className: 'setup-field',
          children: [
            el('label', {
              className: 'setup-label',
              text: '活动名称（显示在大屏左上角）',
              attrs: { for: 'event-title-input' },
            }),
            titleInput,
          ],
        }),
        el('div', {
          className: 'setup-field',
          children: [
            el('span', { className: 'setup-label', text: '参加者出场顺序' }),
            orderSelect,
          ],
        }),
        allowSelfToggle,
        showListToggle,
        soundToggle,
        reducedMotionToggle,
      ],
    });

    // Presenter remote test card
    this.testKeyBtn.addEventListener('click', () => {
      if (this.isCapturingKey) {
        this.stopKeyCapture();
      } else {
        this.startKeyCapture();
      }
    });

    const resetKeysBtn = el('button', {
      className: 'setup-btn-ghost',
      text: '恢复默认按键',
      attrs: { type: 'button' },
    });
    resetKeysBtn.addEventListener('click', () => {
      this.draft.presenterKeys = [...DEFAULT_PRESENTER_KEYS];
      this.renderKeyTags();
      this.testKeyStatusEl.textContent = '已恢复默认翻页笔按键。';
    });

    const presenterCard = el('section', {
      className: 'setup-card',
      children: [
        el('h2', { className: 'setup-card-heading', text: '2. 翻页笔试按（不计入抽奖）' }),
        el('div', {
          className: 'presenter-actions',
          children: [this.testKeyBtn, resetKeysBtn],
        }),
        this.testKeyStatusEl,
        this.keyTagsSlot,
      ],
    });

    // Right column: Template + Import + Preview + Launch
    const templateBtn = el('button', {
      className: 'setup-btn-secondary',
      text: '下载礼物明细模板',
      attrs: { type: 'button', 'data-testid': 'download-template-btn' },
    });
    templateBtn.addEventListener('click', () => {
      triggerCsvDownload('礼物明细模板.csv', generateTemplateCsv());
    });

    const fileInput = el('input', {
      className: 'sr-only',
      attrs: {
        type: 'file',
        id: 'roster-file-input',
        accept: '.csv,text/csv',
      },
    });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      await this.handleImportFile(file);
      fileInput.value = '';
    });

    const dropZone = el('label', {
      className: 'import-dropzone',
      attrs: { for: 'roster-file-input' },
      children: [
        el('span', {
          className: 'dropzone-title',
          text: '点击选择或拖入 CSV 名单文件',
        }),
        el('span', {
          className: 'dropzone-sub',
          text: `需包含「人名」「礼物名称」两列；礼物名称最多 ${MAX_GIFT_GRAPHEMES} 个字符（含 emoji）`,
        }),
        fileInput,
      ],
    });

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('is-dragover');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('is-dragover');
    });
    dropZone.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        await this.handleImportFile(file);
      }
    });

    this.startBtn.addEventListener('click', () => {
      this.stopKeyCapture();
      this.callbacks.onStartFormal(this.draft);
    });

    const importCard = el('section', {
      className: 'setup-card setup-card-import',
      children: [
        el('h2', { className: 'setup-card-heading', text: '3. 导入名单与开场核对' }),
        el('div', {
          className: 'template-bar',
          children: [
            templateBtn,
            el('span', {
              className: 'template-note',
              text: `礼物名称最多 ${MAX_GIFT_GRAPHEMES} 个字符，含 emoji`,
            }),
          ],
        }),
        dropZone,
        this.previewSlot,
        el('div', {
          className: 'launch-bar',
          children: [this.startHintEl, this.startBtn],
        }),
      ],
    });

    const mainGrid = el('main', {
      className: 'setup-grid',
      children: [
        el('div', { className: 'setup-col', children: [settingsCard, presenterCard] }),
        el('div', { className: 'setup-col', children: [importCard] }),
      ],
    });

    const footer = el('footer', {
      className: 'aioz-footer setup-footer',
      children: [
        el('p', {
          className: 'aioz-footer-links',
          children: [
            el('a', {
              text: 'GitHub 仓库',
              attrs: {
                href: 'https://github.com/26eg/tools.aioz.cc',
                target: '_blank',
                rel: 'noopener',
              },
            }),
            ' ',
            el('a', {
              text: '源码与许可',
              attrs: { href: '/licenses.html' },
            }),
          ],
        }),
        el('p', { text: '© 2026 AIOZ 效能工坊' }),
        el('p', { text: 'Designed by 26eg · AI-assisted development' }),
      ],
    });

    this.element.append(backLink, header, this.resumeSlot, mainGrid, footer);
  }

  private createTopToggleBtn(
    label: string,
    testId: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = el('button', {
      className: 'setup-btn-secondary',
      text: label,
      attrs: { type: 'button', 'data-testid': testId },
    });
    btn.addEventListener('click', onClick);
    return btn;
  }

  private createCheckboxRow(
    id: string,
    label: string,
    desc: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
  ): HTMLElement {
    const input = el('input', {
      attrs: { type: 'checkbox', id },
    });
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));

    return el('label', {
      className: 'setup-toggle-row',
      attrs: { for: id },
      children: [
        input,
        el('span', {
          className: 'setup-toggle-text',
          children: [
            el('strong', { text: label }),
            el('small', { text: desc }),
          ],
        }),
      ],
    });
  }

  private async handleImportFile(file: File): Promise<void> {
    try {
      const result = await importLotteryFile(file);
      this.draft.importResult = result;
      this.draft.importedFileName = file.name;
      this.renderPreview();
      if (result.entries.length > 0) {
        const text = `${this.draft.title}${result.entries.map((entry) => `${entry.name}${entry.giftName}`).join('')}`;
        this.resourceStatus.warmFontsForText(text);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '文件解析失败。';
      this.draft.importResult = {
        entries: [],
        errors: [{ rowNumber: 1, field: 'file', message }],
        warnings: [],
        totalRows: 0,
      };
      this.draft.importedFileName = file.name;
      this.renderPreview();
    }
  }

  private renderSavedBanner(saved: EventSession | null): void {
    clearChildren(this.resumeSlot);
    if (!saved) return;

    const total = saved.participants.length;
    const done = saved.records.length;
    const phaseLabel =
      saved.phase === 'summary'
        ? '已全部抽完（汇总页）'
        : saved.phase === 'order_reveal'
          ? '出场顺序公示中（尚未开始第 1 轮）'
          : saved.phase === 'sharing'
            ? `第 ${saved.currentRoundIndex + 1} / ${total} 位 · 分享页（抽奖锁定）`
            : `第 ${saved.currentRoundIndex + 1} / ${total} 位 · 待抽`;

    const resumeBtn = el('button', {
      className: 'setup-btn-primary',
      text: '继续本场',
      attrs: { type: 'button', 'data-testid': 'resume-session-btn' },
    });
    resumeBtn.addEventListener('click', () => {
      this.stopKeyCapture();
      this.callbacks.onResumeSaved();
    });

    const exportBtn = el('button', {
      className: 'setup-btn-secondary',
      text: '导出当前记录',
      attrs: { type: 'button' },
    });
    exportBtn.addEventListener('click', () => this.callbacks.onExportSaved());

    const clearBtn = el('button', {
      className: 'setup-btn-danger-ghost',
      text: '清除本场进度',
      attrs: { type: 'button', 'data-testid': 'clear-saved-btn' },
    });
    clearBtn.addEventListener('click', () => this.callbacks.onRequestClearSaved());

    this.resumeSlot.appendChild(
      el('div', {
        className: 'resume-banner',
        attrs: { role: 'region', 'aria-label': '未完成的正式活动' },
        children: [
          el('div', {
            className: 'resume-info',
            children: [
              el('strong', { text: `检测到本机未清除的正式场次：${saved.title}` }),
              el('p', {
                text: `状态：${phaseLabel} · 已抽出 ${done} / ${total} 份。点击「继续本场」不会触发抽奖。`,
              }),
            ],
          }),
          el('div', {
            className: 'resume-actions',
            children: [resumeBtn, exportBtn, clearBtn],
          }),
        ],
      }),
    );
  }

  private renderKeyTags(): void {
    clearChildren(this.keyTagsSlot);
    for (const key of this.draft.presenterKeys) {
      this.keyTagsSlot.appendChild(
        el('span', { className: 'key-tag', text: formatKeyName(key) }),
      );
    }
  }

  private startKeyCapture(): void {
    this.isCapturingKey = true;
    this.callbacks.onPresenterCaptureChange(true);
    this.testKeyBtn.textContent = '正在等待翻页笔按键…（点击停止）';
    this.testKeyBtn.classList.add('is-capturing');
    this.testKeyStatusEl.textContent = '请按一下翻页笔前进键，系统将自动识别并加入支持列表。';
    window.addEventListener('keydown', this.onCaptureKeyDownBound, { capture: true });
  }

  private stopKeyCapture(): void {
    if (!this.isCapturingKey) return;
    this.isCapturingKey = false;
    this.callbacks.onPresenterCaptureChange(false);
    this.testKeyBtn.textContent = '开始试按翻页笔';
    this.testKeyBtn.classList.remove('is-capturing');
    window.removeEventListener('keydown', this.onCaptureKeyDownBound, { capture: true });
  }

  private handleCaptureKey(e: KeyboardEvent): void {
    if (!this.isCapturingKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;

    const key = e.key;
    if (!this.draft.presenterKeys.includes(key)) {
      this.draft.presenterKeys = [...this.draft.presenterKeys, key];
    }
    this.renderKeyTags();
    this.testKeyStatusEl.textContent = `已识别按键：${formatKeyName(key)}（已绑定，本次试按未计入正式记录）`;
    this.stopKeyCapture();
  }

  private renderPreview(): void {
    clearChildren(this.previewSlot);
    const res = this.draft.importResult;
    const rules: SessionRules = {
      allowSelfDraw: this.draft.allowSelfDraw,
      showRemainingList: this.draft.showRemainingList,
      orderMode: this.draft.orderMode,
    };

    if (!res) {
      this.startBtn.disabled = true;
      this.startHintEl.textContent = '请先导入名单文件，或点击右上角「20 人一键演练」体验完整流程。';
      return;
    }

    const summaryBar = el('div', {
      className: 'import-summary-bar',
      children: [
        el('strong', { text: `文件：${this.draft.importedFileName}` }),
        el('span', {
          text: `共读取 ${res.totalRows} 行 · 有效 ${res.entries.length} 人 · 错误 ${res.errors.length} 项`,
        }),
      ],
    });
    this.previewSlot.appendChild(summaryBar);

    if (res.errors.length > 0) {
      const errList = el('ul', { className: 'issue-list issue-list-error' });
      for (const issue of res.errors) {
        errList.appendChild(el('li', { text: issue.message }));
      }
      this.previewSlot.appendChild(errList);
    }

    if (res.warnings.length > 0) {
      const warnList = el('ul', { className: 'issue-list issue-list-warn' });
      for (const issue of res.warnings) {
        warnList.appendChild(el('li', { text: issue.message }));
      }
      this.previewSlot.appendChild(warnList);
    }

    if (res.entries.length > 0) {
      const tbody = el('tbody');
      const previewRows = res.entries.slice(0, 60);
      for (const entry of previewRows) {
        tbody.appendChild(
          el('tr', {
            children: [
              el('td', { text: String(entry.rowNumber) }),
              el('td', { text: entry.name }),
              el('td', { text: entry.giftName }),
              el('td', { text: `${entry.giftGraphemeCount} / ${MAX_GIFT_GRAPHEMES}` }),
            ],
          }),
        );
      }

      const table = el('table', {
        className: 'preview-table',
        children: [
          el('thead', {
            children: [
              el('tr', {
                children: [
                  el('th', { text: '行号' }),
                  el('th', { text: '人名（选礼人）' }),
                  el('th', { text: '礼物名称' }),
                  el('th', { text: '字符数' }),
                ],
              }),
            ],
          }),
          tbody,
        ],
      });

      const tableWrap = el('div', {
        className: 'preview-table-wrap',
        children: [table],
      });
      if (res.entries.length > previewRows.length) {
        tableWrap.appendChild(
          el('p', {
            className: 'preview-more-note',
            text: `仅预览前 ${previewRows.length} 条，共 ${res.entries.length} 条有效记录。`,
          }),
        );
      }
      this.previewSlot.appendChild(tableWrap);
    }

    if (res.errors.length > 0) {
      this.startBtn.disabled = true;
      this.startHintEl.textContent = '请先修正上述错误行后重新导入，再开始活动。';
      return;
    }

    const startCheck = validateStartable(res.entries, rules);
    if (!startCheck.ok) {
      this.startBtn.disabled = true;
      this.startHintEl.textContent = startCheck.reason ?? '当前配置暂不可开场。';
      return;
    }

    this.startBtn.disabled = false;
    this.startHintEl.textContent = `核对通过：${res.entries.length} 人 · ${res.entries.length} 份礼物 · ${
      rules.allowSelfDraw ? '允许抽回自己礼物' : '禁止抽回自己礼物'
    }`;
  }
}
