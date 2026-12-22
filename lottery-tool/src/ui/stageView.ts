// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { countGraphemes } from '../core/grapheme';
import {
  getCurrentDrawer,
  getLatestRecord,
  getNextDrawer,
  getPoolCounts,
  getRemainingGiftSummary,
} from '../core/session';
import { DEFAULT_CHAMBER_CAPACITY, type EventSession } from '../core/types';
import {
  drawStaticShareCapsule,
  ensureGiftBoxImage,
} from '../scene/capsulePainter';
import { GachaponScene } from '../scene/gachaponScene';
import { RevealOverlay } from '../scene/revealOverlay';
import { SoundEffects } from '../scene/sound';
import { clearChildren, el, getGiftScaleClass, getNameScaleClass } from './dom';
import { GiftListPanel } from './giftListPanel';
import { createHoldButton, type HoldButtonController } from './holdButton';
import {
  createBowSvg,
  createBurstRaysSvg,
} from './svgAssets';

export interface StageViewCallbacks {
  readonly onTriggerDraw: () => void;
  readonly onAdvanceNext: () => void;
  readonly onToggleSound: () => void;
  readonly onToggleReducedMotion: () => void;
  readonly onToggleFullscreen: () => void;
  readonly onBackToSetup: () => void;
  readonly onExitRehearsal: () => void;
  readonly onInstantFinishRehearsal: () => void;
}

export class StageView {
  readonly element: HTMLElement;
  readonly scene: GachaponScene;
  readonly revealOverlay: RevealOverlay;

  private readonly callbacks: StageViewCallbacks;
  private readonly giftListPanel = new GiftListPanel();
  private readonly sound: SoundEffects;

  // Persistent stage chrome
  private readonly titleTextEl: HTMLElement;
  private readonly topProgressPill: HTMLElement;
  private readonly rehearsalBadge: HTMLElement;
  private readonly instantFinishBtn: HTMLButtonElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly motionBtn: HTMLButtonElement;
  private readonly utilDockEl: HTMLElement;
  private readonly utilGroupEl: HTMLElement;
  private readonly readyLayer: HTMLElement;
  private readonly sharingLayer: HTMLElement;

  // Auto-hide state for top-right utility toolbar
  private utilHideTimer: number | null = null;
  private utilHovered = false;
  private utilFocused = false;
  private readonly onUtilMouseEnterBound = () => this.handleUtilMouseEnter();
  private readonly onUtilMouseLeaveBound = () => this.handleUtilMouseLeave();
  private readonly onUtilFocusInBound = () => this.handleUtilFocusIn();
  private readonly onUtilFocusOutBound = (e: FocusEvent) => this.handleUtilFocusOut(e);
  private readonly onUtilPointerDownBound = (e: PointerEvent) => this.handleUtilPointerDown(e);

  // Ready screen elements
  private readonly currentNameEl: HTMLElement;
  private readonly roundPillEl: HTMLElement;
  private readonly nextReadyRowEl: HTMLElement;
  private readonly nextReadyNameEl: HTMLElement;
  private readonly machineHostEl: HTMLElement;
  private readonly knobCalloutEl: HTMLElement;

  // Sharing screen elements
  private readonly shareArtSlot: HTMLElement;
  private readonly shareArtCanvas: HTMLCanvasElement;
  private readonly shareRightColEl: HTMLElement;
  private readonly shareBottomBarEl: HTMLElement;
  private readonly shareDrawerNameEl: HTMLElement;
  private readonly shareGiftNameEl: HTMLElement;
  private readonly shareDonorNameEl: HTMLElement;
  private readonly shareStoryPromptEl: HTMLElement;
  private readonly shareNextLabelEl: HTMLElement;
  private readonly shareNextNameEl: HTMLElement;
  private readonly holdBtn: HoldButtonController;

  private currentShareColorIndex = 0;
  private isRevealOverlayActive = false;
  private activeRevealToken = 0;
  private readonly onResizeShareBound = () => this.renderShareArt(this.currentShareColorIndex);

  constructor(sound: SoundEffects, callbacks: StageViewCallbacks) {
    this.callbacks = callbacks;
    this.sound = sound;
    this.scene = new GachaponScene({
      onTriggerDraw: () => this.callbacks.onTriggerDraw(),
      sound,
    });
    this.revealOverlay = new RevealOverlay(sound);
    ensureGiftBoxImage(() => {
      if (!this.sharingLayer.hidden && !this.isRevealOverlayActive) {
        this.renderShareArt(this.currentShareColorIndex);
      }
    });

    this.titleTextEl = el('span', { className: 'stage-brand-title', text: '礼物交换' });
    this.topProgressPill = el('div', {
      className: 'stage-top-progress-pill',
      attrs: { 'data-testid': 'share-top-progress' },
    });
    this.rehearsalBadge = el('span', {
      className: 'stage-rehearsal-badge',
      text: '演练模式 · 不计入正式记录',
      attrs: { 'data-testid': 'rehearsal-badge' },
    });

    this.instantFinishBtn = el('button', {
      className: 'stage-rehearsal-instant-btn',
      text: '一键得出结果',
      attrs: { type: 'button', 'data-testid': 'rehearsal-instant-finish-btn' },
    });
    this.instantFinishBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onInstantFinishRehearsal();
    });

    this.soundBtn = el('button', {
      className: 'stage-util-btn',
      text: '音效开',
      attrs: { type: 'button', 'aria-label': '切换音效' },
    });
    this.soundBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleSound();
    });

    this.motionBtn = el('button', {
      className: 'stage-util-btn',
      text: '标准动效',
      attrs: { type: 'button', 'aria-label': '切换低动态模式' },
    });
    this.motionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleReducedMotion();
    });

    const fullscreenBtn = el('button', {
      className: 'stage-util-btn',
      text: '全屏',
      attrs: { type: 'button', 'aria-label': '切换全屏' },
    });
    fullscreenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleFullscreen();
    });

    const backBtn = el('button', {
      className: 'stage-util-btn',
      text: '配置',
      attrs: { type: 'button', 'data-testid': 'stage-back-btn' },
    });
    backBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onBackToSetup();
    });

    const exitRehearsalBtn = el('button', {
      className: 'stage-util-btn stage-util-btn-rehearsal-exit',
      text: '退出演练',
      attrs: { type: 'button', 'data-testid': 'exit-rehearsal-btn' },
    });
    exitRehearsalBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onExitRehearsal();
    });

    this.utilGroupEl = el('div', {
      className: 'stage-util-group',
      attrs: { 'data-testid': 'stage-util-group' },
      children: [
        this.soundBtn,
        this.motionBtn,
        fullscreenBtn,
        exitRehearsalBtn,
        backBtn,
      ],
    });

    this.utilDockEl = el('div', {
      className: 'stage-util-dock',
      attrs: { 'data-testid': 'stage-util-dock' },
      children: [this.utilGroupEl],
    });
    this.utilDockEl.addEventListener('mouseenter', this.onUtilMouseEnterBound);
    this.utilDockEl.addEventListener('mouseleave', this.onUtilMouseLeaveBound);
    this.utilDockEl.addEventListener('focusin', this.onUtilFocusInBound);
    this.utilDockEl.addEventListener('focusout', this.onUtilFocusOutBound);
    this.utilDockEl.addEventListener('pointerdown', this.onUtilPointerDownBound);

    const topBar = el('header', {
      className: 'stage-top-bar',
      children: [
        el('div', {
          className: 'stage-brand',
          children: [
            createBowSvg('stage-bow-svg'),
            this.titleTextEl,
            this.rehearsalBadge,
            this.instantFinishBtn,
          ],
        }),
        el('div', {
          className: 'stage-top-right',
          children: [
            this.topProgressPill,
            this.utilDockEl,
          ],
        }),
      ],
    });

    // --- Ready Layer (matching 融合版-v2-开场待抽.png) ---
    this.currentNameEl = el('div', {
      className: 'ready-current-name',
      attrs: { 'data-testid': 'ready-current-name' },
    });
    this.roundPillEl = el('div', {
      className: 'ready-round-pill',
      attrs: { 'data-testid': 'ready-round-pill' },
    });
    this.nextReadyNameEl = el('span', {
      className: 'ready-next-name',
      attrs: { 'data-testid': 'ready-next-name' },
    });
    this.nextReadyRowEl = el('div', {
      className: 'ready-next-row',
      children: [
        el('span', { className: 'ready-next-label', text: '下一位' }),
        this.nextReadyNameEl,
      ],
    });

    const leftReadyCol = el('section', {
      className: 'ready-left-col',
      children: [
        el('div', {
          className: 'ready-turn-blob',
          children: [
            createBurstRaysSvg('ready-burst-rays'),
            el('p', { className: 'ready-turn-kicker', text: '轮到你了' }),
            this.currentNameEl,
          ],
        }),
        this.roundPillEl,
        this.nextReadyRowEl,
      ],
    });

    this.machineHostEl = el('div', {
      className: 'machine-canvas-host',
      attrs: { 'data-testid': 'machine-host' },
    });

    this.knobCalloutEl = el('div', {
      className: 'knob-callout-bubble',
      attrs: {
        'data-testid': 'knob-callout-hint',
        'aria-hidden': 'true',
      },
      children: [
        el('span', { text: '轻触' }),
        el('span', { text: '转动按钮' }),
      ],
    });

    const centerReadyCol = el('section', {
      className: 'ready-center-col',
      children: [
        el('div', {
          className: 'machine-stage-box',
          children: [this.machineHostEl, this.knobCalloutEl],
        }),
      ],
    });

    this.readyLayer = el('div', {
      className: 'stage-ready-grid',
      attrs: { 'data-testid': 'ready-screen' },
      children: [leftReadyCol, centerReadyCol, this.giftListPanel.element],
    });

    // --- Sharing Layer (matching 融合版-v2-开奖分享.png, same-color live canvas!) ---
    this.shareArtCanvas = document.createElement('canvas');
    this.shareArtCanvas.className = 'share-art-canvas';
    this.shareArtCanvas.setAttribute('aria-label', '打开的同色扭蛋礼盒');
    this.shareArtSlot = el('div', {
      className: 'share-art-stage',
      children: [this.shareArtCanvas],
    });
    this.shareDrawerNameEl = el('span', {
      className: 'share-drawer-name',
      attrs: { 'data-testid': 'share-drawer-name' },
    });
    this.shareGiftNameEl = el('div', {
      className: 'share-gift-name',
      attrs: { 'data-testid': 'share-gift-name' },
    });
    this.shareDonorNameEl = el('span', {
      className: 'share-donor-pill',
      attrs: { 'data-testid': 'share-donor-name' },
    });
    this.shareStoryPromptEl = el('p', {
      className: 'share-story-prompt',
      text: '听听ta的选礼故事',
    });

    this.shareRightColEl = el('div', {
      className: 'share-right-col',
      children: [
        el('p', {
          className: 'share-congrats-line',
          children: ['恭喜 ', this.shareDrawerNameEl, ' 抽中'],
        }),
        this.shareGiftNameEl,
        el('div', {
          className: 'share-donor-row',
          children: [
            el('span', { className: 'share-donor-label', text: '选礼人' }),
            this.shareDonorNameEl,
          ],
        }),
        this.shareStoryPromptEl,
      ],
    });

    const shareMain = el('div', {
      className: 'share-main-grid',
      children: [
        el('div', {
          className: 'share-left-col',
          children: [this.shareArtSlot],
        }),
        this.shareRightColEl,
      ],
    });

    this.shareNextLabelEl = el('span', {
      className: 'share-next-label',
      text: '下一位抽奖人',
    });
    this.shareNextNameEl = el('span', {
      className: 'share-next-name',
      attrs: { 'data-testid': 'share-next-name' },
    });

    this.holdBtn = createHoldButton('长按进入下一位', () => {
      this.callbacks.onAdvanceNext();
    });
    this.holdBtn.element.setAttribute('data-testid', 'hold-next-btn');

    this.shareBottomBarEl = el('footer', {
      className: 'share-bottom-bar',
      children: [
        el('div', {
          className: 'share-next-wrap',
          children: [this.shareNextLabelEl, this.shareNextNameEl],
        }),
        this.holdBtn.element,
      ],
    });

    this.sharingLayer = el('div', {
      className: 'stage-sharing-layout',
      attrs: { 'data-testid': 'sharing-screen' },
      children: [shareMain, this.shareBottomBarEl],
    });

    // Subtle decorative corner ribbons (CSS/SVG, no external image required)
    const decorBottomLeft = el('div', {
      className: 'stage-decor-ribbon-left',
      attrs: { 'aria-hidden': 'true' },
    });
    const decorBottomRight = el('div', {
      className: 'stage-decor-ribbon-right',
      attrs: { 'aria-hidden': 'true' },
    });

    const stageBody = el('div', {
      className: 'stage-body',
      children: [this.readyLayer, this.sharingLayer],
    });

    this.element = el('div', {
      className: 'stage-root',
      children: [
        decorBottomLeft,
        decorBottomRight,
        topBar,
        stageBody,
        this.revealOverlay.element,
      ],
    });

    this.scene.mount(this.machineHostEl);
    window.addEventListener('resize', this.onResizeShareBound);
    this.renderShareArt(this.currentShareColorIndex);
    this.scheduleUtilAutoHide(1000);
  }

  private clearUtilHideTimer(): void {
    if (this.utilHideTimer !== null) {
      window.clearTimeout(this.utilHideTimer);
      this.utilHideTimer = null;
    }
  }

  private showUtilBar(): void {
    this.utilGroupEl.classList.remove('is-auto-hidden');
  }

  private hideUtilBar(): void {
    if (this.utilHovered || this.utilFocused) return;
    this.utilGroupEl.classList.add('is-auto-hidden');
  }

  private scheduleUtilAutoHide(delayMs: number): void {
    this.clearUtilHideTimer();
    this.showUtilBar();
    this.utilHideTimer = window.setTimeout(() => {
      this.utilHideTimer = null;
      this.hideUtilBar();
    }, delayMs);
  }

  private handleUtilMouseEnter(): void {
    this.utilHovered = true;
    this.clearUtilHideTimer();
    this.showUtilBar();
  }

  private handleUtilMouseLeave(): void {
    this.utilHovered = false;
    this.clearUtilHideTimer();
    this.utilHideTimer = window.setTimeout(() => {
      this.utilHideTimer = null;
      this.hideUtilBar();
    }, 250);
  }

  private handleUtilFocusIn(): void {
    this.utilFocused = true;
    this.clearUtilHideTimer();
    this.showUtilBar();
  }

  private handleUtilFocusOut(e: FocusEvent): void {
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && this.utilDockEl.contains(nextTarget)) {
      return;
    }
    this.utilFocused = false;
    this.clearUtilHideTimer();
    this.utilHideTimer = window.setTimeout(() => {
      this.utilHideTimer = null;
      this.hideUtilBar();
    }, 250);
  }

  private handleUtilPointerDown(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      this.clearUtilHideTimer();
      this.showUtilBar();
      this.utilHideTimer = window.setTimeout(() => {
        this.utilHideTimer = null;
        this.hideUtilBar();
      }, 3000);
    }
  }

  private renderShareArt(colorIndex: number): void {
    this.currentShareColorIndex = colorIndex;
    const rect = this.shareArtSlot.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || 480));
    const h = Math.max(1, Math.round(rect.height || 400));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.shareArtCanvas.width = Math.round(w * dpr);
    this.shareArtCanvas.height = Math.round(h * dpr);
    const ctx = this.shareArtCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStaticShareCapsule(ctx, {
      width: w,
      height: h,
      colorIndex,
      giftImg: ensureGiftBoxImage(),
    });
  }

  private populateSharingContent(session: EventSession): void {
    const poolCounts = getPoolCounts(session.gifts, DEFAULT_CHAMBER_CAPACITY);
    const total = session.participants.length;
    const roundNum = Math.min(session.currentRoundIndex + 1, total);
    const record = getLatestRecord(session);
    const next = getNextDrawer(session);

    this.topProgressPill.textContent = `第 ${roundNum} / ${total} 位 · 剩余 ${poolCounts.totalRemaining} 份`;

    if (record) {
      this.shareDrawerNameEl.textContent = record.drawerName;
      this.shareGiftNameEl.textContent = record.giftName;
      this.shareGiftNameEl.className = `share-gift-name ${getGiftScaleClass(
        countGraphemes(record.giftName),
      )}`;
      this.shareDonorNameEl.textContent = record.donorName;

      if (record.donorId === record.drawerId) {
        this.shareStoryPromptEl.textContent = '抽中了自己的礼物，请本人分享选礼故事';
      } else if (next && record.donorId === next.id) {
        this.shareStoryPromptEl.textContent = '听听ta的选礼故事 · 分享完请留在台上';
      } else {
        this.shareStoryPromptEl.textContent = '听听ta的选礼故事';
      }
    }

    if (next) {
      this.shareNextLabelEl.textContent = '下一位抽奖人';
      this.shareNextNameEl.hidden = false;
      this.shareNextNameEl.textContent = next.name;
      this.holdBtn.setLabel('长按进入下一位');
    } else {
      this.shareNextLabelEl.textContent = '全部礼物已抽完 · 保留分享时间';
      this.shareNextNameEl.hidden = true;
      this.shareNextNameEl.textContent = '';
      this.holdBtn.setLabel('长按查看结果汇总');
    }
  }

  /**
   * Executes the unified 4.8s standard (or 0.85s reducedMotion) draw reveal:
   * Phase 1 (0.00->2.95s): GachaponScene chamber swirl -> hole drop -> chute bounce & pause
   * Phase 2 (2.95->4.80s): RevealOverlay zoom -> level seam -> open shell -> gift box rise -> glide to share slot
   */
  async playFullDrawReveal(options: {
    readonly nextSession: EventSession;
    readonly totalBeforeDraw: number;
    readonly totalAfterDraw: number;
    readonly reducedMotion: boolean;
    readonly onColorSelected: (colorIndex: number) => void;
  }): Promise<number> {
    const token = ++this.activeRevealToken;
    this.isRevealOverlayActive = true;
    this.populateSharingContent(options.nextSession);

    // Pre-lay out sharingLayer invisibly so getBoundingClientRect() returns the real slot size
    this.sharingLayer.hidden = false;
    this.sharingLayer.classList.add('is-reveal-measuring');
    this.sharingLayer.classList.remove('is-reveal-fading');
    this.shareArtCanvas.style.visibility = 'hidden';
    this.shareRightColEl.style.opacity = '0';
    this.shareBottomBarEl.style.opacity = '0';
    this.topProgressPill.style.opacity = '0';

    let selectedColor = 0;
    this.scene.setOnColorSelected((color: number) => {
      selectedColor = color;
      this.currentShareColorIndex = color;
      options.onColorSelected(color);
    });

    const snapshot = await this.scene.playChamberToChute({
      totalBeforeDraw: options.totalBeforeDraw,
      totalAfterDraw: options.totalAfterDraw,
      reducedMotion: options.reducedMotion,
    });
    this.scene.setOnColorSelected(undefined);

    if (token !== this.activeRevealToken) {
      return selectedColor;
    }

    selectedColor = snapshot.colorIndex;
    this.currentShareColorIndex = selectedColor;

    await new Promise<void>((resolve) => {
      this.revealOverlay.start(snapshot, {
        reducedMotion: options.reducedMotion,
        callbacks: {
          getTargetRect: () => this.shareArtSlot.getBoundingClientRect(),
          onSharingFadeStart: (_color, progress) => {
            if (token !== this.activeRevealToken) return;
            if (progress > 0) {
              this.readyLayer.hidden = true;
              this.topProgressPill.hidden = false;
              this.sharingLayer.classList.remove('is-reveal-measuring');
              this.sharingLayer.classList.add('is-reveal-fading');
              this.shareRightColEl.style.opacity = String(progress);
              this.shareBottomBarEl.style.opacity = String(progress);
              this.topProgressPill.style.opacity = String(progress);
            }
          },
          onComplete: (finalColor) => {
            if (token === this.activeRevealToken) {
              this.isRevealOverlayActive = false;
              this.sharingLayer.classList.remove('is-reveal-measuring', 'is-reveal-fading');
              this.shareRightColEl.style.opacity = '';
              this.shareBottomBarEl.style.opacity = '';
              this.topProgressPill.style.opacity = '';
              this.shareArtCanvas.style.visibility = '';
              this.renderShareArt(finalColor);
            }
            resolve();
          },
        },
      });
    });

    return selectedColor;
  }

  setInputInteractive(interactive: boolean, isAnimating: boolean): void {
    this.scene.setKnobEnabled(interactive && !isAnimating);
    this.knobCalloutEl.classList.toggle('is-muted', !interactive || isAnimating);
    // The sharing screen button already requires a deliberate hold, so never freeze it during quiet cooldown.
    this.holdBtn.setDisabled(isAnimating);
  }

  sync(options: {
    readonly session: EventSession;
    readonly isAnimating: boolean;
    readonly inputReady: boolean;
    readonly soundEnabled: boolean;
    readonly reducedMotion: boolean;
    readonly shareColorIndex?: number;
  }): void {
    const {
      session,
      isAnimating,
      inputReady,
      soundEnabled,
      reducedMotion,
      shareColorIndex,
    } = options;
    const isRehearsal = session.mode === 'rehearsal';

    this.element.classList.toggle('is-rehearsal', isRehearsal);
    this.element.classList.toggle('is-reduced-motion', reducedMotion);
    this.rehearsalBadge.hidden = !isRehearsal;
    this.instantFinishBtn.hidden = !isRehearsal;

    const exitBtn = this.element.querySelector(
      '[data-testid="exit-rehearsal-btn"]',
    ) as HTMLButtonElement | null;
    if (exitBtn) exitBtn.hidden = !isRehearsal;

    this.titleTextEl.textContent = session.title;
    this.soundBtn.textContent = soundEnabled ? '音效开' : '音效关';
    this.motionBtn.textContent = reducedMotion ? '低动态' : '标准动效';

    const poolCounts = getPoolCounts(session.gifts, DEFAULT_CHAMBER_CAPACITY);
    const summary = getRemainingGiftSummary(session.gifts);
    const total = session.participants.length;
    const roundNum = Math.min(session.currentRoundIndex + 1, total);

    // Show Ready screen during 'ready' and while 'animating' (before overlay fade-in)
    const showReady = session.phase === 'ready' || isAnimating;
    this.readyLayer.hidden = !showReady;
    if (!this.isRevealOverlayActive) {
      this.sharingLayer.hidden = showReady;
      this.sharingLayer.classList.remove('is-reveal-measuring', 'is-reveal-fading');
      this.shareArtCanvas.style.visibility = '';
      this.shareRightColEl.style.opacity = '';
      this.shareBottomBarEl.style.opacity = '';
      this.topProgressPill.style.opacity = '';
      this.topProgressPill.hidden = showReady;
    }

    if (showReady) {
      const current = getCurrentDrawer(session);
      const next = getNextDrawer(session);
      const currentName = current?.name ?? '';

      this.currentNameEl.textContent = currentName;
      this.currentNameEl.className = `ready-current-name ${getNameScaleClass(
        countGraphemes(currentName),
      )}`;

      this.roundPillEl.textContent = isRehearsal
        ? `演练 · 第 ${roundNum} / ${total} 位`
        : `第 ${roundNum} / ${total} 位`;

      if (next) {
        this.nextReadyRowEl.hidden = false;
        this.nextReadyNameEl.textContent = next.name;
      } else {
        this.nextReadyRowEl.hidden = false;
        this.nextReadyNameEl.textContent = '（最后一位）';
      }

      this.giftListPanel.update({
        summary,
        poolCounts,
        showRemainingList: session.rules.showRemainingList,
        reducedMotion,
      });

      this.scene.syncState({
        remainingCount: poolCounts.totalRemaining,
        chamberCapacity: DEFAULT_CHAMBER_CAPACITY,
        interactive: inputReady && !isAnimating,
        reducedMotion,
        soundEnabled,
      });
    } else {
      // Static sharing screen (same color as reveal or restored from appearanceStore)
      this.populateSharingContent(session);
      const colorToDraw = shareColorIndex ?? this.currentShareColorIndex;
      this.renderShareArt(colorToDraw);
    }

    this.setInputInteractive(inputReady, isAnimating);
  }

  destroy(): void {
    this.activeRevealToken += 1;
    this.isRevealOverlayActive = false;
    this.clearUtilHideTimer();
    window.removeEventListener('resize', this.onResizeShareBound);
    this.utilDockEl.removeEventListener('mouseenter', this.onUtilMouseEnterBound);
    this.utilDockEl.removeEventListener('mouseleave', this.onUtilMouseLeaveBound);
    this.utilDockEl.removeEventListener('focusin', this.onUtilFocusInBound);
    this.utilDockEl.removeEventListener('focusout', this.onUtilFocusOutBound);
    this.utilDockEl.removeEventListener('pointerdown', this.onUtilPointerDownBound);
    this.revealOverlay.destroy();
    this.scene.destroy();
    this.giftListPanel.destroy();
    this.holdBtn.destroy();
  }
}
