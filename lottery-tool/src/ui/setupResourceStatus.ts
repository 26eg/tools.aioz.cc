// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { giftBoxSprite, machineSprite } from '../scene/spriteImage';
import { el } from './dom';

const WEB_FONT_FAMILY = 'AIOZ Gift Round';

function normalizeFamily(family: string): string {
  return family.replace(/^["']|["']$/g, '');
}

function dedupeNonWhitespace(text: string): string {
  const seen = new Set<string>();
  for (const ch of text) {
    if (!/\s/.test(ch)) {
      seen.add(ch);
    }
  }
  return Array.from(seen).join('');
}

export function createSetupResourceStatus(): {
  readonly element: HTMLElement;
  readonly warmFontsForText: (text: string) => void;
  readonly destroy: () => void;
} {
  const element = el('p', {
    className: 'setup-resource-status',
    attrs: { role: 'status', 'aria-atomic': 'true' },
  });
  const sprites = [machineSprite, giftBoxSprite];
  const fonts = document.fonts;
  const fontStyles = document.getElementById('lottery-font-style');

  let destroyed = false;
  let warmToken = 0;
  let extraShardState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  let pendingWarmText: string | null = null;

  const refresh = () => {
    if (destroyed) return;
    const ready = sprites.filter((sprite) => sprite.status === 'ready').length;
    const imageFailed = sprites.some((sprite) => sprite.status === 'unavailable');
    const fontFailed = fontStyles?.dataset.loadState === 'unavailable'
      || (!!fonts && Array.from(fonts).some((face) => face.status === 'error'
        && normalizeFamily(face.family) === WEB_FONT_FAMILY));
    const fontPending = fontStyles?.dataset.loadState === 'loading' || fonts?.status === 'loading';
    let state: 'loading' | 'ready' | 'fallback';
    let message: string;

    if (extraShardState === 'failed' && !imageFailed && fontStyles?.dataset.loadState !== 'unavailable') {
      state = 'fallback';
      message = '部分名单扩展字体分片加载失败，相关字符将自动回退系统字体，不影响抽奖。';
    } else if (imageFailed || fontFailed) {
      state = 'fallback';
      message = '部分显示资源加载失败，可继续使用抽奖工具。';
    } else if (extraShardState === 'loading') {
      state = 'loading';
      message = ready < sprites.length
        ? `名单包含扩展字符，正在补充加载圆体分片（常规与粗体），扭蛋素材（${ready}/${sprites.length}）同步加载中…`
        : '名单包含扩展字符，正在补充加载圆体分片（常规与粗体），可继续核对名单…';
    } else if (ready === sprites.length && !fontPending) {
      state = 'ready';
      message = extraShardState === 'ready'
        ? '显示资源已就绪（已补充加载名单扩展字体分片）'
        : '显示资源已就绪';
    } else {
      state = 'loading';
      const pending = [
        fontPending ? '圆体' : '',
        ready < sprites.length ? `扭蛋素材（${ready}/${sprites.length}）` : '',
      ].filter(Boolean).join('和');
      message = `正在准备${pending}，可继续配置和导入名单。`;
    }
    element.dataset.loadState = state;
    if (element.textContent !== message) element.textContent = message;
  };

  const runWarmFonts = (rawText: string) => {
    if (destroyed) return;
    const uniqueChars = dedupeNonWhitespace(rawText);
    if (!uniqueChars) {
      warmToken += 1;
      pendingWarmText = null;
      extraShardState = 'idle';
      refresh();
      return;
    }

    if (fontStyles?.dataset.loadState === 'loading') {
      pendingWarmText = uniqueChars;
      return;
    }

    if (!fonts || fontStyles?.dataset.loadState === 'unavailable') {
      return;
    }

    pendingWarmText = null;
    const token = ++warmToken;

    void (async () => {
      // Wait for any in-flight core/earlier font downloads before starting CSV extra shards
      // so weak links are not flooded with concurrent WOFF2 streams.
      const inFlight = Array.from(fonts).filter(
        (face) => normalizeFamily(face.family) === WEB_FONT_FAMILY && face.status === 'loading',
      );
      if (inFlight.length > 0) {
        await Promise.allSettled(inFlight.map((face) => face.loaded));
        if (destroyed || token !== warmToken) return;
      }

      const candidateFaces = Array.from(fonts).filter(
        (face) => normalizeFamily(face.family) === WEB_FONT_FAMILY && face.status === 'unloaded',
      );

      let startedExtraLoad = false;
      let anyRejected = false;

      // Load Regular (400) and Bold (800) sequentially to halve peak concurrency.
      for (const weight of ['400', '800'] as const) {
        const promise = fonts.load(`${weight} 18px "${WEB_FONT_FAMILY}"`, uniqueChars);
        if (
          !startedExtraLoad &&
          (candidateFaces.some((face) => face.status === 'loading') || fonts.status === 'loading')
        ) {
          startedExtraLoad = true;
          extraShardState = 'loading';
          refresh();
        }
        try {
          await promise;
        } catch {
          anyRejected = true;
        }
        if (destroyed || token !== warmToken) return;
      }

      const errorCount = candidateFaces.filter((face) => face.status === 'error').length;
      const loadedCount = candidateFaces.filter((face) => face.status === 'loaded').length;

      if (anyRejected || errorCount > 0) {
        extraShardState = 'failed';
      } else if (loadedCount > 0 || startedExtraLoad) {
        extraShardState = 'ready';
      } else if (extraShardState === 'loading') {
        extraShardState = 'idle';
      }
      refresh();
    })();
  };

  const handleFontStyleEvent = () => {
    if (fontStyles?.dataset.loadState === 'ready' && pendingWarmText !== null) {
      const queued = pendingWarmText;
      pendingWarmText = null;
      runWarmFonts(queued);
      return;
    }
    refresh();
  };

  const unsubscribe = sprites.map((sprite) => sprite.subscribe(refresh));
  const fontEvents = new AbortController();
  for (const name of ['load', 'error']) {
    fontStyles?.addEventListener(name, handleFontStyleEvent, { signal: fontEvents.signal });
  }
  for (const name of ['loading', 'loadingdone', 'loadingerror']) {
    fonts?.addEventListener(name, refresh, { signal: fontEvents.signal });
  }
  refresh();

  return {
    element,
    warmFontsForText: runWarmFonts,
    destroy: () => {
      destroyed = true;
      warmToken += 1;
      unsubscribe.forEach((stop) => stop());
      fontEvents.abort();
    },
  };
}
