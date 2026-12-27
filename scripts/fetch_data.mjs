#!/usr/bin/env node
// Pulls the brand dashboards from Metabase and writes docs/data/dashboard.json
// (or docs/data/dashboard.enc.json when DASHBOARD_PASSWORD is set).
//
//   node scripts/fetch_data.mjs                 # leads for the last 3 days, everything else refreshed
//   node scripts/fetch_data.mjs --backfill      # leads for every day of the current month
//   node scripts/fetch_data.mjs --from 2026-12-01 --to 2026-12-26
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { webcrypto as crypto } from 'node:crypto';
import { collect, todayIn, daysBetween } from './lib.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT_DIR = ROOT + 'docs/data/';
const PLAIN = OUT_DIR + 'dashboard.json';
const ENC = OUT_DIR + 'dashboard.enc.json';
const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };

const cfg = JSON.parse(await readFile(ROOT + 'config/brands.json', 'utf8'));
const base = (process.env.METABASE_URL || cfg.metabase_url).replace(/\/$/, '');
const password = process.env.DASHBOARD_PASSWORD || '';
const today = todayIn(cfg.timezone);
if (!password && process.env.ALLOW_UNENCRYPTED !== 'true') {
  console.error('DASHBOARD_PASSWORD is not set. GitHub Pages sites are public, so the data would be readable by anyone.\n' +
    'Add the DASHBOARD_PASSWORD secret (Settings › Secrets and variables › Actions), or set ALLOW_UNENCRYPTED=true to publish it unencrypted.');
  process.exit(1);
}

let leadDays;
if (arg('--from')) leadDays = daysBetween(arg('--from'), arg('--to') || today);
else if (args.includes('--backfill')) leadDays = daysBetween(today.slice(0, 8) + '01', today);
else {
  const n = Number(process.env.LEAD_DAYS || 3);
  leadDays = daysBetween(new Date(Date.parse(today + 'T00:00:00Z') - (n - 1) * 864e5).toISOString().slice(0, 10), today);
}

// ---- encryption (AES-256-GCM, key from PBKDF2-SHA256), same scheme the web app decrypts ----
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => Buffer.from(u8).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
async function keyFrom(pw, salt, iter) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encrypt(obj, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 250000;
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pw, salt, iter), enc.encode(JSON.stringify(obj)));
  return { v: 1, alg: 'AES-GCM/PBKDF2-SHA256', iter, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}
async function decrypt(box, pw) {
  const key = await keyFrom(pw, unb64(box.salt), box.iter);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(dec.decode(pt));
}

// ---- load previous data so history is kept ----
let prev = null;
try {
  if (password && existsSync(ENC)) prev = await decrypt(JSON.parse(await readFile(ENC, 'utf8')), password);
  else if (existsSync(PLAIN)) prev = JSON.parse(await readFile(PLAIN, 'utf8'));
} catch (e) { console.warn('Could not read previous data, starting fresh:', e.message); }

console.log(`Metabase: ${base} | leads for ${leadDays[0]} → ${leadDays.at(-1)} (${leadDays.length} days)`);
const data = await collect(cfg, { base, prev, leadDays, log: (m) => console.log('  ' + m) });

if (!data.brands_read) { console.error('No brand could be read: is Metabase reachable from here? Nothing was written.'); process.exit(1); }
const failed = Object.values(data.brands).filter((b) => b.errors && b.errors.length);
await mkdir(OUT_DIR, { recursive: true });
if (password) {
  await writeFile(ENC, JSON.stringify(await encrypt(data, password)));
  if (existsSync(PLAIN)) await rm(PLAIN);
  console.log('Wrote encrypted', ENC);
} else {
  await writeFile(PLAIN, JSON.stringify(data));
  console.log('Wrote', PLAIN, '(not encrypted: set DASHBOARD_PASSWORD to encrypt)');
}
if (failed.length) console.log(`Warnings on ${failed.length} brand(s):`, failed.map((b) => b.name).join(', '));
