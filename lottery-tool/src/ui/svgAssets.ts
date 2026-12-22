// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgElement(
  tag: string,
  attrs: Record<string, string>,
  children?: readonly SVGElement[],
): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  if (children) {
    for (const c of children) node.appendChild(c);
  }
  return node;
}

/**
 * Coral-peach satin ribbon bow matching the top-left header of the visual design.
 */
export function createBowSvg(className = 'brand-bow-svg'): SVGElement {
  return createSvgElement(
    'svg',
    {
      viewBox: '0 0 88 64',
      class: className,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    [
      createSvgElement('defs', {}, [
        createSvgElement(
          'linearGradient',
          { id: 'bowCoral', x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
          [
            createSvgElement('stop', { offset: '0%', 'stop-color': '#ffa891' }),
            createSvgElement('stop', { offset: '55%', 'stop-color': '#f5765c' }),
            createSvgElement('stop', { offset: '100%', 'stop-color': '#df5942' }),
          ],
        ),
      ]),
      // Left tail
      createSvgElement('path', {
        d: 'M38 34 L18 58 L30 54 L36 60 L44 38 Z',
        fill: '#e3644c',
      }),
      // Right tail
      createSvgElement('path', {
        d: 'M50 34 L70 58 L58 54 L52 60 L44 38 Z',
        fill: '#d9573f',
      }),
      // Left loop
      createSvgElement('path', {
        d: 'M42 28 C26 10, 6 12, 8 28 C10 42, 28 42, 42 32 Z',
        fill: 'url(#bowCoral)',
        stroke: '#ffd0c2',
        'stroke-width': '1.6',
      }),
      // Right loop
      createSvgElement('path', {
        d: 'M46 28 C62 10, 82 12, 80 28 C78 42, 60 42, 46 32 Z',
        fill: 'url(#bowCoral)',
        stroke: '#ffd0c2',
        'stroke-width': '1.6',
      }),
      // Center knot
      createSvgElement('rect', {
        x: '37',
        y: '22',
        width: '14',
        height: '16',
        rx: '6',
        fill: '#f26d54',
        stroke: '#ffd0c2',
        'stroke-width': '1.5',
      }),
    ],
  );
}

/**
 * Three warm yellow accent rays used beside "轮到你了" and the open gift capsule.
 */
export function createBurstRaysSvg(className = 'burst-rays-svg'): SVGElement {
  return createSvgElement(
    'svg',
    {
      viewBox: '0 0 60 60',
      class: className,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    [
      createSvgElement('rect', {
        x: '10',
        y: '6',
        width: '9',
        height: '24',
        rx: '4.5',
        fill: '#f7c948',
        transform: 'rotate(-16 14 18)',
      }),
      createSvgElement('rect', {
        x: '28',
        y: '12',
        width: '9',
        height: '24',
        rx: '4.5',
        fill: '#f7c948',
        transform: 'rotate(24 32 24)',
      }),
      createSvgElement('rect', {
        x: '36',
        y: '34',
        width: '8.5',
        height: '20',
        rx: '4.25',
        fill: '#f7c948',
        transform: 'rotate(66 40 44)',
      }),
    ],
  );
}

/**
 * Four-point sparkle star accent.
 */
export function createSparkleSvg(className = 'sparkle-svg'): SVGElement {
  return createSvgElement(
    'svg',
    {
      viewBox: '0 0 40 40',
      class: className,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    [
      createSvgElement('path', {
        d: 'M20 2 Q22 18 38 20 Q22 22 20 38 Q18 22 2 20 Q18 18 20 2 Z',
        fill: '#f5c242',
      }),
    ],
  );
}

/**
 * Fallback open mint capsule + cream gift box with coral bow for the Sharing screen
 * when assets/share.png is not yet provided.
 */
export function createOpenCapsuleFallbackSvg(): SVGElement {
  return createSvgElement(
    'svg',
    {
      viewBox: '0 0 520 460',
      class: 'share-fallback-svg',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    [
      createSvgElement('defs', {}, [
        createSvgElement(
          'linearGradient',
          { id: 'capMintTop', x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
          [
            createSvgElement('stop', { offset: '0%', 'stop-color': '#c7efd1' }),
            createSvgElement('stop', { offset: '60%', 'stop-color': '#95d6a5' }),
            createSvgElement('stop', { offset: '100%', 'stop-color': '#6fb982' }),
          ],
        ),
        createSvgElement(
          'linearGradient',
          { id: 'capMintBot', x1: '0%', y1: '0%', x2: '0%', y2: '100%' },
          [
            createSvgElement('stop', { offset: '0%', 'stop-color': '#bceac7' }),
            createSvgElement('stop', { offset: '55%', 'stop-color': '#8ecf9e' }),
            createSvgElement('stop', { offset: '100%', 'stop-color': '#68b07b' }),
          ],
        ),
        createSvgElement(
          'linearGradient',
          { id: 'boxCream', x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
          [
            createSvgElement('stop', { offset: '0%', 'stop-color': '#fffdf7' }),
            createSvgElement('stop', { offset: '100%', 'stop-color': '#f3e5cc' }),
          ],
        ),
        createSvgElement(
          'linearGradient',
          { id: 'goldTrim', x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
          [
            createSvgElement('stop', { offset: '0%', 'stop-color': '#c89d4e' }),
            createSvgElement('stop', { offset: '50%', 'stop-color': '#f5df9c' }),
            createSvgElement('stop', { offset: '100%', 'stop-color': '#b6893c' }),
          ],
        ),
      ]),
      // Ground shadow
      createSvgElement('ellipse', {
        cx: '245',
        cy: '416',
        rx: '148',
        ry: '22',
        fill: 'rgba(21, 74, 52, 0.14)',
      }),
      // Flowing coral ribbon left & right
      createSvgElement('path', {
        d: 'M14 405 C62 340, 108 338, 152 385 C175 408, 210 410, 232 396',
        fill: 'none',
        stroke: '#f58873',
        'stroke-width': '16',
        'stroke-linecap': 'round',
        opacity: '0.88',
      }),
      createSvgElement('path', {
        d: 'M345 384 C395 368, 438 380, 488 424',
        fill: 'none',
        stroke: '#f58873',
        'stroke-width': '15',
        'stroke-linecap': 'round',
        opacity: '0.85',
      }),
      // Open upper capsule lid (tilted behind right)
      createSvgElement(
        'g',
        { transform: 'translate(312 162) rotate(38)' },
        [
          createSvgElement('path', {
            d: 'M-118 0 A118 118 0 0 1 118 0 Z',
            fill: 'url(#capMintTop)',
          }),
          createSvgElement('ellipse', {
            cx: '0',
            cy: '0',
            rx: '118',
            ry: '26',
            fill: '#e6f7ea',
            stroke: 'url(#goldTrim)',
            'stroke-width': '9',
          }),
        ],
      ),
      // Cream gift box sitting inside capsule
      createSvgElement('rect', {
        x: '150',
        y: '165',
        width: '180',
        height: '132',
        rx: '18',
        fill: 'url(#boxCream)',
        stroke: '#e3d0b0',
        'stroke-width': '3',
      }),
      // Gift box vertical ribbon
      createSvgElement('rect', {
        x: '224',
        y: '165',
        width: '32',
        height: '132',
        fill: '#f47b64',
      }),
      // Gift box horizontal lid line
      createSvgElement('rect', {
        x: '144',
        y: '162',
        width: '192',
        height: '32',
        rx: '10',
        fill: '#fffaf0',
        stroke: '#e3d0b0',
        'stroke-width': '2.5',
      }),
      createSvgElement('rect', {
        x: '224',
        y: '162',
        width: '32',
        height: '32',
        fill: '#f47b64',
      }),
      // Large coral satin bow on top of gift box
      createSvgElement(
        'g',
        { transform: 'translate(168 88) scale(1.65)' },
        [
          createSvgElement('path', {
            d: 'M42 28 C22 6, 4 12, 8 28 C12 42, 28 42, 42 32 Z',
            fill: '#f5765c',
            stroke: '#ffd2c5',
            'stroke-width': '1.4',
          }),
          createSvgElement('path', {
            d: 'M46 28 C66 6, 84 12, 80 28 C76 42, 60 42, 46 32 Z',
            fill: '#ef6a50',
            stroke: '#ffd2c5',
            'stroke-width': '1.4',
          }),
          createSvgElement('rect', {
            x: '37',
            y: '22',
            width: '14',
            height: '15',
            rx: '6',
            fill: '#e35c44',
          }),
        ],
      ),
      // Lower mint capsule bowl in foreground
      createSvgElement('path', {
        d: 'M108 262 A136 136 0 0 0 380 262 Z',
        fill: 'url(#capMintBot)',
      }),
      // Gold rim on lower bowl
      createSvgElement('path', {
        d: 'M108 262 Q244 304 380 262',
        fill: 'none',
        stroke: 'url(#goldTrim)',
        'stroke-width': '11',
        'stroke-linecap': 'round',
      }),
      // Glossy highlight on lower bowl
      createSvgElement('ellipse', {
        cx: '170',
        cy: '332',
        rx: '24',
        ry: '14',
        fill: 'rgba(255, 255, 255, 0.45)',
        transform: 'rotate(-24 170 332)',
      }),
    ],
  );
}
