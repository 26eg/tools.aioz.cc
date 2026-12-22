// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Safe DOM element builder. Never interprets user data as HTML.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options?: {
    readonly className?: string;
    readonly text?: string;
    readonly attrs?: Record<string, string>;
    readonly children?: readonly (Node | string | null | undefined)[];
  },
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options?.className) {
    node.className = options.className;
  }
  if (options?.text !== undefined) {
    node.textContent = options.text;
  }
  if (options?.attrs) {
    for (const [k, v] of Object.entries(options.attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (options?.children) {
    for (const child of options.children) {
      if (child === null || child === undefined) continue;
      if (typeof child === 'string') {
        node.appendChild(document.createTextNode(child));
      } else {
        node.appendChild(child);
      }
    }
  }
  return node;
}

export function clearChildren(node: HTMLElement): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * Computes a responsive single-line scale factor for names of 1-4+ graphemes.
 */
export function getNameScaleClass(graphemeLen: number): string {
  if (graphemeLen <= 2) return 'name-len-short';
  if (graphemeLen <= 4) return 'name-len-normal';
  if (graphemeLen <= 6) return 'name-len-long';
  return 'name-len-xlong';
}

export function getGiftScaleClass(graphemeLen: number): string {
  if (graphemeLen <= 4) return 'gift-len-short';
  if (graphemeLen <= 6) return 'gift-len-medium';
  return 'gift-len-max';
}
