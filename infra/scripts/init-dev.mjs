#!/usr/bin/env node
/**
 * init-dev.mjs — Avvia i container di supporto locali (docker-compose.dev.yml)
 * e configura in modo idempotente Garage S3 (layout, bucket ancora-files,
 * credenziali fisse di sviluppo allineate con application-dev.yml e regole CORS
 * per caricamento multipart + Range request PDF.js/foliate-js su 127.0.0.1:5173).
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const infraDir = path.resolve(scriptDir, '..');
const composeFile = path.join(infraDir, 'docker-compose.dev.yml');

const BUCKET = process.env.S3_BUCKET || 'ancora-files';
const REGION = process.env.S3_REGION || 'garage';
const KEY_NAME = 'ancora-dev-key';
const DEV_ACCESS_KEY =
  process.env.S3_ACCESS_KEY || 'GK000000000000000000000001';
const DEV_SECRET_KEY =
  process.env.S3_SECRET_KEY ||
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const S3_HOST = '127.0.0.1:3900';

function runCompose(args, inheritStdio = false) {
  return execFileSync('docker', ['compose', '-f', composeFile, ...args], {
    encoding: 'utf8',
    stdio: inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
}

function garage(...args) {
  return runCompose(['exec', '-T', 'garage', '/garage', ...args]);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

console.log('[1/3] Avvio servizi Docker locali (PostgreSQL 17, Garage S3, Mailpit, WireMock)...');
runCompose(['up', '-d', '--wait', 'postgres'], true);
runCompose(['up', '-d', 'garage', 'mailpit', 'wiremock'], true);

console.log('[2/3] Verifica e inizializzazione di Garage S3...');
let nodeId = null;
for (let attempt = 1; attempt <= 15; attempt++) {
  try {
    const statusOut = garage('status');
    const match = statusOut.match(/^([0-9a-f]{16})\s+/m);
    if (match) {
      nodeId = match[1];
      break;
    }
  } catch {
    // Garage sta ancora aprendo il socket RPC
  }
  await sleep(1000);
}

if (!nodeId) {
  throw new Error('Impossibile contattare Garage S3 dopo 15 secondi.');
}

const layoutOut = garage('layout', 'show');
if (layoutOut.includes('No nodes currently have a role')) {
  garage('layout', 'assign', '-z', 'dev1', '-c', '5G', nodeId);
  garage('layout', 'apply', '--version', '1');
  console.log(`  - Layout Garage assegnato al nodo ${nodeId} (5G).`);
} else {
  console.log(`  - Layout Garage già attivo sul nodo ${nodeId}.`);
}

const bucketsOut = garage('bucket', 'list');
if (!bucketsOut.includes(BUCKET)) {
  garage('bucket', 'create', BUCKET);
  console.log(`  - Creato bucket S3 "${BUCKET}".`);
} else {
  console.log(`  - Bucket S3 "${BUCKET}" già presente.`);
}

const keysOut = garage('key', 'list');
if (!keysOut.includes(DEV_ACCESS_KEY)) {
  garage('key', 'import', '--yes', '-n', KEY_NAME, DEV_ACCESS_KEY, DEV_SECRET_KEY);
  console.log(`  - Importata chiave S3 di sviluppo (${DEV_ACCESS_KEY}).`);
} else {
  console.log(`  - Chiave S3 di sviluppo (${DEV_ACCESS_KEY}) già presente.`);
}

garage('bucket', 'allow', '--read', '--write', '--owner', BUCKET, '--key', DEV_ACCESS_KEY);

console.log('[3/3] Configurazione regole CORS S3 per http://127.0.0.1:5173 e http://localhost:5173...');
const corsXml = `<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <CORSRule>
    <AllowedOrigin>http://127.0.0.1:5173</AllowedOrigin>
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
  </CORSRule>
  <CORSRule>
    <AllowedOrigin>http://localhost:5173</AllowedOrigin>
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
  </CORSRule>
</CORSConfiguration>`;

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
const dateStamp = amzDate.slice(0, 8);
const payloadHash = sha256Hex(corsXml);
const contentMd5 = crypto.createHash('md5').update(corsXml, 'utf8').digest('base64');

const canonicalHeaders =
  `content-md5:${contentMd5}\n` +
  `content-type:application/xml\n` +
  `host:${S3_HOST}\n` +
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

const kDate = hmac(`AWS4${DEV_SECRET_KEY}`, dateStamp);
const kRegion = hmac(kDate, REGION);
const kService = hmac(kRegion, 's3');
const kSigning = hmac(kService, 'aws4_request');
const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

const response = await fetch(`http://${S3_HOST}/${BUCKET}?cors`, {
  method: 'PUT',
  headers: {
    'Content-MD5': contentMd5,
    'Content-Type': 'application/xml',
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${DEV_ACCESS_KEY}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  },
  body: corsXml,
});

if (!response.ok) {
  const errText = await response.text();
  throw new Error(`Configurazione CORS Garage fallita (${response.status}): ${errText}`);
}

console.log('[OK] Infrastruttura locale pronta (PostgreSQL :5432, Garage S3 :3900, Mailpit :8025, WireMock :8089).');
