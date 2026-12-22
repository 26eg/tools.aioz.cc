// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { DrawInvariantError } from '../core/derangement';
import { CryptoRandomSource, type RandomSource } from '../core/random';
import { buildRehearsalEntries } from '../core/rehearsal';
import {
  advanceFromSharing,
  completeRehearsalInstantly,
  confirmOrderReveal,
  createSession,
  getPoolCounts,
  markSessionExported,
  performDraw,
} from '../core/session';
import {
  DEFAULT_CHAMBER_CAPACITY,
  DEFAULT_PRESENTER_KEYS,
  type EventSession,
} from '../core/types';
import { generateResultCsv, triggerCsvDownload } from '../io/csv';
import { SoundEffects } from '../scene/sound';
import {
  clearSessionColors,
  resolveRoundColor,
  saveRoundColor,
} from '../storage/appearanceStore';
import {
  IndexedDbSessionStorage,
  StorageError,
  type SessionStorageAdapter,
} from '../storage/idb';
import { clearChildren } from './dom';
import { InputGuard } from './inputGuard';
import { ModalManager } from './modal';
import { OrderRevealView } from './orderRevealView';
import { SetupView, type SetupConfigDraft } from './setupView';
import { StageView } from './stageView';
import { SummaryView } from './summaryView';

type ScreenKind = 'setup' | 'order_reveal' | 'stage' | 'summary';

function detectSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class LotteryApp {
  private readonly root: HTMLElement;
  private readonly storage: SessionStorageAdapter;
  private readonly rng: RandomSource;
  private readonly sound = new SoundEffects();
  private readonly modal: ModalManager;
  private readonly inputGuard: InputGuard;

  private screen: ScreenKind = 'setup';
  private savedFormalSession: EventSession | null = null;
  private activeSession: EventSession | null = null;
  private displaySessionDuringAnimation: EventSession | null = null;
  private isAnimating = false;
  private transitionInFlight = false;
  private presenterCaptureActive = false;
  private currentShareColorIndex = 0;

  private setupView: SetupView | null = null;
  private orderRevealView: OrderRevealView | null = null;
  private stageView: StageView | null = null;
  private summaryView: SummaryView | null = null;
  private unsubscribeSync: (() => void) | null = null;

  private readonly draft: SetupConfigDraft = {
    title: '',
    orderMode: 'random',
    allowSelfDraw: false,
    showRemainingList: true,
    reducedMotion: detectSystemReducedMotion(),
    soundEnabled: true,
    presenterKeys: [...DEFAULT_PRESENTER_KEYS],
    importResult: null,
    importedFileName: '',
  };

  constructor(
    root: HTMLElement,
    options?: {
      readonly storage?: SessionStorageAdapter;
      readonly rng?: RandomSource;
      readonly quietMs?: number;
    },
  ) {
    this.root = root;
    this.storage = options?.storage ?? new IndexedDbSessionStorage();
    this.rng = options?.rng ?? new CryptoRandomSource();
    this.sound.setEnabled(this.draft.soundEnabled);

    this.modal = new ModalManager();
    this.inputGuard = new InputGuard({
      quietMs: options?.quietMs ?? 600,
      getPresenterKeys: () =>
        this.activeSession?.presenterKeys ?? this.draft.presenterKeys,
      isModalOpen: () => this.modal.isOpen(),
      isCaptureMode: () => this.presenterCaptureActive,
      onPresenterKey: () => this.handlePresenterAdvance(),
      onQuietChange: (ready) => {
        if (this.screen === 'stage' && this.stageView) {
          this.stageView.setInputInteractive(ready, this.isAnimating);
        }
      },
    });
  }

  async init(): Promise<void> {
    try {
      this.savedFormalSession = await this.storage.loadActive();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '读取本地进度失败。';
      this.modal.show({
        title: '本地存储提示',
        message: `${msg} 您仍可查看界面，但正式抽奖前请确认浏览器允许 IndexedDB 存储。`,
        actions: [{ label: '知道了', variant: 'primary', onClick: () => {} }],
      });
    }

    this.unsubscribeSync = this.storage.subscribeExternalChange(() => {
      void this.handleExternalTabChange();
    });

    this.renderSetupScreen();
  }

  destroy(): void {
    this.unsubscribeSync?.();
    this.inputGuard.destroy();
    this.teardownActiveViews();
  }

  private teardownActiveViews(): void {
    this.displaySessionDuringAnimation = null;
    this.setupView?.destroy();
    this.setupView = null;
    this.orderRevealView?.destroy();
    this.orderRevealView = null;
    this.stageView?.destroy();
    this.stageView = null;
    this.summaryView = null;
    clearChildren(this.root);
  }

  private async handleExternalTabChange(): Promise<void> {
    try {
      const latest = await this.storage.loadActive();
      this.savedFormalSession = latest;
      if (this.screen === 'setup' && this.setupView) {
        this.setupView.updateSavedSession(latest);
        return;
      }
      if (
        this.activeSession &&
        this.activeSession.mode === 'formal' &&
        (!latest ||
          latest.sessionId !== this.activeSession.sessionId ||
          latest.version !== this.activeSession.version)
      ) {
        this.modal.show({
          title: '检测到其他标签页已更新进度',
          message:
            '为防止同一轮重复抽取，当前页面已暂停操作。请点击「同步最新进度」载入最新已保存状态。',
          actions: [
            {
              label: '同步最新进度',
              variant: 'primary',
              onClick: () => {
                this.activeSession = latest;
                if (!latest) {
                  this.renderSetupScreen();
                } else if (latest.phase === 'order_reveal') {
                  this.renderOrderRevealScreen();
                } else if (latest.phase === 'summary') {
                  this.renderSummaryScreen();
                } else {
                  this.renderStageScreen(true);
                }
              },
            },
          ],
        });
      }
    } catch {
      // Ignore background sync read errors
    }
  }

  private renderSetupScreen(): void {
    this.teardownActiveViews();
    this.screen = 'setup';
    this.displaySessionDuringAnimation = null;
    this.isAnimating = false;
    this.transitionInFlight = false;
    this.inputGuard.resetToReady();

    this.setupView = new SetupView(this.draft, this.savedFormalSession, {
      onResumeSaved: () => void this.resumeSavedFormal(),
      onExportSaved: () => {
        if (this.savedFormalSession) {
          this.exportSessionCsv(this.savedFormalSession, false);
        }
      },
      onRequestClearSaved: () => this.confirmClearFormalSession(),
      onStartFormal: (draft) => this.handleStartFormalRequest(draft),
      onStartRehearsal: (draft) => this.startRehearsal(draft),
      onToggleReducedMotion: (enabled) => {
        this.draft.reducedMotion = enabled;
      },
      onToggleSound: (enabled) => {
        this.draft.soundEnabled = enabled;
        this.sound.setEnabled(enabled);
      },
      onToggleFullscreen: () => void this.toggleFullscreen(),
      onPresenterCaptureChange: (capturing) => {
        this.presenterCaptureActive = capturing;
      },
    });

    this.root.appendChild(this.setupView.element);
  }

  private renderOrderRevealScreen(): void {
    if (!this.activeSession) {
      this.renderSetupScreen();
      return;
    }

    this.teardownActiveViews();
    this.screen = 'order_reveal';
    this.displaySessionDuringAnimation = null;
    this.isAnimating = false;
    this.transitionInFlight = false;
    this.inputGuard.resetToReady();

    this.orderRevealView = new OrderRevealView(
      this.activeSession,
      this.draft.reducedMotion,
      {
        onConfirmStart: () => void this.handleConfirmOrderReveal(),
        onBackToSetup: () => {
          if (this.activeSession?.mode === 'rehearsal') {
            this.exitRehearsal();
          } else {
            this.renderSetupScreen();
          }
        },
        onInstantFinishRehearsal: () => this.handleRehearsalInstantFinish(),
      },
    );

    this.root.appendChild(this.orderRevealView.element);
  }

  private renderStageScreen(armQuiet: boolean): void {
    if (!this.activeSession) {
      this.renderSetupScreen();
      return;
    }

    this.teardownActiveViews();
    this.screen = 'stage';
    this.displaySessionDuringAnimation = null;
    this.isAnimating = false;
    this.transitionInFlight = false;

    this.stageView = new StageView(this.sound, {
      onTriggerDraw: () => void this.handleTriggerDraw(),
      onAdvanceNext: () => void this.handleAdvanceNext(),
      onToggleSound: () => {
        this.draft.soundEnabled = !this.draft.soundEnabled;
        this.sound.setEnabled(this.draft.soundEnabled);
        this.syncStage();
      },
      onToggleReducedMotion: () => {
        this.draft.reducedMotion = !this.draft.reducedMotion;
        this.syncStage();
      },
      onToggleFullscreen: () => void this.toggleFullscreen(),
      onBackToSetup: () => {
        if (this.isAnimating || this.transitionInFlight) return;
        if (this.activeSession?.mode === 'rehearsal') {
          this.exitRehearsal();
        } else {
          this.renderSetupScreen();
        }
      },
      onExitRehearsal: () => this.exitRehearsal(),
      onInstantFinishRehearsal: () => this.handleRehearsalInstantFinish(),
    });

    this.root.appendChild(this.stageView.element);

    if (armQuiet) {
      this.inputGuard.armQuietPeriod();
    } else {
      this.inputGuard.resetToReady();
    }

    this.syncStage();
  }

  private renderSummaryScreen(): void {
    if (!this.activeSession) {
      this.renderSetupScreen();
      return;
    }

    this.teardownActiveViews();
    this.screen = 'summary';
    this.displaySessionDuringAnimation = null;
    this.isAnimating = false;
    this.transitionInFlight = false;
    this.inputGuard.resetToReady();

    const session = this.activeSession;
    this.summaryView = new SummaryView(session, {
      onExportCsv: () => void this.exportSessionCsv(session, true),
      onRequestClearSession: () => this.confirmClearFormalSession(),
      onExitRehearsal: () => this.exitRehearsal(),
      onBackToSetup: () => this.renderSetupScreen(),
    });

    this.root.appendChild(this.summaryView.element);
  }

  private syncStage(): void {
    if (!this.stageView || !this.activeSession) return;
    const displaySession =
      this.isAnimating && this.displaySessionDuringAnimation
        ? this.displaySessionDuringAnimation
        : this.activeSession;
    const roundNum = Math.min(
      displaySession.currentRoundIndex + 1,
      displaySession.participants.length,
    );
    const shareColorIndex =
      displaySession.phase === 'sharing'
        ? resolveRoundColor(displaySession.sessionId, roundNum)
        : this.currentShareColorIndex;
    this.stageView.sync({
      session: displaySession,
      isAnimating: this.isAnimating,
      inputReady: this.inputGuard.isQuietReady(),
      soundEnabled: this.draft.soundEnabled,
      reducedMotion: this.draft.reducedMotion,
      shareColorIndex,
    });
  }

  private async resumeSavedFormal(): Promise<void> {
    try {
      const latest = await this.storage.loadActive();
      this.savedFormalSession = latest;
      if (!latest) {
        this.renderSetupScreen();
        return;
      }
      this.activeSession = latest;
      if (latest.phase === 'order_reveal') {
        this.renderOrderRevealScreen();
      } else if (latest.phase === 'summary') {
        this.renderSummaryScreen();
      } else {
        this.renderStageScreen(true);
      }
    } catch (err) {
      this.showErrorModal(
        '恢复失败',
        err instanceof Error ? err.message : '无法读取本地保存的场次。',
      );
    }
  }

  private handleStartFormalRequest(draft: SetupConfigDraft): void {
    const entries = draft.importResult?.entries ?? [];
    if (entries.length === 0 || (draft.importResult?.errors.length ?? 0) > 0) {
      return;
    }

    if (this.savedFormalSession) {
      const replaceTarget = {
        sessionId: this.savedFormalSession.sessionId,
        version: this.savedFormalSession.version,
      };
      this.modal.show({
        title: '覆盖已有正式场次？',
        message: `本机已存在「${this.savedFormalSession.title}」（已完成 ${this.savedFormalSession.records.length}/${this.savedFormalSession.participants.length} 轮）。开始新场次前，建议先导出旧场次记录。确定覆盖吗？`,
        actions: [
          { label: '取消', variant: 'secondary', onClick: () => {} },
          {
            label: '确认开始新场次',
            variant: 'danger',
            onClick: () => void this.startFormalSession(draft, replaceTarget),
          },
        ],
      });
      return;
    }

    void this.startFormalSession(draft);
  }

  private async startFormalSession(
    draft: SetupConfigDraft,
    replaceTarget?: { readonly sessionId: string; readonly version: number },
  ): Promise<void> {
    const entries = draft.importResult?.entries ?? [];
    try {
      const session = createSession(
        {
          title: draft.title,
          mode: 'formal',
          rules: {
            allowSelfDraw: draft.allowSelfDraw,
            showRemainingList: draft.showRemainingList,
            orderMode: draft.orderMode,
          },
          entries,
          presenterKeys: draft.presenterKeys,
        },
        this.rng,
      );
      if (replaceTarget) {
        await this.storage.replaceActive(
          replaceTarget.sessionId,
          replaceTarget.version,
          session,
        );
        clearSessionColors(replaceTarget.sessionId);
      } else {
        await this.storage.saveNewActive(session);
      }
      this.savedFormalSession = session;
      this.activeSession = session;
      this.renderOrderRevealScreen();
    } catch (err) {
      if (err instanceof StorageError) {
        this.handleStorageError(err);
        return;
      }
      this.showErrorModal(
        '无法开场',
        err instanceof Error ? err.message : '保存新场次失败，请重试。',
      );
    }
  }

  private startRehearsal(draft: SetupConfigDraft): void {
    const entries = buildRehearsalEntries();
    const session = createSession(
      {
        title: draft.title.trim() || '礼物交换',
        mode: 'rehearsal',
        rules: {
          allowSelfDraw: draft.allowSelfDraw,
          showRemainingList: draft.showRemainingList,
          orderMode: draft.orderMode,
        },
        entries,
        presenterKeys: draft.presenterKeys,
      },
      this.rng,
    );
    this.activeSession = session;
    this.renderOrderRevealScreen();
  }

  private async handleConfirmOrderReveal(): Promise<void> {
    if (this.screen !== 'order_reveal' || !this.activeSession) return;
    if (this.activeSession.phase !== 'order_reveal') return;
    if (this.transitionInFlight) return;
    if (this.orderRevealView && !this.orderRevealView.isReady()) return;

    this.transitionInFlight = true;
    const prevSession = this.activeSession;
    const nextSession = confirmOrderReveal(prevSession);

    if (prevSession.mode === 'formal') {
      try {
        await this.storage.commitTransition(
          prevSession.sessionId,
          prevSession.version,
          prevSession.currentRoundIndex,
          nextSession,
        );
        this.savedFormalSession = nextSession;
      } catch (err) {
        this.transitionInFlight = false;
        this.handleStorageError(err);
        return;
      }
    }

    this.activeSession = nextSession;
    this.transitionInFlight = false;
    this.renderStageScreen(true);
  }

  private exitRehearsal(): void {
    if (this.activeSession?.mode === 'rehearsal') {
      this.activeSession = null;
    }
    this.renderSetupScreen();
  }

  private handleRehearsalInstantFinish(): void {
    if (!this.activeSession || this.activeSession.mode !== 'rehearsal') return;
    if (this.transitionInFlight) return;

    this.transitionInFlight = true;
    try {
      const completed = completeRehearsalInstantly(this.activeSession, this.rng);
      this.activeSession = completed;
      this.isAnimating = false;
      this.transitionInFlight = false;
      this.renderSummaryScreen();
    } catch (err) {
      this.transitionInFlight = false;
      this.showErrorModal(
        '演练快速结算失败',
        err instanceof Error ? err.message : '无法完成演练结算。',
      );
    }
  }

  private handlePresenterAdvance(): void {
    if (!this.activeSession) return;
    if (this.screen === 'order_reveal') {
      if (this.orderRevealView?.isReady() && !this.transitionInFlight) {
        void this.handleConfirmOrderReveal();
      }
      return;
    }
    if (this.screen !== 'stage') return;
    if (this.isAnimating || this.transitionInFlight) return;
    if (!this.inputGuard.isQuietReady()) return;

    if (this.activeSession.phase === 'ready') {
      void this.handleTriggerDraw();
    } else if (this.activeSession.phase === 'sharing') {
      void this.handleAdvanceNext();
    }
  }

  private async handleTriggerDraw(): Promise<void> {
    if (this.screen !== 'stage' || !this.activeSession) return;
    if (this.activeSession.phase !== 'ready') return;
    if (this.isAnimating || this.transitionInFlight) return;
    if (!this.inputGuard.isQuietReady()) return;

    this.transitionInFlight = true;
    const prevSession = this.activeSession;
    const beforeCounts = getPoolCounts(prevSession.gifts, DEFAULT_CHAMBER_CAPACITY);

    let nextSession: EventSession;
    try {
      const result = performDraw(prevSession, this.rng);
      nextSession = result.nextSession;
    } catch (err) {
      this.transitionInFlight = false;
      const msg =
        err instanceof DrawInvariantError
          ? err.message
          : '抽取过程出现异常，已暂停。';
      this.showErrorModal('抽奖已暂停', msg);
      return;
    }

    // Persist atomically BEFORE playing animation so crashes/reloads recover the locked result
    if (prevSession.mode === 'formal') {
      try {
        await this.storage.commitTransition(
          prevSession.sessionId,
          prevSession.version,
          prevSession.currentRoundIndex,
          nextSession,
        );
        this.savedFormalSession = nextSession;
      } catch (err) {
        this.transitionInFlight = false;
        this.handleStorageError(err);
        return;
      }
    }

    this.activeSession = nextSession;
    this.displaySessionDuringAnimation = prevSession;
    this.isAnimating = true;
    this.transitionInFlight = false;
    this.syncStage();

    const afterCounts = getPoolCounts(nextSession.gifts, DEFAULT_CHAMBER_CAPACITY);
    const targetSessionId = nextSession.sessionId;
    const targetRound = nextSession.currentRoundIndex + 1;
    const stageRef = this.stageView;

    try {
      if (stageRef) {
        const finalColor = await stageRef.playFullDrawReveal({
          nextSession,
          totalBeforeDraw: beforeCounts.totalRemaining,
          totalAfterDraw: afterCounts.totalRemaining,
          reducedMotion: this.draft.reducedMotion,
          onColorSelected: (color) => {
            if (
              this.screen !== 'stage' ||
              this.stageView !== stageRef ||
              this.activeSession?.sessionId !== targetSessionId
            ) {
              return;
            }
            this.currentShareColorIndex = color;
            saveRoundColor(targetSessionId, targetRound, color);
          },
        });
        if (this.stageView === stageRef && this.activeSession?.sessionId === targetSessionId) {
          this.currentShareColorIndex = finalColor;
          saveRoundColor(targetSessionId, targetRound, finalColor);
        }
      }
    } catch {
      // If animation fails, immediately show the already-locked result without re-drawing
    }

    if (
      this.screen !== 'stage' ||
      !this.activeSession ||
      this.stageView !== stageRef ||
      this.activeSession.sessionId !== targetSessionId
    ) {
      return;
    }
    this.displaySessionDuringAnimation = null;
    this.isAnimating = false;
    this.inputGuard.armQuietPeriod();
    this.syncStage();
  }

  private async handleAdvanceNext(): Promise<void> {
    if (this.screen !== 'stage' || !this.activeSession) return;
    if (this.activeSession.phase !== 'sharing') return;
    if (this.isAnimating || this.transitionInFlight) return;

    this.transitionInFlight = true;
    const prevSession = this.activeSession;
    const nextSession = advanceFromSharing(prevSession);

    if (prevSession.mode === 'formal') {
      try {
        await this.storage.commitTransition(
          prevSession.sessionId,
          prevSession.version,
          prevSession.currentRoundIndex,
          nextSession,
        );
        this.savedFormalSession = nextSession;
      } catch (err) {
        this.transitionInFlight = false;
        this.handleStorageError(err);
        return;
      }
    }

    this.sound.playAdvance();
    this.activeSession = nextSession;
    this.transitionInFlight = false;

    if (nextSession.phase === 'summary') {
      this.renderSummaryScreen();
    } else {
      this.inputGuard.armQuietPeriod();
      this.syncStage();
    }
  }

  private async exportSessionCsv(
    session: EventSession,
    promptClearAfter: boolean,
  ): Promise<void> {
    const csv = generateResultCsv(session.records);
    const safeTitle = (session.title || '礼物交换').replace(/[\\/:*?"<>|]/g, '_');
    const suffix = session.mode === 'rehearsal' ? '-演练结果' : '-抽奖结果';
    triggerCsvDownload(`${safeTitle}${suffix}.csv`, csv);

    if (session.mode === 'formal') {
      try {
        const marked = markSessionExported(session);
        await this.storage.commitTransition(
          session.sessionId,
          session.version,
          session.currentRoundIndex,
          marked,
        );
        this.savedFormalSession = marked;
        if (this.activeSession?.sessionId === marked.sessionId) {
          this.activeSession = marked;
        }
        if (this.screen === 'summary') {
          this.renderSummaryScreen();
        }
      } catch {
        // Export already succeeded; ignore metadata update error
      }

      if (promptClearAfter) {
        this.modal.show({
          title: 'CSV 结果已导出',
          message:
            '请先打开已下载的 CSV 文件核对名单与礼物记录。确认无误后，是否清除本机保存的本场数据？系统不会自动删除。',
          actions: [
            { label: '暂不清除（保留记录）', variant: 'secondary', onClick: () => {} },
            {
              label: '确认清除本场数据',
              variant: 'danger',
              onClick: () => void this.clearFormalSession(),
            },
          ],
        });
      }
    }
  }

  private confirmClearFormalSession(): void {
    if (!this.savedFormalSession) return;
    this.modal.show({
      title: '确认清除本场数据？',
      message: `将从本机浏览器移除「${this.savedFormalSession.title}」的进度与抽奖记录，此操作不可撤销。建议先确认已完成 CSV 导出。`,
      actions: [
        { label: '取消', variant: 'secondary', onClick: () => {} },
        {
          label: '确认清除',
          variant: 'danger',
          onClick: () => void this.clearFormalSession(),
        },
      ],
    });
  }

  private async clearFormalSession(): Promise<void> {
    const oldSessionId = this.savedFormalSession?.sessionId;
    try {
      await this.storage.clearActive(
        this.savedFormalSession?.sessionId,
        this.savedFormalSession?.version,
      );
      if (oldSessionId) {
        clearSessionColors(oldSessionId);
      }
      this.savedFormalSession = null;
      if (this.activeSession?.mode === 'formal') {
        this.activeSession = null;
      }
      this.renderSetupScreen();
    } catch (err) {
      if (err instanceof StorageError) {
        this.handleStorageError(err);
        return;
      }
      this.showErrorModal(
        '清除失败',
        err instanceof Error ? err.message : '无法清除本地存储记录。',
      );
    }
  }

  private handleStorageError(err: unknown): void {
    if (err instanceof StorageError && err.code === 'CONFLICT') {
      this.modal.show({
        title: '状态冲突，已暂停操作',
        message: err.message,
        actions: [
          {
            label: '重新加载已保存进度',
            variant: 'primary',
            onClick: () => void this.resumeSavedFormal(),
          },
        ],
      });
      return;
    }
    this.showErrorModal(
      '本地保存失败，已暂停抽奖',
      err instanceof Error
        ? `${err.message} 本轮未生效，请检查浏览器存储空间后重试。`
        : '本地保存失败，本轮未生效。',
    );
  }

  private showErrorModal(title: string, message: string): void {
    this.modal.show({
      title,
      message,
      actions: [{ label: '我知道了', variant: 'primary', onClick: () => {} }],
    });
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection in headless or restricted browsers
    }
  }
}
