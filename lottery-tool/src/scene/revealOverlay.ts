// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import {
  drawOpeningCapsuleHero,
  ensureGiftBoxImage,
  getShareTargetPose,
} from './capsulePainter';
import { SoundEffects } from './sound';

export interface RevealStartSnapshot {
  readonly cssX: number;
  readonly cssY: number;
  readonly cssRadius: number;
  readonly angle: number;
  readonly colorIndex: number;
}

export interface RevealOverlayCallbacks {
  readonly getTargetRect: () => DOMRect | null;
  readonly onSharingFadeStart: (colorIndex: number, progress: number) => void;
  readonly onComplete: (colorIndex: number) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Normalizes an angle to the closest full-turn upright horizontal orientation (2*PI*k)
 * so the gold seam always decelerates smoothly to level with the front curve upright
 * and transitions cleanly into angle=0 at openProgress>0.
 */
function nearestHorizontalAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  const k = Math.round(angle / twoPi);
  return k * twoPi;
}

/**
 * Full-screen cinematic reveal overlay spanning the 2.95s -> 4.80s sequence:
 * - 2.95..3.60s (0.00..0.65): Zoom from chute to center (~45% viewport height), blur/dim bg, level seam
 * - 3.60..3.77s (0.65..0.82): Warm seam glow peek & subtle lid lift + latch click
 * - 3.77..4.14s (0.82..1.19): Lid flips back-right, bottom bowl settles, assets/gift-box.png rises behind front lip
 * - 4.14..4.80s (1.19..1.85): Brief pause, unified glide/scale to share screen left slot, fade in share text last 0.35s
 */
export class RevealOverlay {
  readonly element: HTMLElement;
  private readonly backdropEl: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly sound: SoundEffects;

  private rafId = 0;
  private startTime = 0;
  private active = false;
  private reducedMotion = false;
  private snapshot: RevealStartSnapshot | null = null;
  private callbacks: RevealOverlayCallbacks | null = null;
  private playedLatch = false;
  private playedPop = false;
  private lastFadeReported = -1;

  private readonly totalDuration = 1.85; // 2.95s -> 4.80s
  private readonly reducedDuration = 0.85;

  private readonly onResizeBound = () => this.resizeCanvas();

  constructor(sound: SoundEffects) {
    this.sound = sound;
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'reveal-overlay-backdrop';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'reveal-overlay-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');

    this.element = document.createElement('div');
    this.element.className = 'reveal-overlay-layer';
    this.element.setAttribute('data-testid', 'reveal-overlay');
    this.element.hidden = true;
    this.element.append(this.backdropEl, this.canvas);

    this.ctx = this.canvas.getContext('2d');
    window.addEventListener('resize', this.onResizeBound);
    ensureGiftBoxImage();
  }

  private resizeCanvas(): void {
    const rect = this.element.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || window.innerWidth));
    const h = Math.max(1, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  /**
   * Starts the full-screen reveal sequence starting from the exact CSS-space
   * ball snapshot handed off from GachaponScene.
   */
  start(
    snapshot: RevealStartSnapshot,
    options: {
      readonly reducedMotion: boolean;
      readonly callbacks: RevealOverlayCallbacks;
    },
  ): void {
    this.stop();
    this.snapshot = snapshot;
    this.reducedMotion = options.reducedMotion;
    this.callbacks = options.callbacks;
    this.playedLatch = false;
    this.playedPop = false;
    this.lastFadeReported = -1;
    this.active = true;

    this.element.hidden = false;
    this.resizeCanvas();
    this.startTime = performance.now();

    // Render frame 0 synchronously so handoff from GachaponScene has zero blank frame
    this.renderFrame(0);

    const tick = (now: number) => {
      if (!this.active) return;
      const elapsed = Math.max(0, (now - this.startTime) / 1000);
      const dur = this.reducedMotion ? this.reducedDuration : this.totalDuration;
      if (elapsed >= dur) {
        this.renderFrame(dur);
        const cb = this.callbacks;
        const colorIndex = this.snapshot?.colorIndex ?? 0;
        this.stop();
        cb?.onSharingFadeStart(colorIndex, 1);
        cb?.onComplete(colorIndex);
        return;
      }
      this.renderFrame(elapsed);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.backdropEl.style.opacity = '0';
    this.element.hidden = true;
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  destroy(): void {
    this.stop();
    window.removeEventListener('resize', this.onResizeBound);
  }

  private renderFrame(elapsed: number): void {
    const ctx = this.ctx;
    const snap = this.snapshot;
    if (!ctx || !snap) return;

    const layerRect = this.element.getBoundingClientRect();
    const viewW = layerRect.width || window.innerWidth;
    const viewH = layerRect.height || window.innerHeight;
    const giftImg = ensureGiftBoxImage();

    ctx.clearRect(0, 0, viewW, viewH);

    // Measure live share target pose (resilient to resize / fullscreen changes mid-animation)
    const rawTarget = this.callbacks?.getTargetRect() ?? null;
    const fallbackRect = new DOMRect(viewW * 0.05, viewH * 0.16, viewW * 0.39, viewH * 0.62);
    const targetRect =
      rawTarget && rawTarget.width > 40 && rawTarget.height > 40 ? rawTarget : fallbackRect;
    const targetPose = getShareTargetPose(targetRect);
    const targetX = targetPose.cx - layerRect.left;
    const targetY = targetPose.cy - layerRect.top;

    if (this.reducedMotion) {
      // 0.85s gentle reduced-motion path: direct fade-in of same-color opened capsule in target slot
      const p = easeOutCubic(elapsed / this.reducedDuration);
      if (!this.playedPop && elapsed >= 0.12) {
        this.playedPop = true;
        this.sound.playCapsulePop();
      }
      this.backdropEl.style.opacity = '0';
      ctx.save();
      ctx.globalAlpha = p;
      drawOpeningCapsuleHero(ctx, {
        cx: targetX,
        cy: targetY,
        diameter: targetPose.diameter * (0.9 + 0.1 * p),
        colorIndex: snap.colorIndex,
        openProgress: 1,
        giftRise: 1,
        seamGlow: 0,
        angle: 0,
        giftImg,
        sparkleAlpha: p,
      });
      ctx.restore();
      const fade = clamp((elapsed - 0.35) / 0.45, 0, 1);
      if (fade !== this.lastFadeReported) {
        this.lastFadeReported = fade;
        this.callbacks?.onSharingFadeStart(snap.colorIndex, fade);
      }
      return;
    }

    // Standard 1.85s cinematic overlay timeline (2.95s -> 4.80s overall)
    const startX = snap.cssX - layerRect.left;
    const startY = snap.cssY - layerRect.top;
    const startDiam = snap.cssRadius * 2;
    const heroX = viewW * 0.5;
    const heroY = viewH * 0.52;
    const heroDiam = Math.min(viewH * 0.45, viewW * 0.34);
    const targetAngle = nearestHorizontalAngle(snap.angle);

    let cx = heroX;
    let cy = heroY;
    let diameter = heroDiam;
    let angle = 0;
    let openProgress = 0;
    let giftRise = 0;
    let seamGlow = 0;
    let bgDim = 0;
    let shareFade = 0;

    if (elapsed <= 0.65) {
      // 2.95 -> 3.60s: Zoom to center, blur/dim backdrop, smoothly level seam
      const p = easeInOutCubic(elapsed / 0.65);
      cx = lerp(startX, heroX, p);
      cy = lerp(startY, heroY, p);
      diameter = lerp(startDiam, heroDiam, p);
      angle = lerp(snap.angle, targetAngle, easeOutCubic(p));
      bgDim = p;
    } else if (elapsed <= 0.82) {
      // 3.60 -> 3.77s: Warm seam light peek & subtle lid lift + latch click
      if (!this.playedLatch) {
        this.playedLatch = true;
        this.sound.playLatchClick();
      }
      const p = easeOutCubic((elapsed - 0.65) / 0.17);
      cx = heroX;
      cy = heroY;
      diameter = heroDiam;
      angle = 0;
      openProgress = lerp(0, 0.18, p);
      seamGlow = p;
      bgDim = 1;
    } else if (elapsed <= 1.19) {
      // 3.77 -> 4.14s: Lid flips back-right, bowl settles, gift box rises behind front lip
      if (!this.playedPop && elapsed >= 0.86) {
        this.playedPop = true;
        this.sound.playCapsulePop();
      }
      const p = easeOutCubic((elapsed - 0.82) / 0.37);
      cx = heroX;
      cy = heroY;
      diameter = heroDiam;
      angle = 0;
      openProgress = lerp(0.18, 1, p);
      giftRise = easeOutCubic(clamp((elapsed - 0.86) / 0.33, 0, 1));
      seamGlow = 1 - p * 0.6;
      bgDim = 1;
    } else {
      // 4.14 -> 4.80s: Brief beat (~0.14s), then glide whole assembly into share left slot
      // Last ~0.35s fades backdrop out & reveals right-side share copy
      const moveP = easeInOutCubic(clamp((elapsed - 1.33) / 0.52, 0, 1));
      cx = lerp(heroX, targetX, moveP);
      cy = lerp(heroY, targetY, moveP);
      diameter = lerp(heroDiam, targetPose.diameter, moveP);
      angle = 0;
      openProgress = 1;
      giftRise = 1;
      seamGlow = 0;
      shareFade = clamp((elapsed - 1.5) / 0.35, 0, 1);
      bgDim = 1 - shareFade;
    }

    this.backdropEl.style.opacity = String(bgDim);

    if (shareFade !== this.lastFadeReported) {
      this.lastFadeReported = shareFade;
      this.callbacks?.onSharingFadeStart(snap.colorIndex, shareFade);
    }

    drawOpeningCapsuleHero(ctx, {
      cx,
      cy,
      diameter,
      colorIndex: snap.colorIndex,
      openProgress,
      giftRise,
      seamGlow,
      angle,
      giftImg,
      sparkleAlpha: 1,
    });
  }
}
