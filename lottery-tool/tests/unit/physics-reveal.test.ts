// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPoolCounts } from '../../src/core/session';
import { MACHINE_CALIBRATION } from '../../src/scene/machineCalibration';
import { GachaponPhysics } from '../../src/scene/physics';
import {
  clearSessionColors,
  getFallbackRoundColor,
  loadRoundColor,
  resolveRoundColor,
  saveRoundColor,
} from '../../src/storage/appearanceStore';

describe('Bottom paddle physics, capacity, and drop-hole lifecycle', () => {
  for (const count of [1, 3, 20, 37, 50, 51]) {
    it(`supports count=${count}: captures, drops cleanly once, and respects capacity`, () => {
      const physics = new GachaponPhysics();
      const visible = Math.min(count, 50);
      physics.syncBallCount(visible);
      assert.equal(physics.getBalls().length, visible);

      // Run bottom paddle wheel gently for ~0.5s
      for (let i = 0; i < 30; i += 1) {
        physics.drivePaddleWheel(1 / 60, 8.5);
        physics.update(1 / 60);
      }

      const captured = physics.beginCaptureToHole();
      assert.ok(captured, `Expected to capture a capsule when count=${count}`);
      assert.equal(physics.getCaptureStage(), 'rolling_to_hole');

      // Roll toward hole
      for (let i = 0; i < 30; i += 1) {
        physics.update(1 / 60);
      }

      // Drop into internal duct
      physics.startDropIntoHole();
      assert.equal(physics.getCaptureStage(), 'dropping_in_hole');
      for (let i = 0; i < 30; i += 1) {
        physics.update(1 / 60);
      }

      assert.equal(physics.isCapturedBallFullyHidden(), true);
      const removed = physics.finishDropFromChamber();
      assert.ok(removed);
      assert.equal(removed.colorIndex, captured.colorIndex);
      assert.equal(physics.getBalls().length, visible - 1);

      // Calling finish a second time must be a safe no-op (single remove guarantee)
      assert.equal(physics.finishDropFromChamber(), null);
      assert.equal(physics.getBalls().length, visible - 1);

      // Refill check: 51 -> 50 refills once; 50 -> 49 does NOT refill
      if (count > 50) {
        physics.dropRefillBall();
        assert.equal(physics.getBalls().length, 50);
      } else {
        assert.equal(physics.getBalls().length, count - 1);
      }
    });
  }

  it('computes pool refill counts accurately for 51->50 and 50->49', () => {
    const makeGifts = (n: number, drawnCount: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `g_${i + 1}`,
        name: `礼${i + 1}`,
        donorId: `p_${i + 1}`,
        donorName: `人${i + 1}`,
        drawn: i < drawnCount,
      }));

    assert.deepEqual(getPoolCounts(makeGifts(51, 0), 50), {
      totalRemaining: 51,
      inChamber: 50,
      pendingRefill: 1,
      capacity: 50,
    });
    assert.deepEqual(getPoolCounts(makeGifts(51, 1), 50), {
      totalRemaining: 50,
      inChamber: 50,
      pendingRefill: 0,
      capacity: 50,
    });
    assert.deepEqual(getPoolCounts(makeGifts(51, 2), 50), {
      totalRemaining: 49,
      inChamber: 49,
      pendingRefill: 0,
      capacity: 50,
    });
  });

  it('drives bottom capsules directly and leaves top layers untouched on a single tick', () => {
    const physics = new GachaponPhysics();
    physics.syncBallCount(37);
    const before = physics.getBalls().map((b) => ({ vx: b.vx, vy: b.vy, y: b.y }));
    const ys = before.map((b) => b.y).sort((a, b) => a - b);
    const topThreshold = ys[8]!;
    const bottomThreshold = ys[ys.length - 9]!;

    // Single paddle sweep tick (measures direct impulse delta before collision propagation)
    physics.drivePaddleWheel(1 / 60, 9.0);
    const after = physics.getBalls();
    let bottomDeltaSum = 0;
    let bottomCount = 0;
    let topDeltaSum = 0;
    let topCount = 0;

    for (let i = 0; i < after.length; i += 1) {
      const b = after[i]!;
      const delta = Math.hypot(b.vx - before[i]!.vx, b.vy - before[i]!.vy);
      if (before[i]!.y >= bottomThreshold) {
        bottomDeltaSum += delta;
        bottomCount += 1;
      } else if (before[i]!.y <= topThreshold) {
        topDeltaSum += delta;
        topCount += 1;
      }
    }

    assert.ok(bottomCount > 0 && topCount > 0);
    assert.ok(bottomDeltaSum / bottomCount > 5, 'Expected bottom layer to be actively driven');
    assert.equal(topDeltaSum, 0, 'Expected top layer to receive zero direct burst');
  });

  it('revolves outer/mid capsules at least ~1 full turn during a 1.4s draw spin', () => {
    const physics = new GachaponPhysics();
    physics.syncBallCount(37);
    const cx = MACHINE_CALIBRATION.chamber.cx * MACHINE_CALIBRATION.logicalWidth;
    const cy = MACHINE_CALIBRATION.chamber.cy * MACHINE_CALIBRATION.logicalHeight;
    const rx = MACHINE_CALIBRATION.chamber.rx * MACHINE_CALIBRATION.logicalWidth;
    const ry = MACHINE_CALIBRATION.chamber.ry * MACHINE_CALIBRATION.logicalHeight;

    const tracked = physics.getBalls().map((b) => ({
      id: b.id,
      prevAngle: Math.atan2((b.y - cy) / ry, (b.x - cx) / rx),
      initMag: Math.hypot((b.x - cx) / rx, (b.y - cy) / ry),
      accum: 0,
    }));

    const dt = 1 / 60;
    const steps = Math.round(1.4 / dt);
    for (let i = 0; i < steps; i += 1) {
      const t = 0.08 + i * dt;
      let env: number;
      if (t < 0.22) {
        env = 0.45 + 0.9 * Math.sin(((t - 0.08) / 0.14) * Math.PI * 0.5);
      } else if (t <= 1.18) {
        env = 1.35;
      } else {
        env = 1.35 * Math.max(0, 1 - (t - 1.18) / 0.3);
      }
      physics.drivePaddleWheel(dt, 9.5 * env);
      physics.update(dt);

      const balls = physics.getBalls();
      for (let j = 0; j < balls.length; j += 1) {
        const b = balls[j]!;
        const tr = tracked[j]!;
        const cur = Math.atan2((b.y - cy) / ry, (b.x - cx) / rx);
        let d = tr.prevAngle - cur; // positive for bottom->right->top->left->bottom
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        tr.accum += d;
        tr.prevAngle = cur;
      }
    }

    const outer = tracked.filter((t) => t.initMag >= 0.45);
    assert.ok(outer.length > 0);
    const meanRev = outer.reduce((s, t) => s + t.accum, 0) / outer.length;
    assert.ok(
      meanRev >= Math.PI * 1.8,
      `Expected mean orbital revolution >= 1.8*PI (~324°), got ${(meanRev * 180 / Math.PI).toFixed(1)}°`,
    );
  });
});

describe('Appearance color store isolation', () => {
  it('saves, loads, falls back, and clears colors per sessionId independently', () => {
    const s1 = 'test-sess-a';
    const s2 = 'test-sess-b';
    clearSessionColors(s1);
    clearSessionColors(s2);

    assert.equal(loadRoundColor(s1, 1), null);
    assert.equal(resolveRoundColor(s1, 1), getFallbackRoundColor(1));

    saveRoundColor(s1, 1, 3);
    saveRoundColor(s1, 2, 1);
    saveRoundColor(s2, 1, 4);

    assert.equal(loadRoundColor(s1, 1), 3);
    assert.equal(loadRoundColor(s1, 2), 1);
    assert.equal(loadRoundColor(s2, 1), 4);

    clearSessionColors(s1);
    assert.equal(loadRoundColor(s1, 1), null);
    assert.equal(loadRoundColor(s2, 1), 4);

    clearSessionColors(s2);
  });
});
