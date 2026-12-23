// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CAPSULE_PALETTES,
  GIFT_BOX_SPEC,
  type CapsulePalette,
} from './machineCalibration';
import { giftBoxSprite } from './spriteImage';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function ensureGiftBoxImage(onReady?: () => void): HTMLImageElement | null {
  return giftBoxSprite.load(onReady);
}

function getPalette(colorIndex: number): CapsulePalette {
  const len = CAPSULE_PALETTES.length;
  const idx = ((Math.floor(colorIndex) % len) + len) % len;
  return CAPSULE_PALETTES[idx]!;
}

const DEG_TO_RAD = Math.PI / 180;

interface SphericalPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Projects a spherical (latitude, longitude) coordinate in degrees onto the
 * camera plane of a sphere of radius `r`, tilted by `pitchRad` (positive tilts
 * the equator downward to match the capsule's curved gold seam).
 */
function projectSpherePoint(
  r: number,
  latDeg: number,
  lonDeg: number,
  pitchRad: number,
): SphericalPoint {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const cosLat = Math.cos(lat);
  const x0 = cosLat * Math.sin(lon);
  const y0 = -Math.sin(lat);
  const z0 = cosLat * Math.cos(lon);
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  return {
    x: r * x0,
    y: r * (y0 * cosP + z0 * sinP),
  };
}

/**
 * Traces a single rounded rectangular window pane mapped onto spherical
 * coordinates so all four edges curve smoothly around the shell surface.
 */
function traceSphericalPane(
  ctx: CanvasRenderingContext2D,
  r: number,
  latMin: number,
  latMax: number,
  lonMin: number,
  lonMax: number,
  pitchRad: number,
  cornerDeg = 2.6,
  edgeSteps = 8,
  cornerSteps = 4,
): void {
  const maxCorner = Math.min((latMax - latMin) * 0.42, (lonMax - lonMin) * 0.42);
  const c = Math.max(0.4, Math.min(cornerDeg, maxCorner));
  const pts: SphericalPoint[] = [];
  const pushPt = (lat: number, lon: number): void => {
    pts.push(projectSpherePoint(r, lat, lon, pitchRad));
  };

  // Top edge (left -> right)
  for (let i = 0; i <= edgeSteps; i++) {
    pushPt(latMax, lerp(lonMin + c, lonMax - c, i / edgeSteps));
  }
  // Top-right corner
  for (let i = 1; i <= cornerSteps; i++) {
    const a = lerp(Math.PI * 0.5, 0, i / cornerSteps);
    pushPt(latMax - c + Math.sin(a) * c, lonMax - c + Math.cos(a) * c);
  }
  // Right edge (top -> bottom)
  for (let i = 1; i <= edgeSteps; i++) {
    pushPt(lerp(latMax - c, latMin + c, i / edgeSteps), lonMax);
  }
  // Bottom-right corner
  for (let i = 1; i <= cornerSteps; i++) {
    const a = lerp(0, -Math.PI * 0.5, i / cornerSteps);
    pushPt(latMin + c + Math.sin(a) * c, lonMax - c + Math.cos(a) * c);
  }
  // Bottom edge (right -> left)
  for (let i = 1; i <= edgeSteps; i++) {
    pushPt(latMin, lerp(lonMax - c, lonMin + c, i / edgeSteps));
  }
  // Bottom-left corner
  for (let i = 1; i <= cornerSteps; i++) {
    const a = lerp(-Math.PI * 0.5, -Math.PI, i / cornerSteps);
    pushPt(latMin + c + Math.sin(a) * c, lonMin + c + Math.cos(a) * c);
  }
  // Left edge (bottom -> top)
  for (let i = 1; i <= edgeSteps; i++) {
    pushPt(lerp(latMin + c, latMax - c, i / edgeSteps), lonMin);
  }
  // Top-left corner
  for (let i = 1; i < cornerSteps; i++) {
    const a = lerp(Math.PI, Math.PI * 0.5, i / cornerSteps);
    pushPt(latMax - c + Math.sin(a) * c, lonMin + c + Math.cos(a) * c);
  }

  if (pts.length === 0) return;
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i]!.x, pts[i]!.y);
  }
  ctx.closePath();
}

/**
 * Draws a curved 2x2 studio softbox window reflection projected onto the
 * sphere with a soft directional linear gradient (matching 同色开壳分镜.png).
 */
function drawSphericalWindowReflection(
  ctx: CanvasRenderingContext2D,
  r: number,
  opts: {
    readonly latMin: number;
    readonly latMax: number;
    readonly lonMin: number;
    readonly lonMax: number;
    readonly pitchRad: number;
    readonly alphaStart: number;
    readonly alphaEnd: number;
    readonly latGapDeg?: number;
    readonly lonGapDeg?: number;
    readonly cornerDeg?: number;
    readonly splitRowRatio?: number;
    readonly splitColRatio?: number;
  },
): void {
  const {
    latMin,
    latMax,
    lonMin,
    lonMax,
    pitchRad,
    alphaStart,
    alphaEnd,
    latGapDeg = 4.6,
    lonGapDeg = 5.4,
    cornerDeg = 2.4,
    splitRowRatio = 0.5,
    splitColRatio = 0.5,
  } = opts;
  const midLat = lerp(latMin, latMax, splitRowRatio);
  const midLon = lerp(lonMin, lonMax, splitColRatio);
  const halfLatGap = latGapDeg * 0.5;
  const halfLonGap = lonGapDeg * 0.5;

  const pStart = projectSpherePoint(r, latMax, lonMin, pitchRad);
  const pEnd = projectSpherePoint(r, latMin, lonMax, pitchRad);
  const grad = ctx.createLinearGradient(pStart.x, pStart.y, pEnd.x, pEnd.y);
  grad.addColorStop(0, `rgba(255, 255, 255, ${alphaStart})`);
  grad.addColorStop(0.55, `rgba(255, 255, 255, ${lerp(alphaStart, alphaEnd, 0.42)})`);
  grad.addColorStop(1, `rgba(255, 255, 255, ${alphaEnd})`);

  ctx.beginPath();
  // Upper-left & upper-right panes
  traceSphericalPane(ctx, r, midLat + halfLatGap, latMax, lonMin, midLon - halfLonGap, pitchRad, cornerDeg);
  traceSphericalPane(ctx, r, midLat + halfLatGap, latMax, midLon + halfLonGap, lonMax, pitchRad, cornerDeg);
  // Lower-left & lower-right panes
  traceSphericalPane(ctx, r, latMin, midLat - halfLatGap, lonMin, midLon - halfLonGap, pitchRad, cornerDeg);
  traceSphericalPane(ctx, r, latMin, midLat - halfLatGap, midLon + halfLonGap, lonMax, pitchRad, cornerDeg);
  ctx.fillStyle = grad;
  ctx.fill();
}

/**
 * Draws a single curved edge crescent highlight mapped onto the sphere.
 */
function drawSphericalEdgeGlint(
  ctx: CanvasRenderingContext2D,
  r: number,
  opts: {
    readonly latMin: number;
    readonly latMax: number;
    readonly lonMin: number;
    readonly lonMax: number;
    readonly pitchRad: number;
    readonly alphaStart: number;
    readonly alphaEnd: number;
    readonly cornerDeg?: number;
  },
): void {
  const { latMin, latMax, lonMin, lonMax, pitchRad, alphaStart, alphaEnd, cornerDeg = 3.2 } = opts;
  const pStart = projectSpherePoint(r, latMax, lonMax, pitchRad);
  const pEnd = projectSpherePoint(r, latMin, lonMin, pitchRad);
  const grad = ctx.createLinearGradient(pStart.x, pStart.y, pEnd.x, pEnd.y);
  grad.addColorStop(0, `rgba(255, 255, 255, ${alphaStart})`);
  grad.addColorStop(1, `rgba(255, 255, 255, ${alphaEnd})`);
  ctx.beginPath();
  traceSphericalPane(ctx, r, latMin, latMax, lonMin, lonMax, pitchRad, cornerDeg, 10, 4);
  ctx.fillStyle = grad;
  ctx.fill();
}

function createGoldRimGradient(
  ctx: CanvasRenderingContext2D,
  r: number,
): CanvasGradient {
  const grad = ctx.createLinearGradient(-r, 0, r, 0);
  grad.addColorStop(0, '#c09342');
  grad.addColorStop(0.26, '#fff2c2');
  grad.addColorStop(0.54, '#e2b55c');
  grad.addColorStop(0.8, '#ac7e30');
  grad.addColorStop(1, '#f4dc95');
  return grad;
}

/**
 * Draws a closed glossy ceramic capsule with rotating champagne-gold seam
 * and fixed studio window lighting.
 */
export function drawClosedCapsule(
  ctx: CanvasRenderingContext2D,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly angle: number;
    readonly colorIndex: number;
    readonly shadowAlpha?: number;
    readonly shadowOffsetY?: number;
    readonly curveFactor?: number; // 0..1 equatorial wrap curve (0.18 default, smoothly eases down when leveling)
  },
): void {
  const {
    x,
    y,
    radius: r,
    angle,
    colorIndex,
    shadowAlpha = 0.24,
    shadowOffsetY = 0.18,
    curveFactor = 0.18,
  } = opts;
  const palette = getPalette(colorIndex);

  ctx.save();
  ctx.translate(x, y);

  // Soft ambient drop shadow
  if (shadowAlpha > 0.005) {
    const shadowGrad = ctx.createRadialGradient(
      r * 0.08,
      r * shadowOffsetY,
      r * 0.18,
      r * 0.08,
      r * shadowOffsetY,
      r * 1.1,
    );
    shadowGrad.addColorStop(0, `rgba(20, 56, 42, ${shadowAlpha})`);
    shadowGrad.addColorStop(0.68, `rgba(20, 56, 42, ${shadowAlpha * 0.42})`);
    shadowGrad.addColorStop(1, 'rgba(20, 56, 42, 0)');
    ctx.beginPath();
    ctx.arc(r * 0.08, r * shadowOffsetY, r * 1.1, 0, Math.PI * 2);
    ctx.fillStyle = shadowGrad;
    ctx.fill();
  }

  // Clip shell shading cleanly inside sphere silhouette
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();

  // Unified glossy ceramic shell gradient
  const shellGrad = ctx.createRadialGradient(
    -r * 0.3,
    -r * 0.32,
    r * 0.08,
    r * 0.06,
    r * 0.08,
    r * 1.08,
  );
  shellGrad.addColorStop(0, palette.light);
  shellGrad.addColorStop(0.46, palette.mid);
  shellGrad.addColorStop(0.86, palette.deep);
  shellGrad.addColorStop(1, palette.deep);
  ctx.fillStyle = shellGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Warm lower-right bounce light
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.9, Math.PI * 0.12, Math.PI * 0.5);
  ctx.strokeStyle = palette.bounce;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = Math.max(2.2, r * 0.085);
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Edge ambient darkening
  const rimShade = ctx.createRadialGradient(-r * 0.28, -r * 0.3, r * 0.45, 0, 0, r * 1.03);
  rimShade.addColorStop(0, 'rgba(255, 255, 255, 0)');
  rimShade.addColorStop(0.75, 'rgba(255, 255, 255, 0)');
  rimShade.addColorStop(1, 'rgba(20, 48, 36, 0.28)');
  ctx.fillStyle = rimShade;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Curved studio window reflections projected onto the sphere surface.
  // Drawn BEFORE the rotating champagne-gold seam band so the metallic seam
  // always cleanly separates and occludes the reflections.
  const closedPitch = Math.max(0.06, curveFactor * 0.78);
  const gapScale = r < 40 ? 1.25 : 1;
  drawSphericalWindowReflection(ctx, r, {
    latMin: 12,
    latMax: 72,
    lonMin: -62,
    lonMax: -12,
    pitchRad: closedPitch,
    alphaStart: 0.8,
    alphaEnd: 0.26,
    latGapDeg: 5.2 * gapScale,
    lonGapDeg: 6.2 * gapScale,
    cornerDeg: 2.2,
    splitRowRatio: 0.44,
    splitColRatio: 0.48,
  });
  // Secondary curved edge glint along upper-right ceramic shoulder
  drawSphericalEdgeGlint(ctx, r, {
    latMin: 18,
    latMax: 52,
    lonMin: 52,
    lonMax: 72,
    pitchRad: closedPitch,
    alphaStart: 0.38,
    alphaEnd: 0.08,
    cornerDeg: 2.8,
  });
  // Lower-left curved reflection beneath the equator
  drawSphericalWindowReflection(ctx, r, {
    latMin: -46,
    latMax: -8,
    lonMin: -58,
    lonMax: -22,
    pitchRad: closedPitch,
    alphaStart: 0.5,
    alphaEnd: 0.12,
    latGapDeg: 4.8 * gapScale,
    lonGapDeg: 5.6 * gapScale,
    cornerDeg: 2,
    splitRowRatio: 0.48,
    splitColRatio: 0.48,
  });

  // Rotating champagne-gold metallic equatorial band (drawn over reflections)
  ctx.save();
  ctx.rotate(angle);
  const seamCurve = r * curveFactor;
  const bandHalf = Math.max(2.1, r * 0.056);

  ctx.beginPath();
  ctx.moveTo(-r - 2, -bandHalf * 0.95);
  ctx.quadraticCurveTo(0, seamCurve - bandHalf * 0.95, r + 2, -bandHalf * 0.95);
  ctx.strokeStyle = 'rgba(72, 48, 12, 0.28)';
  ctx.lineWidth = Math.max(1.4, r * 0.036);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-r - 2, 0);
  ctx.quadraticCurveTo(0, seamCurve, r + 2, 0);
  ctx.strokeStyle = createGoldRimGradient(ctx, r);
  ctx.lineWidth = bandHalf * 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-r * 0.85, -bandHalf * 0.18);
  ctx.quadraticCurveTo(0, seamCurve - bandHalf * 0.18, r * 0.85, -bandHalf * 0.18);
  ctx.strokeStyle = 'rgba(255, 252, 236, 0.72)';
  ctx.lineWidth = Math.max(1, r * 0.024);
  ctx.stroke();
  ctx.restore();

  // Crisp outer rim
  ctx.beginPath();
  ctx.arc(0, 0, r - 0.6, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.restore();
}

/**
 * Fallback procedural gift box rendered only if assets/gift-box.png fails to load.
 */
function drawFallbackGiftBox(
  ctx: CanvasRenderingContext2D,
  anchorX: number,
  anchorY: number,
  bodyW: number,
): void {
  const bw = bodyW * 0.88;
  const bh = bodyW * 0.7;
  const topY = anchorY - bh;
  ctx.save();
  // Box body
  ctx.beginPath();
  ctx.roundRect(anchorX - bw / 2, topY, bw, bh, Math.max(8, bw * 0.08));
  ctx.fillStyle = '#fff5e2';
  ctx.fill();
  ctx.strokeStyle = '#e7cfa8';
  ctx.lineWidth = Math.max(2, bw * 0.018);
  ctx.stroke();
  // Lid
  const lidH = bh * 0.28;
  ctx.beginPath();
  ctx.roundRect(anchorX - bw * 0.54, topY - lidH * 0.12, bw * 1.08, lidH, Math.max(6, bw * 0.06));
  ctx.fillStyle = '#fffdf6';
  ctx.fill();
  ctx.stroke();
  // Coral vertical ribbon
  ctx.fillStyle = '#f26f55';
  ctx.fillRect(anchorX - bw * 0.11, topY - lidH * 0.12, bw * 0.22, bh + lidH * 0.12);
  // Bow loops
  const by = topY - lidH * 0.15;
  ctx.fillStyle = '#f26d54';
  ctx.strokeStyle = '#ffd2c5';
  ctx.lineWidth = Math.max(1.5, bw * 0.012);
  ctx.beginPath();
  ctx.ellipse(anchorX - bw * 0.2, by - bh * 0.18, bw * 0.22, bh * 0.17, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(anchorX + bw * 0.2, by - bh * 0.18, bw * 0.22, bh * 0.17, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(anchorX - bw * 0.09, by - bh * 0.24, bw * 0.18, bh * 0.22, 6);
  ctx.fill();
  ctx.restore();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  alpha: number,
): void {
  if (alpha <= 0.01 || size <= 0.5) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  const g = ctx.createRadialGradient(-size * 0.15, -size * 0.15, size * 0.05, 0, 0, size);
  g.addColorStop(0, '#fff7cf');
  g.addColorStop(0.55, color);
  g.addColorStop(1, '#c88c24');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(size * 0.24, -size * 0.24, size, 0);
  ctx.quadraticCurveTo(size * 0.24, size * 0.24, 0, size);
  ctx.quadraticCurveTo(-size * 0.24, size * 0.24, -size, 0);
  ctx.quadraticCurveTo(-size * 0.24, -size * 0.24, 0, -size);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws the hero capsule seamlessly from closed sphere (openProgress=0)
 * through seam crack (0..0.18) to fully opened shell with gift box rising
 * strictly behind the bottom bowl's front lip (matching 同色开壳分镜.png).
 */
export function drawOpeningCapsuleHero(
  ctx: CanvasRenderingContext2D,
  opts: {
    readonly cx: number;
    readonly cy: number;
    readonly diameter: number;
    readonly colorIndex: number;
    readonly openProgress: number; // 0 (closed) .. 1 (fully open)
    readonly giftRise: number; // 0 (hidden inside) .. 1 (perched inside bowl)
    readonly seamGlow: number; // 0 .. 1 warm peek light at seam
    readonly angle?: number; // residual angle while leveling to 0
    readonly giftImg?: HTMLImageElement | null;
    readonly sparkleAlpha?: number;
  },
): void {
  const {
    cx,
    cy,
    diameter,
    colorIndex,
    angle = 0,
    giftImg = null,
    sparkleAlpha = 1,
  } = opts;
  const open = clamp(opts.openProgress, 0, 1);
  const rise = clamp(opts.giftRise, 0, 1);
  const seamGlow = clamp(opts.seamGlow, 0, 1);
  const r = diameter * 0.5;
  const palette = getPalette(colorIndex);

  // Seamless handoff: when fully closed, delegate directly to drawClosedCapsule
  if (open <= 0.002 && seamGlow <= 0.01) {
    drawClosedCapsule(ctx, {
      x: cx,
      y: cy,
      radius: r,
      angle,
      colorIndex,
      shadowAlpha: 0.2,
      shadowOffsetY: 0.16,
      curveFactor: 0.18,
    });
    return;
  }

  ctx.save();
  ctx.translate(cx, cy);
  if (Math.abs(angle) > 0.0005) {
    ctx.rotate(angle);
  }

  const lidLiftPhase = clamp(open / 0.22, 0, 1);
  const lidFlipPhase = easeOutCubic(clamp((open - 0.14) / 0.86, 0, 1));

  // Bowl sinks slightly as lid opens back-right to keep visual weight grounded
  const bowlY = lerp(0, r * 0.26, lidFlipPhase);
  const bowlX = lerp(0, -r * 0.12, lidFlipPhase);

  // Rim ellipse vertical radius expands smoothly from closed seam (0.04*r) to 3D open mouth (0.27*r)
  const bowlRimRy = lerp(r * 0.045, r * 0.27, clamp(open * 1.15, 0, 1));
  const lidRimRy = lerp(r * 0.045, r * 0.28, clamp(open * 1.15, 0, 1));
  const rimThickness = Math.max(3, r * 0.056);

  // Ground shadow under the bowl
  const groundGrad = ctx.createRadialGradient(
    bowlX,
    bowlY + r * 0.96,
    r * 0.15,
    bowlX,
    bowlY + r * 0.96,
    r * 0.95,
  );
  groundGrad.addColorStop(0, 'rgba(20, 56, 42, 0.18)');
  groundGrad.addColorStop(1, 'rgba(20, 56, 42, 0)');
  ctx.beginPath();
  ctx.ellipse(bowlX, bowlY + r * 0.96, r * 0.92, r * 0.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = groundGrad;
  ctx.fill();

  // Warm ambient golden glow radiating behind opened capsule (fades cleanly to zero before canvas edges)
  const haloStrength = Math.max(seamGlow * 0.6, lidFlipPhase * 0.92);
  if (haloStrength > 0.01) {
    const glowR = r * (1.28 + lidFlipPhase * 0.66);
    const glow = ctx.createRadialGradient(0, 0, r * 0.12, 0, 0, glowR);
    glow.addColorStop(0, `rgba(255, 246, 200, ${0.85 * haloStrength})`);
    glow.addColorStop(0.42, `rgba(255, 224, 130, ${0.34 * haloStrength})`);
    glow.addColorStop(0.78, `rgba(255, 224, 130, ${0.08 * haloStrength})`);
    glow.addColorStop(1, 'rgba(255, 224, 130, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Layer 1: Top lid (lifts slightly first, then tips rightward behind bowl)
  const lidTx = lerp(0, r * 0.62, lidFlipPhase);
  const lidTy =
    -lerp(0, r * 0.16, lidLiftPhase) - lerp(0, r * 0.56, lidFlipPhase);
  const lidRot = lerp(0, 0.18, lidLiftPhase) + lerp(0, 0.62, lidFlipPhase);

  ctx.save();
  ctx.translate(lidTx, lidTy);
  ctx.rotate(lidRot);

  // Outer curved dome of lid + its curved studio reflections.
  // Drawn BEFORE the interior cavity and gold mouth rim so neither is ever
  // overlapped by exterior highlights.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, Math.PI, Math.PI * 2);
  ctx.closePath();
  const topShellGrad = ctx.createRadialGradient(
    -r * 0.32,
    -r * 0.42,
    r * 0.1,
    0,
    -r * 0.22,
    r * 1.05,
  );
  topShellGrad.addColorStop(0, palette.light);
  topShellGrad.addColorStop(0.5, palette.mid);
  topShellGrad.addColorStop(1, palette.deep);
  ctx.fillStyle = topShellGrad;
  ctx.fill();
  ctx.clip();

  const lidPitch = Math.max(0.14, lidRimRy / r);
  drawSphericalWindowReflection(ctx, r, {
    latMin: 24,
    latMax: 78,
    lonMin: -60,
    lonMax: -8,
    pitchRad: lidPitch,
    alphaStart: 0.78,
    alphaEnd: 0.24,
    latGapDeg: 4.8,
    lonGapDeg: 5.6,
    cornerDeg: 2.2,
    splitRowRatio: 0.44,
    splitColRatio: 0.48,
  });
  drawSphericalEdgeGlint(ctx, r, {
    latMin: 20,
    latMax: 52,
    lonMin: 52,
    lonMax: 72,
    pitchRad: lidPitch,
    alphaStart: 0.36,
    alphaEnd: 0.08,
    cornerDeg: 2.8,
  });
  ctx.restore();

  // Warm cream inner dome cavity (visible as soon as lid lifts; naturally
  // occludes the lower edge of outer reflections behind the gold mouth rim).
  if (open > 0.04) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, r, lidRimRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = palette.interior;
    ctx.fill();

    // Soft recessed interior shading inside lid
    const lidInnerShade = ctx.createRadialGradient(0, -lidRimRy * 0.3, r * 0.1, 0, 0, r);
    lidInnerShade.addColorStop(0, 'rgba(130, 96, 52, 0.36)');
    lidInnerShade.addColorStop(0.7, 'rgba(168, 128, 76, 0.12)');
    lidInnerShade.addColorStop(1, 'rgba(255, 244, 222, 0.18)');
    ctx.fillStyle = lidInnerShade;
    ctx.fill();

    // Champagne-gold rim bevel on lid mouth
    ctx.strokeStyle = createGoldRimGradient(ctx, r);
    ctx.lineWidth = rimThickness;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Layer 2: Warm seam peek glow between bowl and lid
  if (seamGlow > 0.02 && open < 0.45) {
    const seamFade = 1 - clamp((open - 0.16) / 0.29, 0, 1);
    const sg = ctx.createRadialGradient(0, bowlY - r * 0.06, r * 0.05, 0, bowlY - r * 0.06, r * 0.92);
    sg.addColorStop(0, `rgba(255, 246, 190, ${0.95 * seamGlow * seamFade})`);
    sg.addColorStop(0.6, `rgba(255, 206, 110, ${0.45 * seamGlow * seamFade})`);
    sg.addColorStop(1, 'rgba(255, 206, 110, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.ellipse(0, bowlY - r * 0.06, r * 0.95, r * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Layer 3: Bottom bowl interior back half (drawn behind gift box)
  ctx.save();
  ctx.translate(bowlX, bowlY);
  if (open > 0.04) {
    ctx.beginPath();
    ctx.ellipse(0, 0, r, bowlRimRy, 0, 0, Math.PI * 2);
    const bowlInGrad = ctx.createLinearGradient(0, -bowlRimRy, 0, bowlRimRy);
    bowlInGrad.addColorStop(0, '#c8a978');
    bowlInGrad.addColorStop(0.55, palette.interior);
    bowlInGrad.addColorStop(1, '#fff3da');
    ctx.fillStyle = bowlInGrad;
    ctx.fill();

    // Back gold rim arc
    ctx.beginPath();
    ctx.ellipse(0, 0, r, bowlRimRy, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = createGoldRimGradient(ctx, r);
    ctx.lineWidth = rimThickness;
    ctx.stroke();
  }

  // Layer 4: Isolated 3D gift box rising from inside the bowl (strictly behind front shell wall!)
  if (rise > 0.01) {
    ctx.save();
    // Clip the bottom below the front lip curve so box bottom never leaks outside bowl silhouette
    ctx.beginPath();
    ctx.moveTo(-r * 1.4, -r * 2.2);
    ctx.lineTo(r * 1.4, -r * 2.2);
    ctx.lineTo(r * 1.4, r * 0.5);
    ctx.quadraticCurveTo(0, bowlRimRy * 1.15 + r * 0.02, -r * 1.4, r * 0.5);
    ctx.closePath();
    ctx.clip();

    const s = (GIFT_BOX_SPEC.widthRatioToDiameter * diameter) / GIFT_BOX_SPEC.bodyWidth;
    const drawW = GIFT_BOX_SPEC.width * s;
    const drawH = GIFT_BOX_SPEC.height * s;
    const bodyH = GIFT_BOX_SPEC.bodyHeight * s;
    // Anchor rests deep inside the bowl cavity so ~30% of the lower box stays hidden behind front wall
    const hiddenY = bowlRimRy * 0.56 + bodyH * 0.45;
    const finalAnchorY = bowlRimRy * 0.5 + bodyH * 0.28;
    const anchorY = lerp(hiddenY, finalAnchorY, easeOutCubic(rise));
    const anchorX = 0;

    if (giftImg && giftImg.naturalWidth > 0) {
      const drawX = anchorX - GIFT_BOX_SPEC.anchorX * s;
      const drawY = anchorY - GIFT_BOX_SPEC.anchorY * s;
      ctx.drawImage(giftImg, drawX, drawY, drawW, drawH);
    } else {
      drawFallbackGiftBox(ctx, anchorX, anchorY, GIFT_BOX_SPEC.widthRatioToDiameter * diameter);
    }
    ctx.restore();
  }

  // Layer 5: Bottom bowl front ceramic wall + gold front lip (occludes gift box bottom!)
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI);
  if (open > 0.04) {
    // Follow the front-facing curve of the inner lip so the cavity opens cleanly behind it
    ctx.ellipse(0, 0, r, bowlRimRy, 0, Math.PI, 0, true);
  }
  ctx.closePath();
  const botGrad = ctx.createRadialGradient(
    -r * 0.28,
    r * 0.24,
    r * 0.08,
    r * 0.04,
    r * 0.34,
    r * 1.08,
  );
  botGrad.addColorStop(0, palette.light);
  botGrad.addColorStop(0.5, palette.mid);
  botGrad.addColorStop(1, palette.deep);
  ctx.fillStyle = botGrad;
  ctx.fill();

  // Clip exterior bounce light and curved window reflection strictly to the
  // front outer ceramic crescent (never inside the open mouth or gift box).
  ctx.clip();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.9, Math.PI * 0.14, Math.PI * 0.46);
  ctx.strokeStyle = palette.bounce;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = Math.max(2.2, r * 0.08);
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.globalAlpha = 1;

  const bowlPitch = Math.max(0.14, bowlRimRy / r);
  drawSphericalWindowReflection(ctx, r, {
    latMin: -36,
    latMax: -2,
    lonMin: -54,
    lonMax: -22,
    pitchRad: bowlPitch,
    alphaStart: 0.62,
    alphaEnd: 0.14,
    latGapDeg: 4.2,
    lonGapDeg: 4.8,
    cornerDeg: 1.9,
    splitRowRatio: 0.48,
    splitColRatio: 0.48,
  });
  ctx.restore();

  // Front gold lip bevel (always on top of the gift box bottom)
  ctx.beginPath();
  ctx.ellipse(0, 0, r, Math.max(r * 0.025, bowlRimRy), 0, 0, Math.PI);
  ctx.strokeStyle = createGoldRimGradient(ctx, r);
  ctx.lineWidth = rimThickness * 1.05;
  ctx.stroke();

  // Crisp lip top sheen
  ctx.beginPath();
  ctx.ellipse(0, -rimThickness * 0.22, r - 1, Math.max(r * 0.022, bowlRimRy), 0, 0.06 * Math.PI, 0.94 * Math.PI);
  ctx.strokeStyle = 'rgba(255, 252, 234, 0.7)';
  ctx.lineWidth = Math.max(1.2, r * 0.018);
  ctx.stroke();

  ctx.restore();

  // Layer 6: Accent golden sparkles matching share.png / 同色开壳分镜
  const sp = lidFlipPhase * sparkleAlpha;
  if (sp > 0.04) {
    drawFourPointStar(ctx, -r * 1.05, -r * 0.55, r * 0.18 * sp, '#f6c949', sp);
    drawFourPointStar(ctx, r * 1.24, -r * 0.88, r * 0.19 * sp, '#f6c949', sp);
    drawFourPointStar(ctx, r * 1.02, r * 0.48, r * 0.15 * sp, '#f6c949', sp);
    // Warm orange burst rays top-left of bow (matching share.png energy!)
    ctx.save();
    ctx.globalAlpha = sp * 0.92;
    ctx.translate(-r * 0.82, -r * 0.92);
    ctx.fillStyle = '#f5a623';
    for (const [rx, ry, rot] of [
      [-r * 0.12, r * 0.08, -0.78],
      [r * 0.06, -r * 0.04, -0.45],
      [r * 0.28, -r * 0.08, -0.14],
    ] as const) {
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.roundRect(-r * 0.045, -r * 0.15, r * 0.09, r * 0.28, r * 0.045);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Fits the fully opened hero capsule + gift box + glow cleanly inside the
 * sharing screen's left canvas with generous breathing room so zero halo/lid clipping occurs.
 */
export function drawStaticShareCapsule(
  ctx: CanvasRenderingContext2D,
  opts: {
    readonly width: number;
    readonly height: number;
    readonly colorIndex: number;
    readonly giftImg?: HTMLImageElement | null;
  },
): void {
  const { width, height, colorIndex, giftImg = null } = opts;
  ctx.clearRect(0, 0, width, height);
  // Generous margin ensures tilted lid, sparkles, and golden glow halo fade to 0 inside canvas bounds
  const diameter = Math.min(width / 1.98, height / 1.98);
  const cx = width * 0.47;
  const cy = height * 0.59;
  drawOpeningCapsuleHero(ctx, {
    cx,
    cy,
    diameter,
    colorIndex,
    openProgress: 1,
    giftRise: 1,
    seamGlow: 0,
    angle: 0,
    giftImg,
    sparkleAlpha: 1,
  });
}

/**
 * Returns the exact CSS-space anchor center and closed-ball diameter that
 * drawStaticShareCapsule will settle into inside a given target rect.
 */
export function getShareTargetPose(rect: DOMRect): {
  readonly cx: number;
  readonly cy: number;
  readonly diameter: number;
} {
  const diameter = Math.min(rect.width / 1.98, rect.height / 1.98);
  return {
    cx: rect.left + rect.width * 0.47,
    cy: rect.top + rect.height * 0.59,
    diameter,
  };
}
