// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn } from 'node:child_process';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const unitSrcDir = path.join(rootDir, 'lottery-tool', 'tests', 'unit');
const tmpTestDir = path.join(rootDir, '.tmp-lottery-tests');

function runNodeTest(files) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', ...files], {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`node --test exited with code ${code}`));
    });
  });
}

const entries = await readdir(unitSrcDir, { withFileTypes: true });
const testFiles = entries
  .filter((e) => e.isFile() && e.name.endsWith('.test.ts'))
  .map((e) => path.join(unitSrcDir, e.name));

if (testFiles.length === 0) {
  throw new Error('No unit test files found in lottery-tool/tests/unit/');
}

await rm(tmpTestDir, { recursive: true, force: true });
await mkdir(tmpTestDir, { recursive: true });

try {
  await esbuild.build({
    entryPoints: testFiles,
    outdir: tmpTestDir,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node22'],
    outExtension: { '.js': '.mjs' },
  });

  const compiled = (await readdir(tmpTestDir))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(tmpTestDir, f));

  console.log(`Running ${compiled.length} lottery tool unit test suites...`);
  await runNodeTest(compiled);
} finally {
  await rm(tmpTestDir, { recursive: true, force: true });
}
