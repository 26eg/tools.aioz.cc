// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

type GraphemeSegmenter = {
  segment(input: string): Iterable<{ segment: string }>;
};

let cachedSegmenter: GraphemeSegmenter | null | undefined;

function getSegmenter(): GraphemeSegmenter | null {
  if (cachedSegmenter !== undefined) {
    return cachedSegmenter;
  }
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const SegmenterCtor = (
      Intl as unknown as {
        Segmenter: new (
          locale: string,
          options: { granularity: 'grapheme' },
        ) => GraphemeSegmenter;
      }
    ).Segmenter;
    cachedSegmenter = new SegmenterCtor('zh-CN', { granularity: 'grapheme' });
  } else {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

/**
 * Count user-perceived characters (extended grapheme clusters).
 * Compound emojis (e.g. family emoji with ZWJ) count as 1 visible character.
 */
export function countGraphemes(text: string): number {
  if (!text) return 0;
  const segmenter = getSegmenter();
  if (segmenter) {
    let count = 0;
    for (const _seg of segmenter.segment(text)) {
      count += 1;
    }
    return count;
  }
  return Array.from(text).length;
}
