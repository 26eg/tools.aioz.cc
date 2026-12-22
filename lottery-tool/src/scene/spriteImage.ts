// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

type SpriteState = 'idle' | 'loading' | 'ready' | 'unavailable';

const RETRY_DELAYS = [1200, 2400, 3600];

export class SpriteImage {
  private image: HTMLImageElement | null = null;
  private state: SpriteState = 'idle';
  private readonly readyListeners = new Set<(image: HTMLImageElement) => void>();
  private readonly stateListeners = new Set<() => void>();

  constructor(private readonly url: string) {}

  get status(): SpriteState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  load(onReady?: (image: HTMLImageElement) => void): HTMLImageElement | null {
    if (this.image) return this.image;
    if (this.state === 'unavailable' || typeof Image === 'undefined') return null;
    if (onReady) this.readyListeners.add(onReady);
    if (this.state === 'idle') {
      this.setState('loading');
      this.request(0);
    }
    return null;
  }

  private setState(state: SpriteState): void {
    this.state = state;
    this.stateListeners.forEach((listener) => listener());
  }

  private request(attempt: number): void {
    const image = new Image();
    const retry = () => {
      const delay = RETRY_DELAYS[attempt];
      if (delay !== undefined) {
        window.setTimeout(() => this.request(attempt + 1), delay);
        return;
      }
      this.readyListeners.clear();
      this.setState('unavailable');
    };
    image.onerror = retry;
    image.onload = () => {
      const ready = () => {
        this.image = image;
        this.setState('ready');
        this.readyListeners.forEach((listener) => listener(image));
        this.readyListeners.clear();
      };
      if (typeof image.decode === 'function') {
        void image.decode().then(ready, retry);
      } else {
        ready();
      }
    };
    image.crossOrigin = 'anonymous';
    image.src = this.url;
  }
}

export const machineSprite = new SpriteImage('./assets/machine.webp');
export const giftBoxSprite = new SpriteImage('./assets/gift-box.webp');
