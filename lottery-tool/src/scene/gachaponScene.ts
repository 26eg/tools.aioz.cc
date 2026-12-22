// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import type { LotteryPlayAdapter, PlayModeSceneState } from '../core/types';
import { drawClosedCapsule } from './capsulePainter';
import { MACHINE_CALIBRATION } from './machineCalibration';
import { GachaponPhysics, type CapsuleBall } from './physics';
import type { RevealStartSnapshot } from './revealOverlay';
import { SoundEffects } from './sound';

export interface GachaponSceneOptions {
  readonly onTriggerDraw: () => void;
  readonly sound: SoundEffects;
  readonly onColorSelected?: (colorIndex: number) => void;
}

interface DispenseState {
  active: boolean;
  elapsed: number;
  duration: number;
  reducedMotion: boolean;
  colorIndex: number;
  knobStartAngle: number;
  knobTargetAngle: number;
  knobSpinSpeed: number;
  capturedToHole: boolean;
  droppingIntoHole: boolean;
  poppedFromChamber: boolean;
  refillPending: boolean;
  refillDropped: boolean;
  soundPlayedTumble: boolean;
  soundPlayedBounce: boolean;
  chuteBallAngle: number;
  handedOff: boolean;
  resolve: ((snapshot: RevealStartSnapshot) => void) | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function easeInOutQuad(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

let cachedMachineImg: HTMLImageElement | null = null;
let machineImgReadyGlobal = false;
let machineLoadInFlight = false;
let machineRetryCount = 0;
let machineRetryTimer: number | null = null;
const MAX_MACHINE_RETRIES = 3;
const machineListeners = new Set<(img: HTMLImageElement) => void>();

/**
 * Preloads assets/machine.webp once with automatic retry on transient network errors.
 */
export function preloadMachineImage(
  onReady?: (img: HTMLImageElement) => void,
): HTMLImageElement | null {
  if (onReady && !machineImgReadyGlobal) {
    machineListeners.add(onReady);
  }
  if (machineImgReadyGlobal && cachedMachineImg) {
    return cachedMachineImg;
  }
  if (
    !machineLoadInFlight &&
    machineRetryTimer === null &&
    machineRetryCount <= MAX_MACHINE_RETRIES &&
    typeof Image !== 'undefined'
  ) {
    machineLoadInFlight = true;
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        cachedMachineImg = img;
        machineImgReadyGlobal = true;
        machineLoadInFlight = false;
        machineRetryCount = 0;
        for (const cb of Array.from(machineListeners)) {
          cb(img);
        }
        machineListeners.clear();
      }
    };
    img.onerror = () => {
      machineLoadInFlight = false;
      machineImgReadyGlobal = false;
      if (machineRetryCount < MAX_MACHINE_RETRIES) {
        machineRetryCount += 1;
        const delayMs = machineRetryCount * 1200;
        machineRetryTimer = window.setTimeout(() => {
          machineRetryTimer = null;
          preloadMachineImage();
        }, delayMs);
      } else {
        machineListeners.clear();
      }
    };
    img.src = './assets/machine.webp';
  }
  return machineImgReadyGlobal ? cachedMachineImg : null;
}

export class GachaponScene implements LotteryPlayAdapter {
  private readonly onTriggerDraw: () => void;
  private onColorSelected?: (colorIndex: number) => void;
  private readonly sound: SoundEffects;
  private readonly physics = new GachaponPhysics();

  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private machineImg: HTMLImageElement | null = null;
  private machineImgReady = false;

  private rafId = 0;
  private lastFrameTime = 0;
  private lightPhase = 0;

  private knobAngle = 0; // radians
  private knobTargetAngle = 0;
  private knobEnabled = true;
  private reducedMotion = false;
  private remainingCount = 0;
  private chamberCapacity = 50;

  // Pointer drag state for mechanical knob
  private activePointerId: number | null = null;
  private dragStartAngle = 0;
  private dragBaseKnobAngle = 0;
  private dragTotalDelta = 0;
  private dragStartClientX = 0;
  private dragStartClientY = 0;
  private knobHover = false;

  private dispense: DispenseState = {
    active: false,
    elapsed: 0,
    duration: 2.95,
    reducedMotion: false,
    colorIndex: 0,
    knobStartAngle: 0,
    knobTargetAngle: Math.PI,
    knobSpinSpeed: 10,
    capturedToHole: false,
    droppingIntoHole: false,
    poppedFromChamber: false,
    refillPending: false,
    refillDropped: false,
    soundPlayedTumble: false,
    soundPlayedBounce: false,
    chuteBallAngle: 0,
    handedOff: false,
    resolve: null,
  };

  private readonly handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
  private readonly handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
  private readonly handlePointerUpBound = (e: PointerEvent) => this.onPointerUp(e);
  private readonly handlePointerCancelBound = (e: PointerEvent) => this.onPointerCancel(e);
  private readonly handleLostPointerCaptureBound = (e: PointerEvent) =>
    this.onLostPointerCapture(e);
  private readonly handleWindowBlurBound = () => this.cancelActiveDrag();
  private readonly handleVisibilityChangeBound = () => {
    if (document.hidden) {
      this.cancelActiveDrag();
    }
  };
  private readonly handleResizeBound = () => this.resizeCanvas();

  constructor(options: GachaponSceneOptions) {
    this.onTriggerDraw = options.onTriggerDraw;
    this.onColorSelected = options.onColorSelected;
    this.sound = options.sound;
    this.preloadMachineSprite();
  }

  private preloadMachineSprite(): void {
    const ready = preloadMachineImage((img) => {
      this.machineImg = img;
      this.machineImgReady = true;
    });
    if (ready) {
      this.machineImg = ready;
      this.machineImgReady = true;
    }
  }

  mount(container: HTMLElement): void {
    this.unmount();
    this.container = container;

    const canvas = document.createElement('canvas');
    canvas.className = 'gachapon-canvas';
    canvas.setAttribute('aria-label', '扭蛋机互动区域');
    container.appendChild(canvas);
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    canvas.addEventListener(
      'lostpointercapture',
      this.handleLostPointerCaptureBound,
    );
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('pointercancel', this.handlePointerCancelBound);
    window.addEventListener('blur', this.handleWindowBlurBound);
    document.addEventListener(
      'visibilitychange',
      this.handleVisibilityChangeBound,
    );
    window.addEventListener('resize', this.handleResizeBound);

    this.resizeCanvas();
    this.lastFrameTime = performance.now();
    this.startLoop();
  }

  private unmount(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.cancelActiveDrag();
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.handlePointerDownBound);
      this.canvas.removeEventListener(
        'lostpointercapture',
        this.handleLostPointerCaptureBound,
      );
      this.canvas.remove();
      this.canvas = null;
    }
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('pointercancel', this.handlePointerCancelBound);
    window.removeEventListener('blur', this.handleWindowBlurBound);
    document.removeEventListener(
      'visibilitychange',
      this.handleVisibilityChangeBound,
    );
    window.removeEventListener('resize', this.handleResizeBound);
    this.ctx = null;
    this.container = null;
  }

  destroy(): void {
    if (this.dispense.resolve) {
      const r = this.dispense.resolve;
      const snap = this.buildChuteHandoffSnapshot(this.dispense.colorIndex);
      this.dispense.resolve = null;
      this.dispense.active = false;
      r(snap);
    }
    this.unmount();
  }

  syncState(state: PlayModeSceneState): void {
    this.remainingCount = state.remainingCount;
    this.chamberCapacity = state.chamberCapacity;
    this.knobEnabled = state.interactive;
    this.reducedMotion = state.reducedMotion;
    this.sound.setEnabled(state.soundEnabled);
    if (!this.dispense.active) {
      this.physics.syncBallCount(Math.min(state.remainingCount, state.chamberCapacity));
    }
  }

  setOnColorSelected(listener?: (colorIndex: number) => void): void {
    this.onColorSelected = listener;
  }

  setKnobEnabled(enabled: boolean): void {
    this.knobEnabled = enabled;
    if (!enabled) {
      this.cancelActiveDrag();
    }
    if (this.canvas) {
      this.canvas.style.cursor = enabled && this.knobHover ? 'pointer' : 'default';
    }
  }

  /**
   * Plays Phase 1 (0.00 -> 2.95s): knob rotation -> bottom paddle wheel -> hole drop ->
   * realistic chute fall/bounce/roll/pause. Resolves with the exact CSS-space snapshot
   * of the capsule resting at the chute front so RevealOverlay takes over seamlessly.
   */
  playChamberToChute(options: {
    readonly totalBeforeDraw: number;
    readonly totalAfterDraw: number;
    readonly reducedMotion: boolean;
  }): Promise<RevealStartSnapshot> {
    if (this.dispense.resolve) {
      const oldResolve = this.dispense.resolve;
      this.dispense.resolve = null;
      oldResolve(this.buildChuteHandoffSnapshot(this.dispense.colorIndex));
    }

    const refillPending = options.totalBeforeDraw > this.chamberCapacity;
    this.sound.playKnobTurn();

    if (options.reducedMotion) {
      const colorIndex = this.physics.popLowestBall();
      this.onColorSelected?.(colorIndex);
      if (refillPending) {
        this.physics.dropRefillBall();
      }
      this.dispense.colorIndex = colorIndex;
      this.dispense.active = false;
      return Promise.resolve(this.buildChuteHandoffSnapshot(colorIndex));
    }

    const startAngle = this.knobAngle;
    const knobTargetAngle = startAngle + Math.PI;
    const knobSpinSpeed = 9.5;

    return new Promise<RevealStartSnapshot>((resolve) => {
      this.dispense = {
        active: true,
        elapsed: 0,
        duration: 2.95,
        reducedMotion: false,
        colorIndex: 0,
        knobStartAngle: startAngle,
        knobTargetAngle,
        knobSpinSpeed,
        capturedToHole: false,
        droppingIntoHole: false,
        poppedFromChamber: false,
        refillPending,
        refillDropped: false,
        soundPlayedTumble: false,
        soundPlayedBounce: false,
        chuteBallAngle: 0,
        handedOff: false,
        resolve,
      };
      this.knobTargetAngle = knobTargetAngle;
    });
  }

  /**
   * LotteryPlayAdapter compatibility method.
   */
  async playDrawAnimation(options: {
    readonly totalBeforeDraw: number;
    readonly totalAfterDraw: number;
    readonly reducedMotion: boolean;
  }): Promise<void> {
    await this.playChamberToChute(options);
  }

  private resizeCanvas(): void {
    if (!this.canvas || !this.container) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = MACHINE_CALIBRATION.logicalWidth;
    const H = MACHINE_CALIBRATION.logicalHeight;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private clientToLogical(clientX: number, clientY: number): { x: number; y: number } {
    if (!this.canvas) return { x: 0, y: 0 };
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * MACHINE_CALIBRATION.logicalWidth,
      y: ((clientY - rect.top) / rect.height) * MACHINE_CALIBRATION.logicalHeight,
    };
  }

  private isInsideKnob(lx: number, ly: number): boolean {
    const kx = MACHINE_CALIBRATION.knob.cx * MACHINE_CALIBRATION.logicalWidth;
    const ky = MACHINE_CALIBRATION.knob.cy * MACHINE_CALIBRATION.logicalHeight;
    const kr = MACHINE_CALIBRATION.knob.radius * MACHINE_CALIBRATION.logicalWidth;
    return Math.hypot(lx - kx, ly - ky) <= kr * 1.18;
  }

  private cancelActiveDrag(): void {
    if (this.activePointerId === null) return;
    const pointerId = this.activePointerId;
    this.activePointerId = null;
    this.dragTotalDelta = 0;
    this.knobTargetAngle = this.dragBaseKnobAngle;
    try {
      if (this.canvas?.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore capture release errors
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.knobEnabled || this.dispense.active) return;
    if (!e.isPrimary) return; // Only respond to primary touch/pointer
    if (this.activePointerId !== null) return; // Ignore secondary pointers
    if (e.button !== 0) return; // Only primary mouse button (left) or primary touch contact
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) return;

    const pt = this.clientToLogical(e.clientX, e.clientY);
    if (!this.isInsideKnob(pt.x, pt.y)) return;

    e.preventDefault();
    this.activePointerId = e.pointerId;
    const kx = MACHINE_CALIBRATION.knob.cx * MACHINE_CALIBRATION.logicalWidth;
    const ky = MACHINE_CALIBRATION.knob.cy * MACHINE_CALIBRATION.logicalHeight;
    this.dragStartAngle = Math.atan2(pt.y - ky, pt.x - kx);
    this.dragBaseKnobAngle = this.knobAngle;
    this.dragTotalDelta = 0;
    this.dragStartClientX = e.clientX;
    this.dragStartClientY = e.clientY;
    try {
      this.canvas?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  }

  private onPointerMove(e: PointerEvent): void {
    const pt = this.clientToLogical(e.clientX, e.clientY);
    const inside = this.isInsideKnob(pt.x, pt.y);
    if (inside !== this.knobHover) {
      this.knobHover = inside;
      if (this.canvas) {
        this.canvas.style.cursor =
          this.knobEnabled && !this.dispense.active && inside ? 'pointer' : 'default';
      }
    }

    if (this.activePointerId !== e.pointerId) return;
    if (!e.isPrimary) return;
    // Cancel if mouse left button was released outside window
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      this.cancelActiveDrag();
      return;
    }

    const kx = MACHINE_CALIBRATION.knob.cx * MACHINE_CALIBRATION.logicalWidth;
    const ky = MACHINE_CALIBRATION.knob.cy * MACHINE_CALIBRATION.logicalHeight;
    const dist = Math.hypot(pt.x - kx, pt.y - ky);
    const kr = MACHINE_CALIBRATION.knob.radius * MACHINE_CALIBRATION.logicalWidth;

    // Cancel drag if dragged far away from knob
    if (dist > kr * 2.4) {
      this.cancelActiveDrag();
      return;
    }

    const angle = Math.atan2(pt.y - ky, pt.x - kx);
    let delta = angle - this.dragStartAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.dragTotalDelta = delta;
    this.knobAngle = this.dragBaseKnobAngle + clamp(delta, -Math.PI * 0.75, Math.PI * 0.75);
    this.knobTargetAngle = this.knobAngle;
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    if (!e.isPrimary || e.button !== 0) {
      this.cancelActiveDrag();
      return;
    }
    const pointerId = this.activePointerId;
    this.activePointerId = null;
    try {
      if (this.canvas?.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore capture release errors
    }

    if (document.hidden) {
      this.knobTargetAngle = this.dragBaseKnobAngle;
      return;
    }

    const moveDist = Math.hypot(
      e.clientX - this.dragStartClientX,
      e.clientY - this.dragStartClientY,
    );
    const isTap = moveDist < 16;
    const isTurnedEnough = Math.abs(this.dragTotalDelta) >= 0.25;

    if (this.knobEnabled && !this.dispense.active && (isTap || isTurnedEnough)) {
      this.onTriggerDraw();
    } else {
      this.knobTargetAngle = this.dragBaseKnobAngle;
    }
  }

  private onPointerCancel(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    this.cancelActiveDrag();
  }

  private onLostPointerCapture(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    this.cancelActiveDrag();
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (document.hidden) {
        this.lastFrameTime = now;
        return;
      }
      const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
      this.lastFrameTime = now;
      this.update(dt);
      this.render();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private update(dt: number): void {
    this.lightPhase += dt * (this.dispense.active ? 7.5 : this.reducedMotion ? 0 : 1.4);

    if (this.activePointerId === null) {
      // Smoothly ease knob toward target angle
      this.knobAngle += (this.knobTargetAngle - this.knobAngle) * Math.min(1, dt * 10);
    }

    if (this.dispense.active) {
      this.dispense.elapsed += dt;
      const t = this.dispense.elapsed;
      const dur = this.dispense.duration;

      // 0.00 -> 0.35s: Knob continues spinning from release angle, driving paddle speed
      if (t <= 0.35) {
        const kp = easeOutCubic(t / 0.35);
        this.knobAngle =
          this.dispense.knobStartAngle +
          (this.dispense.knobTargetAngle - this.dispense.knobStartAngle) * kp;
        this.knobTargetAngle = this.knobAngle;
      }

      // 0.08 -> 1.48s: Immediate coherent vortex spin as the knob rotates, ramping quickly,
      // sustaining strong full-revolution churning, and decaying smoothly before 1.55s capture.
      if (t >= 0.08 && t <= 1.48) {
        if (!this.dispense.soundPlayedTumble) {
          this.dispense.soundPlayedTumble = true;
          this.sound.playTumbleClinks();
        }
        let speedEnvelope: number;
        if (t < 0.22) {
          speedEnvelope = 0.45 + 0.9 * Math.sin(((t - 0.08) / 0.14) * Math.PI * 0.5);
        } else if (t <= 1.18) {
          speedEnvelope = 1.35;
        } else {
          speedEnvelope = 1.35 * Math.max(0, 1 - (t - 1.18) / 0.3);
        }
        this.physics.drivePaddleWheel(dt, this.dispense.knobSpinSpeed * speedEnvelope);
      }

      // 1.55s: Select best bottom capsule near drop hole & record visual color immediately
      if (!this.dispense.capturedToHole && t >= 1.55) {
        this.dispense.capturedToHole = true;
        const captured = this.physics.beginCaptureToHole();
        if (captured) {
          this.dispense.colorIndex = captured.colorIndex;
          this.dispense.chuteBallAngle =
            this.physics.getCapturedBallSnapshot()?.angle ?? 0;
          this.onColorSelected?.(captured.colorIndex);
        }
      }

      // 1.55 -> 1.92s: Drop into hole once aligned (or smooth deadline at 1.88s)
      if (
        this.dispense.capturedToHole &&
        !this.dispense.droppingIntoHole &&
        t >= 1.88
      ) {
        this.dispense.droppingIntoHole = true;
        this.physics.startDropIntoHole();
      }

      // Remove captured capsule once fully hidden inside duct (deadline 2.15s), ONLY ONCE
      if (
        this.dispense.droppingIntoHole &&
        !this.dispense.poppedFromChamber &&
        (this.physics.isCapturedBallFullyHidden() || t >= 2.15)
      ) {
        this.dispense.poppedFromChamber = true;
        const dropped = this.physics.finishDropFromChamber();
        if (dropped) {
          this.dispense.colorIndex = dropped.colorIndex;
          this.dispense.chuteBallAngle = dropped.colorIndex * 0.4 + 0.35;
        }
      }

      // Refill from top once chamber slot opens (never changes selected colorIndex)
      if (
        this.dispense.poppedFromChamber &&
        this.dispense.refillPending &&
        !this.dispense.refillDropped &&
        t >= 2.22
      ) {
        this.dispense.refillDropped = true;
        this.physics.dropRefillBall();
      }

      // 2.38s: Crisp soft bounce sound when capsule lands on chute tray
      if (!this.dispense.soundPlayedBounce && t >= 2.38) {
        this.dispense.soundPlayedBounce = true;
        this.sound.playChuteBounce();
      }

      // 2.95s: Hand off exact CSS-space snapshot synchronously to RevealOverlay
      if (t >= dur && !this.dispense.handedOff) {
        this.dispense.handedOff = true;
        const snapshot = this.buildChuteHandoffSnapshot(this.dispense.colorIndex);
        const resolve = this.dispense.resolve;
        this.dispense.active = false;
        this.dispense.resolve = null;
        this.knobAngle = 0;
        this.knobTargetAngle = 0;
        if (resolve) resolve(snapshot);
      }
    }

    if (!this.reducedMotion || this.dispense.active) {
      this.physics.update(dt);
    }
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const W = MACHINE_CALIBRATION.logicalWidth;
    const H = MACHINE_CALIBRATION.logicalHeight;

    ctx.clearRect(0, 0, W, H);

    // 1. Machine back & dome background (either external sprite or high-fidelity procedural body)
    if (this.machineImgReady && this.machineImg) {
      ctx.drawImage(this.machineImg, 0, 0, W, H);
    } else {
      this.drawProceduralMachineBack(ctx, W, H);
    }

    // 1.5 Recessed capsule drop hole on glass chamber floor above the right-side chute
    this.drawChamberDropHole(ctx, W, H);

    // 2. Dynamic physics capsules clipped inside the glass dome
    const balls = this.physics.getBalls();
    const capturedId = this.physics.getCapturedBallId();
    const isDropping = this.physics.getCaptureStage() === 'dropping_in_hole';

    ctx.save();
    this.clipChamberPath(ctx, W, H);
    for (let i = 0; i < balls.length; i += 1) {
      const b = balls[i]!;
      if (isDropping && b.id === capturedId) continue;
      this.drawCapsuleBall(ctx, b);
    }
    ctx.restore();

    // 2.5 Target capsule sinking into the drop hole (clipped at hole mouth front lip)
    if (isDropping && capturedId !== null) {
      const droppingBall = balls.find((b) => b.id === capturedId);
      if (droppingBall) {
        const dh = MACHINE_CALIBRATION.dropHole;
        const holeCutY = (dh.cy + dh.ry * 0.92) * H;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, holeCutY);
        ctx.clip();
        this.drawCapsuleBall(ctx, droppingBall);
        ctx.restore();
      }
    }

    // 3. Glass dome specular highlight & rim overlay (always drawn above balls for depth)
    this.drawGlassReflectionOverlay(ctx, W, H);

    // 4. Lower body & chute when procedural (keeps crisp overlap below dome)
    if (!this.machineImgReady) {
      this.drawProceduralMachineFront(ctx, W, H);
    }

    // 5. Warm marquee lights along top rim
    this.drawMarqueeLights(ctx, W, H);

    // 6. Independent rotatable orange mechanical knob
    this.drawMechanicalKnob(ctx, W, H);

    // 7. Active dispense / roll-out / open-shell overlay animation
    if (this.dispense.active) {
      this.drawDispenseOverlay(ctx, W, H);
    }
  }

  private drawChamberDropHole(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    const dh = MACHINE_CALIBRATION.dropHole;
    const hx = dh.cx * W;
    const hy = dh.cy * H;
    const rx = dh.rx * W;
    const ry = dh.ry * H;

    ctx.save();
    this.clipChamberPath(ctx, W, H);

    // Soft ambient contact shading on the cream chamber floor
    const floorShade = ctx.createRadialGradient(hx, hy + 2, rx * 0.4, hx, hy + 2, rx * 1.32);
    floorShade.addColorStop(0, 'rgba(34, 62, 48, 0.22)');
    floorShade.addColorStop(0.75, 'rgba(34, 62, 48, 0.08)');
    floorShade.addColorStop(1, 'rgba(34, 62, 48, 0)');
    ctx.beginPath();
    ctx.ellipse(hx, hy + 2, rx * 1.28, ry * 1.45, 0, 0, Math.PI * 2);
    ctx.fillStyle = floorShade;
    ctx.fill();

    // Champagne-gold metallic beveled rim matching chute & dial bezel
    const rimGrad = ctx.createLinearGradient(hx - rx, hy - ry, hx + rx, hy + ry);
    rimGrad.addColorStop(0, '#be9142');
    rimGrad.addColorStop(0.28, '#fff0bd');
    rimGrad.addColorStop(0.58, '#d8aa54');
    rimGrad.addColorStop(0.84, '#9b6f29');
    rimGrad.addColorStop(1, '#f2d78c');

    ctx.beginPath();
    ctx.ellipse(hx, hy, rx + 5.5, ry + 4.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = rimGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 92, 30, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Deep forest-green recessed chute funnel interior
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(hx, hy + 1, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    const holeGrad = ctx.createLinearGradient(hx, hy - ry, hx, hy + ry + 6);
    holeGrad.addColorStop(0, '#0a261b');
    holeGrad.addColorStop(0.42, '#133e2d');
    holeGrad.addColorStop(0.8, '#1e5840');
    holeGrad.addColorStop(1, '#2c7153');
    ctx.fillStyle = holeGrad;
    ctx.fillRect(hx - rx - 2, hy - ry - 2, (rx + 2) * 2, (ry + 4) * 2);

    // Subtle curved inner wall shadow depth on upper lip
    ctx.beginPath();
    ctx.ellipse(hx, hy + ry * 0.65, rx * 0.92, ry * 0.85, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = 'rgba(4, 18, 12, 0.45)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Fine warm bounce highlight along inner front edge
    ctx.beginPath();
    ctx.ellipse(hx, hy + 1, rx - 1.5, ry - 1.5, 0, Math.PI * 0.12, Math.PI * 0.88);
    ctx.strokeStyle = 'rgba(255, 240, 200, 0.36)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private clipChamberPath(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    const c = MACHINE_CALIBRATION.chamber;
    const cx = c.cx * W;
    const cy = c.cy * H;
    const rx = c.rx * W;
    const ry = c.ry * H;
    const topY = c.flatTopY * H;
    const bottomY = c.flatBottomY * H;

    // Exact intersection of the large ellipse and the top/bottom flat cut band
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    ctx.beginPath();
    ctx.rect(0, topY, W, bottomY - topY);
    ctx.clip();
  }

  private drawCapsuleBall(ctx: CanvasRenderingContext2D, ball: CapsuleBall): void {
    drawClosedCapsule(ctx, {
      x: ball.x,
      y: ball.y,
      radius: ball.radius,
      angle: ball.angle,
      colorIndex: ball.colorIndex,
    });
  }

  private drawProceduralMachineBack(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    const c = MACHINE_CALIBRATION.chamber;

    // Ground soft shadow
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H * 0.965, W * 0.42, H * 0.028, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(21, 74, 52, 0.14)';
    ctx.fill();
    ctx.restore();

    // Top cream dome cap
    ctx.save();
    const capGrad = ctx.createLinearGradient(W * 0.15, H * 0.01, W * 0.85, H * 0.12);
    capGrad.addColorStop(0, '#fffdf6');
    capGrad.addColorStop(0.55, '#f6eedc');
    capGrad.addColorStop(1, '#e6dac2');
    ctx.beginPath();
    ctx.moveTo(W * 0.12, H * 0.11);
    ctx.quadraticCurveTo(W * 0.14, H * 0.015, W * 0.5, H * 0.015);
    ctx.quadraticCurveTo(W * 0.86, H * 0.015, W * 0.88, H * 0.11);
    ctx.closePath();
    ctx.fillStyle = capGrad;
    ctx.fill();
    ctx.restore();

    // Gold marquee band
    ctx.save();
    const goldGrad = ctx.createLinearGradient(W * 0.1, H * 0.08, W * 0.9, H * 0.15);
    goldGrad.addColorStop(0, '#d3ad62');
    goldGrad.addColorStop(0.35, '#f3d996');
    goldGrad.addColorStop(0.7, '#cfa455');
    goldGrad.addColorStop(1, '#b6893f');
    ctx.beginPath();
    ctx.roundRect(W * 0.11, H * 0.068, W * 0.78, H * 0.072, 26);
    ctx.fillStyle = goldGrad;
    ctx.fill();
    ctx.strokeStyle = '#9c7432';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Glass dome interior backdrop
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(c.cx * W, c.cy * H, c.rx * W, c.ry * H, 0, 0, Math.PI * 2);
    const glassBack = ctx.createRadialGradient(
      W * 0.42,
      H * 0.28,
      W * 0.05,
      W * 0.5,
      H * 0.37,
      W * 0.4,
    );
    glassBack.addColorStop(0, 'rgba(255, 253, 245, 0.85)');
    glassBack.addColorStop(0.75, 'rgba(232, 244, 236, 0.65)');
    glassBack.addColorStop(1, 'rgba(182, 212, 195, 0.55)');
    ctx.fillStyle = glassBack;
    ctx.fill();
    ctx.restore();
  }

  private drawGlassReflectionOverlay(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    const c = MACHINE_CALIBRATION.chamber;
    const cx = c.cx * W;
    const cy = c.cy * H;
    const rx = c.rx * W;
    const ry = c.ry * H;

    ctx.save();
    this.clipChamberPath(ctx, W, H);

    // Only draw procedural glass outer rim when machine.png sprite is unavailable
    if (!this.machineImgReady) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Left curved specular streak clipped cleanly inside the truncated glass dome
    ctx.beginPath();
    ctx.ellipse(
      cx - rx * 0.68,
      cy - ry * 0.08,
      rx * 0.1,
      ry * 0.48,
      -0.12,
      0,
      Math.PI * 2,
    );
    const streak = ctx.createLinearGradient(
      cx - rx * 0.8,
      cy - ry * 0.5,
      cx - rx * 0.52,
      cy + ry * 0.35,
    );
    streak.addColorStop(0, 'rgba(255, 255, 255, 0.44)');
    streak.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)');
    streak.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = streak;
    ctx.fill();

    // Right delicate rim highlight
    ctx.beginPath();
    ctx.ellipse(
      cx + rx * 0.75,
      cy - ry * 0.06,
      rx * 0.05,
      ry * 0.42,
      0.1,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fill();

    ctx.restore();
  }

  private drawProceduralMachineFront(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    // Gold collar between glass dome and cream lower body
    ctx.save();
    const collarGrad = ctx.createLinearGradient(W * 0.14, H * 0.58, W * 0.86, H * 0.62);
    collarGrad.addColorStop(0, '#c89d51');
    collarGrad.addColorStop(0.5, '#f2d998');
    collarGrad.addColorStop(1, '#ba8e43');
    ctx.beginPath();
    ctx.roundRect(W * 0.135, H * 0.578, W * 0.73, H * 0.036, 14);
    ctx.fillStyle = collarGrad;
    ctx.fill();
    ctx.restore();

    // Cream trapezoid lower body
    ctx.save();
    const bodyGrad = ctx.createLinearGradient(W * 0.08, H * 0.61, W * 0.92, H * 0.92);
    bodyGrad.addColorStop(0, '#fffcf2');
    bodyGrad.addColorStop(0.6, '#f7efdc');
    bodyGrad.addColorStop(1, '#e7dcc4');
    ctx.beginPath();
    ctx.moveTo(W * 0.15, H * 0.61);
    ctx.lineTo(W * 0.85, H * 0.61);
    ctx.quadraticCurveTo(W * 0.91, H * 0.74, W * 0.93, H * 0.87);
    ctx.quadraticCurveTo(W * 0.93, H * 0.91, W * 0.88, H * 0.91);
    ctx.lineTo(W * 0.12, H * 0.91);
    ctx.quadraticCurveTo(W * 0.07, H * 0.91, W * 0.07, H * 0.87);
    ctx.quadraticCurveTo(W * 0.09, H * 0.74, W * 0.15, H * 0.61);
    ctx.closePath();
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(186, 166, 132, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Mint green base trim
    ctx.save();
    const mintGrad = ctx.createLinearGradient(W * 0.08, H * 0.88, W * 0.92, H * 0.96);
    mintGrad.addColorStop(0, '#a6deb2');
    mintGrad.addColorStop(0.5, '#8fd19f');
    mintGrad.addColorStop(1, '#76bc88');
    ctx.beginPath();
    ctx.roundRect(W * 0.075, H * 0.885, W * 0.85, H * 0.072, [10, 10, 34, 34]);
    ctx.fillStyle = mintGrad;
    ctx.fill();
    ctx.restore();

    // Gold-rimmed dispenser chute on lower right
    const ch = MACHINE_CALIBRATION.chute;
    const chX = (ch.cx - ch.width / 2) * W;
    const chY = (ch.cy - ch.height / 2) * H;
    const chW = ch.width * W;
    const chH = ch.height * H;

    ctx.save();
    // Outer gold frame
    ctx.beginPath();
    ctx.roundRect(chX - 7, chY - 7, chW + 14, chH + 14, [42, 42, 22, 22]);
    const frameGrad = ctx.createLinearGradient(chX, chY, chX + chW, chY + chH);
    frameGrad.addColorStop(0, '#f3d997');
    frameGrad.addColorStop(0.5, '#cfa456');
    frameGrad.addColorStop(1, '#a97d36');
    ctx.fillStyle = frameGrad;
    ctx.fill();

    // Deep forest-green chute interior
    ctx.beginPath();
    ctx.roundRect(chX, chY, chW, chH, [36, 36, 16, 16]);
    const chuteGrad = ctx.createLinearGradient(chX, chY, chX, chY + chH);
    chuteGrad.addColorStop(0, '#103b2a');
    chuteGrad.addColorStop(0.65, '#1d563f');
    chuteGrad.addColorStop(1, '#2a6f52');
    ctx.fillStyle = chuteGrad;
    ctx.fill();
    ctx.restore();
  }

  private drawMarqueeLights(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    const lights = MACHINE_CALIBRATION.marqueeLights;
    for (let i = 0; i < lights.length; i += 1) {
      const pt = lights[i]!;
      const lx = pt.x * W;
      const ly = pt.y * H;
      const pulse = this.reducedMotion
        ? 0.82
        : 0.52 + 0.48 * Math.sin(this.lightPhase + i * 0.85);

      ctx.save();
      if (this.machineImgReady) {
        // Sprite already includes lit bulbs: overlay warm ambient glow halo only
        ctx.globalCompositeOperation = 'screen';
        const glow = ctx.createRadialGradient(lx, ly, 1.5, lx, ly, 24);
        glow.addColorStop(0, `rgba(255, 246, 204, ${0.65 * pulse})`);
        glow.addColorStop(0.45, `rgba(255, 214, 118, ${0.34 * pulse})`);
        glow.addColorStop(1, 'rgba(255, 200, 96, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lx, ly, 24, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const glow = ctx.createRadialGradient(lx, ly, 2, lx, ly, 20);
        glow.addColorStop(0, `rgba(255, 248, 210, ${0.95 * pulse})`);
        glow.addColorStop(0.5, `rgba(255, 220, 120, ${0.42 * pulse})`);
        glow.addColorStop(1, 'rgba(255, 210, 100, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lx, ly, 20, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(lx, ly, 9.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fff9df';
        ctx.fill();
        ctx.strokeStyle = '#d3aa59';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawMechanicalKnob(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    const k = MACHINE_CALIBRATION.knob;
    const cx = k.cx * W;
    const cy = k.cy * H;
    const r = k.radius * W;
    const isDragging = this.activePointerId !== null;
    const isInteractiveHover =
      this.knobEnabled && !this.dispense.active && (this.knobHover || isDragging);

    ctx.save();
    ctx.translate(cx, cy);

    // Subtle pulsing ready halo & hover/active feedback ring
    if (this.knobEnabled && !this.dispense.active) {
      if (!this.reducedMotion) {
        const haloPulse = 0.2 + 0.14 * Math.sin(this.lightPhase * 1.5);
        const haloGrad = ctx.createRadialGradient(0, 0, r * 0.85, 0, 0, r + 16);
        haloGrad.addColorStop(0, 'rgba(255, 178, 86, 0)');
        haloGrad.addColorStop(0.55, `rgba(255, 160, 62, ${haloPulse})`);
        haloGrad.addColorStop(1, 'rgba(255, 146, 48, 0)');
        ctx.beginPath();
        ctx.arc(0, 0, r + 16, 0, Math.PI * 2);
        ctx.fillStyle = haloGrad;
        ctx.fill();
      }
      if (isInteractiveHover) {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
        ctx.strokeStyle = isDragging
          ? 'rgba(255, 245, 222, 0.72)'
          : 'rgba(255, 242, 214, 0.45)';
        ctx.lineWidth = isDragging ? 4 : 3;
        ctx.stroke();
      }
    }

    // Only draw bezel, dial, and perimeter ticks when sprite is unavailable
    // (assets/machine.png already includes the gold bezel, orange dial, and tick marks)
    if (!this.machineImgReady) {
      // Outer metallic gold bezel
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
      const bezelGrad = ctx.createLinearGradient(-r, -r, r, r);
      bezelGrad.addColorStop(0, '#f5de9f');
      bezelGrad.addColorStop(0.5, '#cea355');
      bezelGrad.addColorStop(1, '#9f7531');
      ctx.fillStyle = bezelGrad;
      ctx.fill();

      // Inner recessed orange dial
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      const dialGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
      dialGrad.addColorStop(0, '#ff9c42');
      dialGrad.addColorStop(0.7, '#f17924');
      dialGrad.addColorStop(1, '#d15a14');
      ctx.fillStyle = dialGrad;
      ctx.fill();

      // Fine mechanical tick marks around dial perimeter
      ctx.save();
      for (let i = 0; i < 24; i += 1) {
        const a = (i / 24) * Math.PI * 2;
        const major = i % 6 === 0;
        const innerR = r - (major ? 14 : 9);
        const outerR = r - 3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
        ctx.lineTo(Math.cos(a) * outerR, Math.sin(a) * outerR);
        ctx.strokeStyle = major ? 'rgba(255, 244, 224, 0.9)' : 'rgba(255, 232, 200, 0.48)';
        ctx.lineWidth = major ? 2.4 : 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Rotating handle & curved white direction arrow
    ctx.save();
    ctx.rotate(this.knobAngle);

    // Curved white direction arrow above grip
    ctx.save();
    ctx.shadowColor = 'rgba(130, 44, 8, 0.32)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    const arrowR = r * 0.62;
    ctx.beginPath();
    ctx.arc(0, 0, arrowR, -Math.PI * 0.77, -Math.PI * 0.23);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Arrow head at right end (-0.23*PI)
    const tipA = -Math.PI * 0.23;
    const tipX = Math.cos(tipA) * arrowR;
    const tipY = Math.sin(tipA) * arrowR;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - 13, tipY - 4);
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - 3, tipY - 13);
    ctx.stroke();
    ctx.restore();

    // Rounded 3D horizontal orange mechanical grip bar
    const gripScale = isDragging ? 0.97 : isInteractiveHover ? 1.02 : 1;
    ctx.scale(gripScale, gripScale);
    const gripW = r * 1.42;
    const gripH = r * 0.42;
    const gripRadius = gripH / 2;

    ctx.save();
    // Soft contact & drop shadow on the dial
    ctx.beginPath();
    ctx.roundRect(-gripW / 2, -gripH / 2 + 8, gripW, gripH, gripRadius);
    ctx.fillStyle = 'rgba(116, 36, 4, 0.36)';
    ctx.fill();

    // Main rounded orange grip body with multi-stop cylindrical 3D gradient
    ctx.beginPath();
    ctx.roundRect(-gripW / 2, -gripH / 2, gripW, gripH, gripRadius);
    const gripGrad = ctx.createLinearGradient(0, -gripH / 2, 0, gripH / 2);
    gripGrad.addColorStop(0, '#ffc478');
    gripGrad.addColorStop(0.24, '#ff9c42');
    gripGrad.addColorStop(0.58, '#ee731e');
    gripGrad.addColorStop(0.88, '#cb520f');
    gripGrad.addColorStop(1, '#b4430a');
    ctx.fillStyle = gripGrad;
    ctx.fill();

    // Subtle rim bevel stroke
    ctx.strokeStyle = 'rgba(255, 236, 206, 0.72)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Upper specular glossy highlight pill
    ctx.beginPath();
    ctx.roundRect(
      -gripW * 0.41,
      -gripH * 0.35,
      gripW * 0.82,
      gripH * 0.24,
      gripH * 0.12,
    );
    const ridgeGrad = ctx.createLinearGradient(0, -gripH * 0.35, 0, -gripH * 0.11);
    ridgeGrad.addColorStop(0, 'rgba(255, 250, 236, 0.76)');
    ridgeGrad.addColorStop(1, 'rgba(255, 236, 202, 0.08)');
    ctx.fillStyle = ridgeGrad;
    ctx.fill();

    // Subtle warm bounce highlight along lower lip
    ctx.beginPath();
    ctx.roundRect(
      -gripW * 0.36,
      gripH * 0.22,
      gripW * 0.72,
      gripH * 0.11,
      gripH * 0.06,
    );
    ctx.fillStyle = 'rgba(255, 214, 158, 0.26)';
    ctx.fill();
    ctx.restore();

    ctx.restore();

    // Ready state stays clean without a cloudy veil so screen transitions feel crisp.
    ctx.restore();
  }

  /**
   * Computes the exact logical chute capsule pose at elapsed time t (2.15 -> 2.95s):
   * - 2.15 -> 2.38s (0.23s): drops from back-top of arch cavity to tray floor
   * - 2.38 -> 2.53s (0.15s): short elastic bounce (<= 25% of radius)
   * - 2.53 -> 2.77s (0.24s): rolls forward over the gold front lip
   * - 2.77 -> 2.95s (0.18s): grounded brief pause in front of the chute
   */
  private computeChutePose(
    t: number,
    W: number,
    H: number,
  ): {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly angle: number;
    readonly heightAboveTray: number;
    readonly inFrontOfLip: boolean;
  } {
    const ch = MACHINE_CALIBRATION.chute;
    const cx = ((ch.cavityLeftX + ch.cavityRightX) * 0.5) * W;
    const trayY = ch.trayY * H;
    const baseR = 35;
    const finalR = 45;
    const restStartY = trayY - baseR * 0.72;
    const startAngle = this.dispense.chuteBallAngle;

    if (t <= 2.38) {
      // Fall from dark upper-back cavity to tray floor (quadratic gravity accel)
      const p = clamp((t - 2.15) / 0.23, 0, 1);
      const yStart = (ch.cavityTopY + 0.032) * H;
      const y = yStart + (restStartY - yStart) * (p * p);
      return {
        x: cx,
        y,
        radius: baseR * (0.86 + 0.14 * p),
        angle: startAngle + p * 0.45,
        heightAboveTray: Math.max(0, restStartY - y),
        inFrontOfLip: false,
      };
    }

    if (t <= 2.53) {
      // Crisp short bounce (peak height <= 0.24 * baseR)
      const p = clamp((t - 2.38) / 0.15, 0, 1);
      const bounceOffset = Math.sin(p * Math.PI) * baseR * 0.24;
      return {
        x: cx,
        y: restStartY - bounceOffset,
        radius: baseR,
        angle: startAngle + 0.45 + p * 0.3,
        heightAboveTray: bounceOffset,
        inFrontOfLip: false,
      };
    }

    if (t <= 2.77) {
      // Roll forward out past the front gold lip
      const p = easeInOutQuad((t - 2.53) / 0.24);
      const radius = baseR + (finalR - baseR) * p;
      const endY = ch.outerLipBottomY * H - radius * 0.15;
      const y = restStartY + (endY - restStartY) * p;
      return {
        x: cx,
        y,
        radius,
        angle: startAngle + 0.75 + p * 1.15,
        heightAboveTray: 0,
        inFrontOfLip: p >= 0.36,
      };
    }

    // Brief grounded pause at chute front (2.77 -> 2.95s)
    const endY = ch.outerLipBottomY * H - finalR * 0.15;
    return {
      x: cx,
      y: endY,
      radius: finalR,
      angle: startAngle + 1.9,
      heightAboveTray: 0,
      inFrontOfLip: true,
    };
  }

  private buildChuteHandoffSnapshot(colorIndex: number): RevealStartSnapshot {
    const W = MACHINE_CALIBRATION.logicalWidth;
    const H = MACHINE_CALIBRATION.logicalHeight;
    const pose = this.computeChutePose(2.95, W, H);
    const rect = this.canvas?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) {
      return {
        cssX: window.innerWidth * 0.56,
        cssY: window.innerHeight * 0.72,
        cssRadius: 40,
        angle: pose.angle,
        colorIndex,
      };
    }
    const scaleX = rect.width / W;
    const scaleY = rect.height / H;
    return {
      cssX: rect.left + pose.x * scaleX,
      cssY: rect.top + pose.y * scaleY,
      cssRadius: pose.radius * Math.min(scaleX, scaleY),
      angle: pose.angle,
      colorIndex,
    };
  }

  /**
   * Three-layer occluded chute rendering (2.15 -> 2.95s):
   * 1) inner cavity (already on machine.png)
   * 2) dynamic contact shadow on tray floor (fades with height)
   * 3) same-color capsule (clipped to arch interior while inside)
   * 4) ONLY the cropped lower gold front lip strip from machine.png (never whole machine!)
   */
  private drawDispenseOverlay(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
  ): void {
    const t = this.dispense.elapsed;
    if (this.dispense.reducedMotion || t < 2.15) return;

    const ch = MACHINE_CALIBRATION.chute;
    const pose = this.computeChutePose(t, W, H);
    const cavLeft = ch.cavityLeftX * W;
    const cavRight = ch.cavityRightX * W;
    const cavTop = ch.cavityTopY * H;
    const cavW = cavRight - cavLeft;
    const cavH = ch.frontLipY * H - cavTop;
    const cavCx = (cavLeft + cavRight) * 0.5;
    const trayY = ch.trayY * H;

    // Contact shadow resting on chute tray (fades gently while capsule is airborne)
    const heightRatio = clamp(pose.heightAboveTray / 90, 0, 1);
    const shadowAlpha = pose.inFrontOfLip ? 0.22 : (1 - heightRatio * 0.65) * 0.34;
    const shadowRx = pose.radius * (0.85 - heightRatio * 0.25);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      pose.x,
      pose.inFrontOfLip ? pose.y + pose.radius * 0.85 : trayY,
      shadowRx,
      pose.radius * 0.22,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = `rgba(18, 52, 34, ${shadowAlpha})`;
    ctx.fill();
    ctx.restore();

    // Draw capsule: clipped to exact arch interior until it rolls past front lip
    if (!pose.inFrontOfLip) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cavLeft, cavTop, cavW, cavH + 18, [cavW * 0.5, cavW * 0.5, 10, 10]);
      ctx.clip();
      drawClosedCapsule(ctx, {
        x: pose.x,
        y: pose.y,
        radius: pose.radius,
        angle: pose.angle,
        colorIndex: this.dispense.colorIndex,
        shadowAlpha: 0,
      });
      ctx.restore();

      // Layer 4: redraw ONLY the lower champagne-gold front lip slice from machine.png
      if (this.machineImgReady && this.machineImg) {
        const iw = this.machineImg.naturalWidth;
        const ih = this.machineImg.naturalHeight;
        const sx = (ch.cavityLeftX - 0.012) * iw;
        const sw = (ch.cavityRightX - ch.cavityLeftX + 0.024) * iw;
        const sy = ch.frontLipY * ih;
        const sh = (ch.outerLipBottomY - ch.frontLipY + 0.01) * ih;
        const dx = (ch.cavityLeftX - 0.012) * W;
        const dw = (ch.cavityRightX - ch.cavityLeftX + 0.024) * W;
        const dy = ch.frontLipY * H;
        const dh = (ch.outerLipBottomY - ch.frontLipY + 0.01) * H;
        ctx.drawImage(this.machineImg, sx, sy, sw, sh, dx, dy, dw, dh);
      } else {
        ctx.save();
        ctx.fillStyle = '#d4a652';
        ctx.fillRect(cavLeft - 6, ch.frontLipY * H, cavW + 12, 16);
        ctx.restore();
      }
    } else {
      // Capsule has cleared the front gold lip completely -> render freely in front!
      ctx.save();
      // Gently clip only the very top arch only if still overlapping arch roof
      drawClosedCapsule(ctx, {
        x: pose.x,
        y: pose.y,
        radius: pose.radius,
        angle: pose.angle,
        colorIndex: this.dispense.colorIndex,
        shadowAlpha: 0.22,
        shadowOffsetY: 0.22,
      });
      ctx.restore();
    }

    // Also keep a tiny reference to cavCx so helper remains tidy
    void cavCx;
  }
}
