import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, '.pages-dist');
const lotteryFontDir = 'lottery-tool/assets/fonts/web';
const lotteryFontCss = `${lotteryFontDir}/fonts.css`;
const fontCss = await readFile(join(root, lotteryFontCss), 'utf8');
// Keep the published font inventory tied to the generated CSS.
const fontNames = Array.from(fontCss.matchAll(/src:url\("\.\/files\/(gift-round-(?:regular|bold)-(?:core|ext-\d{2})\.[a-f0-9]{16}\.woff2)"\)/g), (match) => match[1]);
const referencedUrls = Array.from(fontCss.matchAll(/url\(/g)).length;
const fontCores = ['regular', 'bold'].every((style) =>
  fontNames.filter((name) => name.startsWith(`gift-round-${style}-core.`)).length === 1);
if (!fontCores || fontNames.length !== referencedUrls || new Set(fontNames).size !== fontNames.length) {
  throw new Error('Lottery font CSS has an invalid file inventory.');
}
const assets = [
  'index.html', '404.html', 'licenses.html', 'LICENSE', 'BRAND.md', 'THIRD-PARTY-NOTICES.md',
  'site.css', '_headers', '_redirects',
  'qr-code-tool/index.html',
  'qr-code-tool/vendor/jsQR.js', 'qr-code-tool/vendor/qrcode-generator.js',
  'qr-code-tool/vendor/LICENSE-jsQR.txt', 'qr-code-tool/vendor/LICENSE-qrcode-generator.txt',
  'tampermonkey-scripts/index.html',
  'tampermonkey-scripts/amazon-category-insights-json-capture/amazon-category-insights-json-capture.user.js',
  'tampermonkey-scripts/amazon-category-insights-json-capture/LICENSE-fflate.txt',
  'tampermonkey-scripts/amazon-category-node-mapper/amazon-category-node-mapper.user.js',
  'tampermonkey-scripts/amazon-category-node-mapper/LICENSE-SheetJS.txt',
  'tampermonkey-scripts/amazon-signin-blocker/amazon-signin-blocker.user.js',
  'tampermonkey-scripts/gas-spring-scraper/gas-spring-scraper.user.js',
  'tampermonkey-scripts/sellersprite-competitor-lookup-analyzer/sellersprite-competitor-lookup-analyzer.user.js',
  'xlsx-desensitizer/index.html', 'xlsx-desensitizer/style.css',
  'xlsx-desensitizer/dist/app.js', 'xlsx-desensitizer/dist/worker.js',
  'xlsx-desensitizer/dist/THIRD-PARTY-LICENSES.txt',
  'xlsx-image-link-to-image-tool/index.html',
  'xlsx-workbook-merger/index.html', 'xlsx-workbook-merger/app.js', 'xlsx-workbook-merger/core.js',
  'xlsx-workbook-merger/vendor/exceljs.min.js', 'xlsx-workbook-merger/vendor/LICENSE.exceljs.txt',
  'xlsx-workbook-merger/vendor/THIRD-PARTY-EXCELJS.txt',
  'lottery-tool/index.html', 'lottery-tool/styles.css',
  'lottery-tool/dist/app.js',
  'lottery-tool/assets/machine.webp', 'lottery-tool/assets/gift-box.webp',
  lotteryFontCss, ...fontNames.map((name) => `${lotteryFontDir}/files/${name}`),
  'lottery-tool/vendor/LICENSE.qrcode-generator.txt', 'lottery-tool/vendor/LICENSE.font-ofl.txt',
];
const manifest = 'tampermonkey-scripts/manifest.json';
const allowed = [...assets, manifest];

async function checkOutput(relative = '') {
  for (const entry of await readdir(join(output, relative), { withFileTypes: true })) {
    const name = relative + entry.name;
    if (entry.isDirectory() && allowed.some((file) => file.startsWith(name + '/'))) {
      await checkOutput(name + '/');
    } else if (!entry.isFile() || !allowed.includes(name)) {
      throw new Error(`Unexpected Pages output: ${name}. Move the output directory aside and rebuild.`);
    }
  }
}

await mkdir(output, { recursive: true });
const outputEntry = (await readdir(root, { withFileTypes: true })).find((entry) => entry.name === '.pages-dist');
if (!outputEntry?.isDirectory()) throw new Error('Pages output must be a real directory.');
await checkOutput();
for (const asset of assets) {
  const target = join(output, asset);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, asset), target);
}
execFileSync(process.execPath, [join(root, 'scripts/build-manifest.mjs'), join(output, manifest), output], { stdio: 'inherit' });
console.log(`Pages preview built in ${output}`);
