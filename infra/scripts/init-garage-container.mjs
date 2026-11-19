#!/usr/bin/env node
/**
 * init-garage-container.mjs — Inizializza in modo completamente autonomo e idempotente
 * Garage S3 dall'interno della rete Docker Compose (senza dipendere dall'host):
 * 1. Attende l'API Admin HTTP v1 di Garage (porta 3903)
 * 2. Assegna e applica il layout del nodo se vuoto
 * 3. Crea il bucket `ancora-files` e importa la chiave S3 locale
 * 4. Configura le regole CORS per upload multipart + HTTP Range 206 dal browser
 */
import crypto from 'node:crypto';

const ADMIN_BASE = process.env.GARAGE_ADMIN_URL || 'http://garage:3903';
const ADMIN_TOKEN = process.env.GARAGE_ADMIN_TOKEN || 'dev-garage-admin-token';
const S3_INTERNAL_HOST = process.env.GARAGE_S3_INTERNAL_HOST || 'garage:3900';
const BUCKET = process.env.S3_BUCKET || 'ancora-files';
const REGION = process.env.S3_REGION || 'garage';
const ACCESS_KEY = process.env.S3_ACCESS_KEY || 'GK000000000000000000000002';
const SECRET_KEY =
  process.env.S3_SECRET_KEY ||
  'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const APP_PORT = process.env.LOCAL_APP_PORT || '3000';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function adminReq(method, path, body) {
  const res = await fetch(`${ADMIN_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${ADMIN_TOKEN}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, ok: res.ok, data: json };
}

console.log('[garage-init] Attesa avvio Garage Admin API...');
let nodeId = null;
for (let i = 1; i <= 25; i++) {
  try {
    const st = await adminReq('GET', '/v1/status');
    if (st.ok && st.data?.node) {
      nodeId = st.data.node;
      break;
    }
  } catch {
    // in avvio
  }
  await sleep(1000);
}

if (!nodeId) {
  console.error('[garage-init] Impossibile raggiungere Garage dopo 25s.');
  process.exit(1);
}

const layoutRes = await adminReq('GET', '/v1/layout');
if (!layoutRes.ok) {
  console.error('[garage-init] Errore lettura layout:', layoutRes.data);
  process.exit(1);
}

if (!Array.isArray(layoutRes.data.roles) || layoutRes.data.roles.length === 0) {
  const assignRes = await adminReq('POST', '/v1/layout', [
    {
      id: nodeId,
      zone: 'local1',
      capacity: 10 * 1024 * 1024 * 1024,
      tags: ['local-docker'],
    },
  ]);
  if (!assignRes.ok) {
    console.error('[garage-init] Errore assegnazione layout:', assignRes.data);
    process.exit(1);
  }
  const applyRes = await adminReq('POST', '/v1/layout/apply', {
    version: (layoutRes.data.version || 0) + 1,
  });
  if (!applyRes.ok) {
    console.error('[garage-init] Errore apply layout:', applyRes.data);
    process.exit(1);
  }
  console.log(`[garage-init] Layout assegnato al nodo ${nodeId.slice(0, 16)} (10 GB).`);
} else {
  console.log('[garage-init] Layout già configurato.');
}

let bucketRes = await adminReq('GET', `/v1/bucket?globalAlias=${encodeURIComponent(BUCKET)}`);
if (bucketRes.status === 404) {
  bucketRes = await adminReq('POST', '/v1/bucket', { globalAlias: BUCKET });
  if (!bucketRes.ok) {
    console.error('[garage-init] Errore creazione bucket:', bucketRes.data);
    process.exit(1);
  }
  console.log(`[garage-init] Bucket "${BUCKET}" creato.`);
} else if (!bucketRes.ok) {
  console.error('[garage-init] Errore verifica bucket:', bucketRes.data);
  process.exit(1);
}
const bucketId = bucketRes.data.id;

const keyCheck = await adminReq('GET', `/v1/key?id=${encodeURIComponent(ACCESS_KEY)}`);
if (!keyCheck.ok) {
  const imp = await adminReq('POST', '/v1/key/import', {
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET_KEY,
    name: 'ancora-local-docker-key',
  });
  if (!imp.ok) {
    console.error('[garage-init] Errore importazione chiave S3:', imp.data);
    process.exit(1);
  }
  console.log(`[garage-init] Chiave S3 "${ACCESS_KEY}" importata.`);
}

const allowRes = await adminReq('POST', '/v1/bucket/allow', {
  bucketId,
  accessKeyId: ACCESS_KEY,
  permissions: { read: true, write: true, owner: true },
});
if (!allowRes.ok) {
  console.error('[garage-init] Errore permessi bucket:', allowRes.data);
  process.exit(1);
}

const allowedOrigins = Array.from(
  new Set([
    `http://127.0.0.1:${APP_PORT}`,
    `http://localhost:${APP_PORT}`,
    'http://127.0.0.1:3000',
    'http://localhost:3000',
  ])
);

const corsXml = `<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
${allowedOrigins
  .map(
    (origin) => `  <CORSRule>
    <AllowedOrigin>${origin}</AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>POST</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>Accept-Ranges</ExposeHeader>
    <ExposeHeader>Content-Length</ExposeHeader>
    <ExposeHeader>Content-Range</ExposeHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>`
  )
  .join('\n')}
</CORSConfiguration>`;

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();
const sha256Hex = (data) => crypto.createHash('sha256').update(data, 'utf8').digest('hex');

const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
const dateStamp = amzDate.slice(0, 8);
const payloadHash = sha256Hex(corsXml);
const contentMd5 = crypto.createHash('md5').update(corsXml, 'utf8').digest('base64');

const canonicalHeaders =
  `content-md5:${contentMd5}\n` +
  `content-type:application/xml\n` +
  `host:${S3_INTERNAL_HOST}\n` +
  `x-amz-content-sha256:${payloadHash}\n` +
  `x-amz-date:${amzDate}\n`;
const signedHeaders = 'content-md5;content-type;host;x-amz-content-sha256;x-amz-date';
const canonicalRequest = [
  'PUT',
  `/${BUCKET}`,
  'cors=',
  canonicalHeaders,
  signedHeaders,
  payloadHash,
].join('\n');

const credentialScope = `${dateStamp}/${REGION}/s3/aws4_request`;
const stringToSign = [
  'AWS4-HMAC-SHA256',
  amzDate,
  credentialScope,
  sha256Hex(canonicalRequest),
].join('\n');

const kSigning = hmac(
  hmac(hmac(hmac(`AWS4${SECRET_KEY}`, dateStamp), REGION), 's3'),
  'aws4_request'
);
const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

const corsRes = await fetch(`http://${S3_INTERNAL_HOST}/${BUCKET}?cors`, {
  method: 'PUT',
  headers: {
    'Content-MD5': contentMd5,
    'Content-Type': 'application/xml',
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  },
  body: corsXml,
});

if (!corsRes.ok) {
  console.error('[garage-init] Errore configurazione CORS:', corsRes.status, await corsRes.text());
  process.exit(1);
}

console.log(`[garage-init] Garage S3 pronto con CORS per ${allowedOrigins.join(', ')}.`);
