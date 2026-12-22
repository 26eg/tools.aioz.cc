import { createServer } from 'node:http';
import { readFile, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await realpath(path.resolve(repo, process.argv[2] ?? '.'));
const port = Number(process.env.AIOZ_PORT ?? 4175);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('AIOZ_PORT must be a valid port.');
const headerFile = await readFile(path.join(root, '_headers'), 'utf8');
const desensitizerCsp = headerFile.match(/\/xlsx-desensitizer\/\*\s+Content-Security-Policy:\s*(.*)/)?.[1];
const lotteryCsp = headerFile.match(/\/lottery-tool\/\*\s+Content-Security-Policy:\s*(.*)/)?.[1];
const types = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.json': 'application/json', '.txt': 'text/plain;charset=utf-8', '.md': 'text/markdown;charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.otf': 'font/otf', '.woff2': 'font/woff2' };
const server = createServer(async (request, response) => {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/xlsx-image-link-to-image-tool.html') {
      response.writeHead(301, { Location: '/xlsx-image-link-to-image-tool/' }).end();
      return;
    }
    if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    if (!/^\/(?:index\.html|licenses\.html|LICENSE|BRAND\.md|THIRD-PARTY-NOTICES\.md|site\.css)?$/.test(pathname) && !/^\/(?:xlsx-desensitizer|xlsx-workbook-merger|xlsx-image-link-to-image-tool|qr-code-tool|tampermonkey-scripts|lottery-tool)\//.test(pathname)) { response.writeHead(404).end(); return; }
    if (pathname.split('/').some((part) => part.startsWith('.')) || pathname.includes('/src/')) { response.writeHead(404).end(); return; }
    let file = path.resolve(root, `.${pathname}`);
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    file = await realpath(file);
    if (!file.startsWith(`${root}${path.sep}`)) { response.writeHead(403).end(); return; }
    const headers = { 'Content-Type': pathname === '/LICENSE' ? 'text/plain;charset=utf-8' : (types[path.extname(file)] ?? 'application/octet-stream'), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    if (pathname.startsWith('/xlsx-desensitizer/') && desensitizerCsp) headers['Content-Security-Policy'] = desensitizerCsp;
    if (pathname.startsWith('/lottery-tool/') && lotteryCsp) headers['Content-Security-Policy'] = lotteryCsp;
    response.writeHead(200, headers);
    response.end(request.method === 'HEAD' ? undefined : await readFile(file));
  } catch { response.writeHead(404).end(); }
});
server.listen(port, '127.0.0.1', () => console.log(`Local preview: http://127.0.0.1:${port}/xlsx-desensitizer/`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
