// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { ensureGiftBoxImage } from './scene/capsulePainter';
import { preloadMachineImage } from './scene/gachaponScene';
import { LotteryApp } from './ui/app';

function scheduleAssetPreload(): void {
  const run = () => {
    window.setTimeout(() => {
      preloadMachineImage();
      ensureGiftBoxImage();
    }, 400);
  };
  if (document.readyState === 'complete') {
    run();
  } else {
    window.addEventListener('load', run, { once: true });
  }
}

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Missing #app mount element.');
  }
  const app = new LotteryApp(root);
  void app.init();
  scheduleAssetPreload();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
