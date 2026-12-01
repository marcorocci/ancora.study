import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(__dirname, '../public');

const INDEXNOW_KEY = '8f3c2a91e4b7d605a2c8f19e3b74d5a0';
const HOST = 'ancora.study';
const KEY_LOCATION = `https://${HOST}/${INDEXNOW_KEY}.txt`;

const sitemapXml = readFileSync(resolve(publicDir, 'sitemap.xml'), 'utf8');
const urlList = Array.from(sitemapXml.matchAll(/<loc>(https:\/\/[^<]+)<\/loc>/g), (m) => m[1]);

if (urlList.length === 0) {
  console.error('[indexnow] Nessun URL trovato in public/sitemap.xml');
  process.exit(1);
}

const payload = {
  host: HOST,
  key: INDEXNOW_KEY,
  keyLocation: KEY_LOCATION,
  urlList,
};

const dryRun = process.argv.includes('--dry-run');
if (dryRun) {
  console.log('[indexnow] Dry run — payload pronto:', JSON.stringify(payload, null, 2));
  process.exit(0);
}

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(payload),
});

console.log(`[indexnow] HTTP ${res.status} (${urlList.length} URL inviati a Bing/DuckDuckGo/ChatGPT Search/Perplexity)`);
if (!res.ok) {
  const body = await res.text().catch(() => '');
  console.error('[indexnow] Dettaglio risposta:', body);
  process.exit(1);
}
