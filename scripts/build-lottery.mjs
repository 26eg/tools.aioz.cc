// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { build, transform } from 'esbuild';

await transform(await readFile('lottery-tool/styles.css', 'utf8'), { loader: 'css' });
await mkdir('lottery-tool/dist', { recursive: true });
await build({
  entryPoints: ['lottery-tool/src/main.ts'],
  outfile: 'lottery-tool/dist/app.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  legalComments: 'none',
  charset: 'utf8',
});
await copyFile('lottery-tool/src/vendor-compat.js', 'lottery-tool/dist/vendor-compat.js');
console.log('Lottery tool browser bundle built.');
