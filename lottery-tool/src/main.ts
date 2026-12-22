// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { ensureGiftBoxImage } from './scene/capsulePainter';
import { preloadMachineImage } from './scene/gachaponScene';
import { giftBoxSprite, machineSprite } from './scene/spriteImage';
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
    if (!link.getAttribute('href') && link.dataset.href) {
      link.href = link.dataset.href;
    }
    link.rel = 'stylesheet';
  });
}

function waitForSprites(timeoutMs = 12000): Promise<void> {
  const sprites = [machineSprite, giftBoxSprite];
  const isSettled = () =>
    sprites.every((sprite) => sprite.status === 'ready' || sprite.status === 'unavailable');

  if (isSettled()) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let settled = false;
    let timer = 0;
    const unsubs: Array<() => void> = [];
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      for (const unsub of unsubs) unsub();
      resolve();
    };
    for (const sprite of sprites) {
      unsubs.push(
        sprite.subscribe(() => {
          if (isSettled()) done();
        }),
      );
    }
    timer = window.setTimeout(done, timeoutMs);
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

  // Load small gachapon sprites first so larger web fonts never starve artwork on slow links.
  const app = new LotteryApp(root);
  await app.init();
  preloadMachineImage();
  ensureGiftBoxImage();
  await waitForSprites();
  void activateStyle('lottery-font-style');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void bootstrap(), { once: true });
} else {
  void bootstrap();
}
