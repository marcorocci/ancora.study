import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const assetsDir = resolve(process.cwd(), 'dist/assets');
const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));

let totalRaw = 0;
let totalGzip = 0;

for (const file of jsFiles) {
  const buf = readFileSync(resolve(assetsDir, file));
  const gz = gzipSync(buf);
  totalRaw += buf.byteLength;
  totalGzip += gz.byteLength;
  console.log(
    `  assets/${file}: ${(buf.byteLength / 1024).toFixed(1)} KB raw / ${(gz.byteLength / 1024).toFixed(1)} KB gzip`
  );
}

const limitKb = 20.0;
const totalGzipKb = totalGzip / 1024;
console.log(
  `Landing JS (${jsFiles.length} chunks): ${(totalRaw / 1024).toFixed(1)} KB raw, ${totalGzipKb.toFixed(1)} KB gzip (limit: ${limitKb.toFixed(1)} KB)`
);

if (totalGzipKb > limitKb) {
  console.error(`ERRORE: bundle JS landing (${totalGzipKb.toFixed(1)} KB gzip) supera ${limitKb} KB!`);
  process.exit(1);
}
