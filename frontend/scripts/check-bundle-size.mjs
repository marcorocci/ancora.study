import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(__dirname, '../dist');
const indexHtmlPath = join(distDir, 'index.html');
const MAX_INITIAL_JS_BYTES = 200 * 1024; // NF-20: <= 200 KB compressi

const html = readFileSync(indexHtmlPath, 'utf8');
const initialScripts = new Set();

for (const match of html.matchAll(/<(?:script|link)\b[^>]+(?:src|href)="\/?([^"]+\.js)"/g)) {
  initialScripts.add(match[1]);
}

if (initialScripts.size === 0) {
  console.error('NF-20 FAIL: nessun file JS iniziale trovato in dist/index.html');
  process.exit(1);
}

let totalRaw = 0;
let totalGzip = 0;

for (const relPath of initialScripts) {
  const fullPath = join(distDir, relPath);
  const content = readFileSync(fullPath);
  const gzipped = gzipSync(content, { level: 9 });
  totalRaw += content.byteLength;
  totalGzip += gzipped.byteLength;
  console.log(
    `  ${relPath}: ${(content.byteLength / 1024).toFixed(1)} KB raw / ${(gzipped.byteLength / 1024).toFixed(1)} KB gzip`
  );
}

const assetsDir = join(distDir, 'assets');
const allJsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
console.log(
  `NF-20 Initial JS (${initialScripts.size}/${allJsFiles.length} chunks): ${(totalRaw / 1024).toFixed(1)} KB raw, ${(totalGzip / 1024).toFixed(1)} KB gzip (limit: 200.0 KB)`
);

if (totalGzip > MAX_INITIAL_JS_BYTES) {
  console.error(
    `NF-20 FAIL: il bundle JS iniziale compresso (${(totalGzip / 1024).toFixed(1)} KB) supera il limite di 200 KB!`
  );
  process.exit(1);
}
