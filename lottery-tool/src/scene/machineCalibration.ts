// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Calibration geometry for the gachapon machine overlay.
 * assets/machine.png actual RGBA dimensions are 1024 x 1536 (aspect ratio 2:3),
 * while the logical canvas coordinate space remains 700 x 1000.
 * All normalized coordinates (0..1) map directly to (x * logicalWidth, y * logicalHeight).
 */
export interface MachineCalibration {
  readonly aspectRatio: number;
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly chamber: {
    readonly cx: number; // normalized 0..1 of width
    readonly cy: number; // normalized 0..1 of height
    readonly rx: number; // normalized horizontal half-axis of width
    readonly ry: number; // normalized vertical half-axis of height
    readonly flatTopY: number; // normalized top flat cap Y
    readonly flatBottomY: number; // normalized bottom tray Y
    readonly refillTopY: number; // normalized Y where refill balls enter
  };
  readonly knob: {
    readonly cx: number;
    readonly cy: number;
    readonly radius: number; // normalized relative to width
  };
  readonly chute: {
    readonly cx: number;
    readonly cy: number;
    readonly width: number;
    readonly height: number;
    readonly cavityLeftX: number;
    readonly cavityRightX: number;
    readonly cavityTopY: number;
    readonly backFloorY: number;
    readonly trayY: number;
    readonly frontLipY: number;
    readonly outerLipBottomY: number;
  };
  readonly dropHole: {
    readonly cx: number;
    readonly cy: number;
    readonly rx: number;
    readonly ry: number;
  };
  readonly paddle: {
    readonly cx: number;
    readonly cy: number;
    readonly reachX: number;
    readonly activeBandHeight: number; // fraction of logicalHeight above flatBottomY
  };
  readonly marqueeLights: readonly { readonly x: number; readonly y: number }[];
}

export interface GiftBoxSpec {
  readonly width: number;
  readonly height: number;
  readonly bodyWidth: number;
  readonly bodyHeight: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly widthRatioToDiameter: number;
}

/**
 * Exact measured RGBA metrics of assets/gift-box.png (1254x1254).
 * See 动画复核/设计素材说明.md.
 */
export const GIFT_BOX_SPEC: GiftBoxSpec = {
  width: 1254,
  height: 1254,
  bodyWidth: 959,
  bodyHeight: 1074,
  anchorX: 623.5,
  anchorY: 1173,
  widthRatioToDiameter: 0.68,
};

export const MACHINE_CALIBRATION: MachineCalibration = {
  aspectRatio: 1024 / 1536,
  logicalWidth: 700,
  logicalHeight: 1000,
  chamber: {
    cx: 0.5,
    cy: 0.376,
    rx: 0.444,
    ry: 0.35,
    flatTopY: 0.181,
    flatBottomY: 0.592,
    refillTopY: 0.185,
  },
  knob: {
    cx: 0.451,
    cy: 0.746,
    radius: 0.159,
  },
  chute: {
    cx: 0.758,
    cy: 0.785,
    width: 0.21,
    height: 0.175,
    cavityLeftX: 0.661,
    cavityRightX: 0.854,
    cavityTopY: 0.706,
    backFloorY: 0.806,
    trayY: 0.838,
    frontLipY: 0.849,
    outerLipBottomY: 0.866,
  },
  dropHole: {
    cx: 0.707,
    cy: 0.582,
    rx: 0.089,
    ry: 0.017,
  },
  paddle: {
    cx: 0.5,
    cy: 0.555,
    reachX: 0.36,
    activeBandHeight: 0.19,
  },
  marqueeLights: [
    { x: 0.105, y: 0.141 },
    { x: 0.155, y: 0.129 },
    { x: 0.244, y: 0.121 },
    { x: 0.357, y: 0.117 },
    { x: 0.484, y: 0.115 },
    { x: 0.616, y: 0.117 },
    { x: 0.731, y: 0.12 },
    { x: 0.834, y: 0.128 },
    { x: 0.895, y: 0.141 },
  ],
};

export interface CapsulePalette {
  readonly light: string;
  readonly mid: string;
  readonly deep: string;
  readonly bounce: string;
  readonly interior: string;
}

/**
 * Glossy ceramic pastel palettes aligned with assets/share.png
 * (index 0 matches the exact mint green shell of assets/share.png).
 */
export const CAPSULE_PALETTES: readonly CapsulePalette[] = [
  // Mint green (share.png hero capsule)
  { light: '#cbeed0', mid: '#8fca98', deep: '#589764', bounce: '#dff5e2', interior: '#e8d8b7' },
  // Soft coral pink
  { light: '#fdd2dc', mid: '#f3a1b7', deep: '#c56b86', bounce: '#ffeaf0', interior: '#f2dfd8' },
  // Pastel sky blue
  { light: '#cde9fb', mid: '#8cc5ea', deep: '#538db8', bounce: '#ebf7ff', interior: '#e6e8df' },
  // Butter cream yellow
  { light: '#fff2b8', mid: '#f5d46e', deep: '#c29934', bounce: '#fff9df', interior: '#f4e6c4' },
  // Soft peach apricot
  { light: '#ffe0cc', mid: '#f3b089', deep: '#c47950', bounce: '#fff1e8', interior: '#f2e1cf' },
];
