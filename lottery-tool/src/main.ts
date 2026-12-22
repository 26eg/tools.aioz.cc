// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { ensureGiftBoxImage } from './scene/capsulePainter';
import { preloadMachineImage } from './scene/gachaponScene';
import { LotteryApp } from './ui/app';

function activateStyle(id: string): Promise<boolean> {
  const link = document.getElementById(id);
  if (!(link instanceof HTMLLinkElement)) return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    const events = new AbortController();
    const finish = (loaded: boolean) => {
      link.dataset.loadState = loaded ? 'ready' : 'unavailable';
      events.abort();
      resolve(loaded);
    };
    link.addEventListener('load', () => {
      if (link.sheet) finish(true);
    }, { signal: events.signal });
    link.addEventListener('error', () => finish(false), { signal: events.signal });
    link.rel = 'stylesheet';
  });
}

async function bootstrap(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Missing #app mount element.');
  }

  // Let the inline startup panel paint while these resources are in flight.
  const styles = await Promise.all([
    activateStyle('lottery-site-style'),
    activateStyle('lottery-app-style'),
  ]);
  if (!styles[1]) {
    const status = document.getElementById('lottery-startup-message');
    if (status) status.textContent = '界面样式加载失败，请检查网络后重新加载。';
    root.querySelector('progress')?.remove();
    return;
  }

  // Typography and artwork are optional for starting or using the tool.
  void activateStyle('lottery-font-style');
  const app = new LotteryApp(root);
  await app.init();
  window.setTimeout(() => {
    preloadMachineImage();
    ensureGiftBoxImage();
  }, 400);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void bootstrap(), { once: true });
} else {
  void bootstrap();
}
