// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { CAPSULE_PALETTES, MACHINE_CALIBRATION } from './machineCalibration';

export interface CapsuleBall {
  readonly id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  angularVel: number;
  colorIndex: number;
}

const FIXED_DT = 1 / 60;
const GRAVITY = 1350; // logical px / s^2
const DAMPING = 0.985;
const RESTITUTION = 0.3;
const SOLVER_ITERATIONS = 8;
const WALL_MARGIN = 2;

export type CaptureStage = 'none' | 'rolling_to_hole' | 'dropping_in_hole';

export class GachaponPhysics {
  private balls: CapsuleBall[] = [];
  private nextId = 1;
  private accumulator = 0;
  private rngState = 0x9e3779b9;
  private capturedBallId: number | null = null;
  private captureStage: CaptureStage = 'none';
  private paddleAngle = 0;
  private paddleActiveTimer = 0;
  private paddleSweepDir = 1;

  private readonly cx: number;
  private readonly cy: number;
  private readonly rx: number;
  private readonly ry: number;
  private readonly flatTopY: number;
  private readonly flatBottomY: number;
  private readonly refillTopY: number;
  private readonly holeX: number;
  private readonly holeY: number;
  private readonly holeRy: number;
  private readonly paddleCx: number;
  private readonly paddleCy: number;
  private readonly paddleReachX: number;
  private readonly paddleBandH: number;

  constructor() {
    const W = MACHINE_CALIBRATION.logicalWidth;
    const H = MACHINE_CALIBRATION.logicalHeight;
    const c = MACHINE_CALIBRATION.chamber;
    const dh = MACHINE_CALIBRATION.dropHole;
    const pd = MACHINE_CALIBRATION.paddle;
    this.cx = c.cx * W;
    this.cy = c.cy * H;
    this.rx = c.rx * W;
    this.ry = c.ry * H;
    this.flatTopY = c.flatTopY * H;
    this.flatBottomY = c.flatBottomY * H;
    this.refillTopY = c.refillTopY * H;
    this.holeX = dh.cx * W;
    this.holeY = dh.cy * H;
    this.holeRy = dh.ry * H;
    this.paddleCx = pd.cx * W;
    this.paddleCy = pd.cy * H;
    this.paddleReachX = pd.reachX * W;
    this.paddleBandH = pd.activeBandHeight * H;
  }

  private rand(): number {
    this.rngState = (this.rngState + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.rngState ^ (this.rngState >>> 15), 1 | this.rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  }

  private computeRadius(count: number): number {
    if (count <= 20) return 45;
    if (count <= 37) {
      return 45 - ((count - 20) / 17) * 7;
    }
    return Math.max(33, 38 - ((count - 37) / 13) * 5);
  }

  getBalls(): readonly CapsuleBall[] {
    return this.balls;
  }

  /**
   * Synchronizes the number of visible capsules in the chamber.
   * Preserves existing ball positions when possible; settles smoothly on init.
   */
  syncBallCount(targetCount: number): void {
    const clamped = Math.max(0, Math.min(50, targetCount));
    const radius = this.computeRadius(Math.max(clamped, 1));

    if (this.balls.length === clamped) {
      for (const b of this.balls) {
        b.radius = radius;
      }
      return;
    }

    if (this.balls.length > clamped) {
      // Clear stale capture if syncing downward
      this.capturedBallId = null;
      this.captureStage = 'none';
      // Remove excess balls from the top/end
      this.balls.length = clamped;
      for (const b of this.balls) b.radius = radius;
      return;
    }

    const wasEmpty = this.balls.length === 0;
    const toAdd = clamped - this.balls.length;
    const colsPerRow = Math.max(
      4,
      Math.floor(((this.rx - radius - WALL_MARGIN) * 1.72) / (radius * 2.02)),
    );

    for (let i = 0; i < toAdd; i += 1) {
      let spawnX: number;
      let spawnY: number;

      if (wasEmpty) {
        if (clamped <= 6) {
          // Spread small counts gently between chamber center and drop hole for natural staging
          const span = Math.min(clamped - 1, 5) * radius * 2.08;
          const anchorX = Math.min(this.holeX - radius * 0.6, this.cx + span * 0.25);
          spawnX =
            anchorX -
            span * 0.5 +
            i * radius * 2.08 +
            (this.rand() - 0.5) * 6;
          spawnY = this.flatBottomY - radius - WALL_MARGIN - this.rand() * 4;
        } else {
          const row = Math.floor(i / colsPerRow);
          const col = i % colsPerRow;
          const stagger = row % 2 === 1 ? radius * 0.55 : -radius * 0.25;
          const stepX = radius * 2.02;
          const rowWidth = (colsPerRow - 1) * stepX;
          spawnX =
            this.cx - rowWidth * 0.5 + col * stepX + stagger + (this.rand() - 0.5) * 6;
          spawnY =
            this.flatBottomY -
            radius -
            WALL_MARGIN -
            row * (radius * 1.82) -
            this.rand() * 6;
        }
      } else {
        spawnX = this.cx + (this.rand() - 0.5) * (this.rx - radius - WALL_MARGIN) * 1.1;
        spawnY = Math.max(this.refillTopY, this.flatTopY) + radius + WALL_MARGIN + this.rand() * 14;
      }

      const ball: CapsuleBall = {
        id: this.nextId++,
        x: spawnX,
        y: spawnY,
        vx: (this.rand() - 0.5) * 70,
        vy: wasEmpty ? 0 : 120 + this.rand() * 60,
        radius,
        angle: this.rand() * Math.PI * 2,
        angularVel: (this.rand() - 0.5) * 2.2,
        colorIndex: (this.nextId - 2) % CAPSULE_PALETTES.length,
      };
      this.constrainBallToChamber(ball, false);
      this.balls.push(ball);
    }

    for (const b of this.balls) b.radius = radius;

    // Pre-settle initial heap so it opens looking full and natural without overlap
    if (wasEmpty && clamped > 0) {
      for (let step = 0; step < 120; step += 1) {
        this.stepFixed(FIXED_DT);
      }
      for (const b of this.balls) {
        b.vx *= 0.1;
        b.vy *= 0.1;
        b.angularVel *= 0.1;
      }
    }
  }

  /**
   * Drives a coherent rotary vortex around the glass dome seeded from the bottom
   * ~2 capsule layers. Lower capsules accelerate tangentially along the elliptical
   * wall (bottom -> right -> top -> left -> bottom) so the heap visibly completes
   * a full 360°+ revolution during the draw spin while keeping upper layers free
   * of direct single-tick impulses.
   */
  drivePaddleWheel(dt: number, angularSpeed: number): void {
    if (Math.abs(angularSpeed) < 0.01) return;
    this.paddleAngle += angularSpeed * dt;
    this.paddleActiveTimer = 0.08;
    const sweepDir = angularSpeed >= 0 ? 1 : -1;
    this.paddleSweepDir = sweepDir;

    const smallPool = this.balls.length <= 6;
    const maxSpeed = smallPool ? 1600 : 2150;
    const maxVyUp = smallPool ? -1400 : -1950;
    const bandTop = this.flatBottomY - this.paddleBandH;
    const speedFactor = Math.min(Math.abs(angularSpeed) / 8, 1.5);
    const invRx = 1 / Math.max(this.rx, 1);
    const invRy = 1 / Math.max(this.ry, 1);

    for (const b of this.balls) {
      if (b.id === this.capturedBallId) continue;
      if (b.y + b.radius < bandTop) continue;

      // Height falloff: strongest on bottom layer, fades rapidly above ~2 layers
      const heightRatio = Math.max(
        0,
        Math.min(1, (b.y + b.radius - bandTop) / this.paddleBandH),
      );
      const dx = (b.x - this.cx) * invRx;
      const dy = (b.y - this.cy) * invRy;
      const mag = Math.hypot(dx, dy) || 1;
      // Elliptical tangent: bottom->right, right->up, top->left, left->down (for sweepDir=+1)
      const tx = (dy / mag) * sweepDir;
      const ty = (-dx / mag) * sweepDir;

      const lugPulse =
        0.72 +
        0.48 * Math.max(0, Math.cos(dx * Math.PI * 1.4 - this.paddleAngle * 1.6));

      const accel = heightRatio * lugPulse * speedFactor * (smallPool ? 3800 : 6200);
      const dvx = tx * accel * dt;
      const dvy =
        ty * accel * dt -
        heightRatio * lugPulse * speedFactor * (smallPool ? 750 : 1850) * dt;

      b.vx += dvx;
      b.vy = Math.max(maxVyUp, b.vy + dvy);

      const spd = Math.hypot(b.vx, b.vy);
      if (spd > maxSpeed) {
        const s = maxSpeed / spd;
        b.vx *= s;
        b.vy *= s;
      }

      b.angularVel += dvx / Math.max(b.radius * 0.55, 10);
    }
  }

  getPaddleAngle(): number {
    return this.paddleAngle;
  }

  /**
   * Legacy gentle impulse helper kept only for unit compatibility.
   */
  agitate(intensity: number = 1): void {
    this.drivePaddleWheel(0.08, 6.5 * intensity);
  }

  /**
   * Selects the best bottom capsule near the drop hole based on horizontal distance,
   * vertical closeness to the floor tray, and velocity heading toward the hole.
   */
  beginCaptureToHole(): { id: number; colorIndex: number } | null {
    if (this.balls.length === 0) return null;
    let bestIdx = 0;
    let bestScore = Infinity;
    for (let i = 0; i < this.balls.length; i += 1) {
      const b = this.balls[i]!;
      const targetY = this.flatBottomY - b.radius - WALL_MARGIN;
      const distX = Math.abs(b.x - this.holeX);
      const distY = Math.abs(b.y - targetY);
      const headingSign = Math.sign(this.holeX - b.x);
      const headingBonus = headingSign !== 0 && Math.sign(b.vx) === headingSign ? -22 : 0;
      const score = distX + distY * 2.5 + headingBonus;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    const chosen = this.balls[bestIdx]!;
    this.capturedBallId = chosen.id;
    this.captureStage = 'rolling_to_hole';
    return { id: chosen.id, colorIndex: chosen.colorIndex };
  }

  /**
   * Returns true once the dropping capsule has sunk completely below the drop hole rim.
   */
  isCapturedBallFullyHidden(): boolean {
    if (this.capturedBallId === null || this.captureStage !== 'dropping_in_hole') {
      return false;
    }
    const b = this.balls.find((item) => item.id === this.capturedBallId);
    if (!b) return true;
    return b.y - b.radius > this.holeY + this.holeRy * 0.7;
  }

  getCapturedBallSnapshot(): {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly angle: number;
    readonly colorIndex: number;
  } | null {
    if (this.capturedBallId === null) return null;
    const b = this.balls.find((item) => item.id === this.capturedBallId);
    if (!b) return null;
    return {
      id: b.id,
      x: b.x,
      y: b.y,
      radius: b.radius,
      angle: b.angle,
      colorIndex: b.colorIndex,
    };
  }

  /**
   * Releases floor support on the captured capsule so it drops straight into the hole.
   */
  startDropIntoHole(): void {
    if (this.capturedBallId === null) return;
    this.captureStage = 'dropping_in_hole';
    const b = this.balls.find((item) => item.id === this.capturedBallId);
    if (b) {
      b.vx *= 0.2;
      b.vy = Math.max(b.vy, 180);
    }
  }

  /**
   * Removes the captured capsule after it sinks inside the drop hole.
   */
  finishDropFromChamber(): { x: number; y: number; colorIndex: number } | null {
    if (this.capturedBallId === null) return null;
    const idx = this.balls.findIndex((item) => item.id === this.capturedBallId);
    const [removed] = idx >= 0 ? this.balls.splice(idx, 1) : [];
    this.capturedBallId = null;
    this.captureStage = 'none';
    if (!removed) return null;
    return { x: removed.x, y: removed.y, colorIndex: removed.colorIndex };
  }

  getCaptureStage(): CaptureStage {
    return this.captureStage;
  }

  getCapturedBallId(): number | null {
    return this.capturedBallId;
  }

  /**
   * Immediately removes the capsule closest to the drop hole (used in reducedMotion).
   */
  popLowestBall(): number {
    if (this.balls.length === 0) return 0;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < this.balls.length; i += 1) {
      const b = this.balls[i]!;
      const targetY = this.flatBottomY - b.radius - WALL_MARGIN;
      const d = Math.hypot(b.x - this.holeX, (b.y - targetY) * 1.15);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [removed] = this.balls.splice(bestIdx, 1);
    return removed ? removed.colorIndex : 0;
  }

  /**
   * Drops a single refill capsule in from the top of the glass dome.
   */
  dropRefillBall(): void {
    const radius = this.computeRadius(Math.max(this.balls.length + 1, 1));
    const ball: CapsuleBall = {
      id: this.nextId++,
      x: this.cx + (this.rand() - 0.5) * (this.rx - radius - WALL_MARGIN) * 0.6,
      y: Math.max(this.refillTopY, this.flatTopY) + radius + WALL_MARGIN + 2,
      vx: (this.rand() - 0.5) * 110,
      vy: 240,
      radius,
      angle: this.rand() * Math.PI * 2,
      angularVel: (this.rand() - 0.5) * 6,
      colorIndex: (this.nextId - 2) % CAPSULE_PALETTES.length,
    };
    this.constrainBallToChamber(ball, false);
    this.balls.push(ball);
  }

  update(deltaSeconds: number): void {
    const clampedDt = Math.min(deltaSeconds, 0.05);
    this.accumulator += clampedDt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 4) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps += 1;
    }
    if (steps >= 4) {
      this.accumulator = 0;
    }
  }

  private constrainBallToChamber(b: CapsuleBall, applyImpulse: boolean): void {
    // 1. Elliptical glass side wall (disabled while dropping inside internal duct)
    const isDropping =
      b.id === this.capturedBallId && this.captureStage === 'dropping_in_hole';
    if (!isDropping) {
      const effRx = Math.max(10, this.rx - b.radius - WALL_MARGIN);
      const effRy = Math.max(10, this.ry - b.radius - WALL_MARGIN);
      const normX = (b.x - this.cx) / effRx;
      const normY = (b.y - this.cy) / effRy;
      const magSq = normX * normX + normY * normY;
      if (magSq > 1) {
        const mag = Math.sqrt(magSq);
        const clampedNx = normX / mag;
        const clampedNy = normY / mag;
        b.x = this.cx + clampedNx * effRx;
        b.y = this.cy + clampedNy * effRy;

        if (applyImpulse) {
          const nx = clampedNx / effRx;
          const ny = clampedNy / effRy;
          const nLen = Math.hypot(nx, ny) || 1;
          const unx = nx / nLen;
          const uny = ny / nLen;
          const vDotN = b.vx * unx + b.vy * uny;
          if (vDotN > 0) {
            b.vx -= (1 + RESTITUTION) * vDotN * unx;
            b.vy -= (1 + RESTITUTION) * vDotN * uny;
          }
        }
      }
    }

    // 2. Flat top ceiling stop
    const minTop = this.flatTopY + b.radius + WALL_MARGIN;
    if (b.y < minTop) {
      b.y = minTop;
      if (applyImpulse) {
        if (b.vy < 0) b.vy = -b.vy * RESTITUTION;
        b.vx *= 0.96;
      }
    }

    // 3. Flat bottom tray stop (disabled for the capsule currently dropping into the duct)
    if (!isDropping) {
      const maxBottom = this.flatBottomY - b.radius - WALL_MARGIN;
      if (b.y > maxBottom) {
        b.y = maxBottom;
        if (applyImpulse) {
          if (b.vy > 0) b.vy = -b.vy * RESTITUTION;
          const floorFriction = this.paddleActiveTimer > 0 ? 0.992 : 0.94;
          b.vx *= floorFriction;
          const targetAngularVel = b.vx / Math.max(b.radius, 10);
          b.angularVel += (targetAngularVel - b.angularVel) * 0.45;
        }
      }
    }
  }

  private stepFixed(dt: number): void {
    const balls = this.balls;
    const n = balls.length;
    if (n === 0) return;

    const vortexActive = this.paddleActiveTimer > 0;
    if (vortexActive) {
      this.paddleActiveTimer = Math.max(0, this.paddleActiveTimer - dt);
    }
    const damping = vortexActive ? 0.996 : DAMPING;
    const smallPool = n <= 6;
    const invRx = 1 / Math.max(this.rx, 1);
    const invRy = 1 / Math.max(this.ry, 1);

    // 1. Integrate forces
    for (let i = 0; i < n; i += 1) {
      const b = balls[i]!;
      const isCaptured = b.id === this.capturedBallId;

      if (isCaptured && this.captureStage === 'rolling_to_hole') {
        const dx = this.holeX - b.x;
        const targetY = this.flatBottomY - b.radius - WALL_MARGIN;
        const dy = targetY - b.y;
        const desiredVx = Math.max(-720, Math.min(720, dx * 6.2));
        b.vx += (desiredVx - b.vx) * Math.min(1, dt * 11);
        if (b.vy < 0) b.vy *= 0.65;
        const desiredVy = Math.max(120, Math.min(720, dy * 6.5));
        b.vy += (desiredVy - b.vy) * Math.min(1, dt * 10);
        // Couple rolling spin naturally with horizontal motion along the chamber floor
        b.angularVel = b.vx / Math.max(b.radius, 10);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.angle += b.angularVel * dt;
        continue;
      }

      if (isCaptured && this.captureStage === 'dropping_in_hole') {
        const dx = this.holeX - b.x;
        b.vx += dx * 28 * dt;
        b.vx *= 0.85;
        b.vy += GRAVITY * 1.45 * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.angle += b.angularVel * dt;
        continue;
      }

      b.vy += (vortexActive ? GRAVITY * 0.18 : GRAVITY) * dt;

      if (vortexActive && !isCaptured) {
        const dx = (b.x - this.cx) * invRx;
        const dy = (b.y - this.cy) * invRy;
        const mag = Math.hypot(dx, dy);
        if (mag > 0.25) {
          const tx = (dy / mag) * this.paddleSweepDir;
          const ty = (-dx / mag) * this.paddleSweepDir;
          const ringWeight = Math.min(1.25, 0.45 + (mag - 0.25) * 1.15);
          // Carry momentum around the curved dome so capsules complete a full 360°+ revolution
          const carrySpeed = smallPool ? 1380 : 1860;
          const targetVx = tx * carrySpeed * ringWeight;
          const targetVy = ty * carrySpeed * ringWeight;
          const blend = Math.min(1, dt * (smallPool ? 6.5 : 7.8));
          b.vx += (targetVx - b.vx) * blend;
          b.vy += (targetVy - b.vy) * blend;
          // Gentle inward centripetal pull on the upper/side wall so balls stay in a tight drum loop
          if (mag > 0.68) {
            const pull = (smallPool ? 680 : 980) * (mag - 0.68) * dt;
            b.vx -= (dx / mag) * pull;
            b.vy -= (dy / mag) * pull;
          }
          const spinSign = this.paddleSweepDir;
          b.angularVel += (spinSign * 12.0 * ringWeight - b.angularVel) * Math.min(1, dt * 5.5);
        } else {
          // Smooth inner swirl so center capsules rotate organically with the drum
          const tx = (dy / Math.max(mag, 0.08)) * this.paddleSweepDir;
          const ty = (-dx / Math.max(mag, 0.08)) * this.paddleSweepDir;
          b.vx += tx * 1100 * mag * dt;
          b.vy += ty * 1100 * mag * dt;
        }
      }

      b.vx *= damping;
      b.vy *= damping;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.angularVel * dt;
      b.angularVel *= vortexActive ? 0.985 : 0.955;
    }

    // 2. Iterative constraint solver (ball-ball + truncated-ellipse chamber)
    for (let iter = 0; iter < SOLVER_ITERATIONS; iter += 1) {
      const applyVel = iter === 0;

      // Ball-ball collisions
      for (let i = 0; i < n; i += 1) {
        const a = balls[i]!;
        for (let j = i + 1; j < n; j += 1) {
          const b = balls[j]!;
          // Dropping capsule falls cleanly through the hole without colliding with floor balls
          if (
            this.captureStage === 'dropping_in_hole' &&
            (a.id === this.capturedBallId || b.id === this.capturedBallId)
          ) {
            continue;
          }
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const minDist = a.radius + b.radius;
          const distSq = dx * dx + dy * dy;
          if (distSq < minDist * minDist) {
            let nx: number;
            let ny: number;
            let dist: number;
            if (distSq <= 1e-6) {
              const sepAngle = ((a.id * 7 + b.id * 13) % 360) * (Math.PI / 180);
              nx = Math.cos(sepAngle);
              ny = Math.sin(sepAngle);
              dist = 0;
            } else {
              dist = Math.sqrt(distSq);
              nx = dx / dist;
              ny = dy / dist;
            }

            const overlap = (minDist - dist) * 0.5;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;

            if (applyVel) {
              const rvx = b.vx - a.vx;
              const rvy = b.vy - a.vy;
              const velAlongNormal = rvx * nx + rvy * ny;
              if (velAlongNormal < 0) {
                const impulse = (-(1 + RESTITUTION) * velAlongNormal) * 0.5;
                a.vx -= impulse * nx;
                a.vy -= impulse * ny;
                b.vx += impulse * nx;
                b.vy += impulse * ny;

                // Tangential rolling spin
                const tx = -ny;
                const ty = nx;
                const vt = rvx * tx + rvy * ty;
                a.angularVel += (vt * 0.0025) / Math.max(a.radius, 10);
                b.angularVel -= (vt * 0.0025) / Math.max(b.radius, 10);
              }
            }
          }
        }
      }

      // Chamber wall, flat top ceiling, and flat bottom tray containment
      for (let i = 0; i < n; i += 1) {
        this.constrainBallToChamber(balls[i]!, applyVel);
      }
    }

    // Gentle micro-velocity damping to prevent resting jitter
    for (let i = 0; i < n; i += 1) {
      const b = balls[i]!;
      if (Math.hypot(b.vx, b.vy) < 4) {
        b.vx *= 0.7;
        b.vy *= 0.7;
      }
      if (Math.abs(b.angularVel) < 0.04) {
        b.angularVel *= 0.7;
      }
    }
  }
}
