#!/usr/bin/env node
/**
 * IndexNow for antique-appraiser-directory.appraisily.com (2026-12-10, owner OK).
 *
 * Incremental only: it sends the pages a release actually changed, never the
 * whole sitemap, so Bing does not flag the site for "IndexNow batch mode".
 * Same protocol and checks as tools/seo/indexnow (appraisily.com, FAIR):
 * the live key file must serve the key, and every URL must answer as expected.
 * Run it by hand after a directory release is live. No timer, no cron.
 *
 *   node scripts/indexnow-submit.mjs --changed-since <git-ref>            # dry run (default): print the plan, no network
 *   node scripts/indexnow-submit.mjs --changed-since <git-ref> --send     # check live key + URLs, then submit
 *   node scripts/indexnow-submit.mjs --urls <file> [--send]               # explicit list, one URL per line
 *   options: --max <n> (default 200, hard cap 10,000), --log <file.json>
 *
 * <git-ref> is the commit that was live before the release (for example the
 * previous release merge). Pages added or changed under public_site/ are sent
 * only if public_site/sitemap.xml lists them; pages deleted are sent only if
 * the live site answers 301, 308, 404 or 410 for them.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export const HOST = 'antique-appraiser-directory.appraisily.com';
export const KEY = '329de1f531f07f32532e54c3a089832c'; // public by design, served at /<key>.txt
export const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
export const DEFAULT_MAX = 200;
export const HARD_MAX = 10000;
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const GONE_OK = new Set([301, 308, 404, 410]);
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

/** public_site/<dir>/index.html -> https://HOST/<dir>/ ; other files are not pages. */
export function fileToUrl(file) {
  const rel = String(file).replace(/^public_site\//, '');
  if (rel === String(file)) return null;
  if (rel === 'index.html') return `https://${HOST}/`;
  const match = rel.match(/^(.+)\/index\.html$/);
  return match ? `https://${HOST}/${match[1]}/` : null;
}

export function sitemapUrls(xml) {
  return new Set([...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]));
}

/** `git diff --name-status` lines -> { changed: [url], removed: [url], skipped: [reason] } */
export function planFromNameStatus(lines, listed) {
  const changed = new Set();
  const removed = new Set();
  const skipped = [];
  for (const line of lines) {
    const [status, ...files] = line.split('\t');
    if (!status) continue;
    const kind = status[0];
    // A rename removes the old path and adds the new one.
    // A copy only adds the new path.
    const pairs = kind === 'R' ? [['D', files[0]], ['A', files[1]]] : kind === 'C' ? [['A', files[1]]] : [[kind, files[0]]];
    for (const [k, file] of pairs) {
      const url = fileToUrl(file);
      if (!url) continue;
      if (k === 'D') removed.add(url);
      else if (listed.has(url)) changed.add(url);
      else skipped.push(`${url}: not in sitemap.xml`);
    }
  }
  for (const url of changed) removed.delete(url);
  return { changed: [...changed].sort(), removed: [...removed].sort(), skipped };
}

export function validateUrls(urls, max) {
  const errors = [];
  for (const url of urls) {
    let parsed = null;
    try { parsed = new URL(url); } catch { /* reported below */ }
    if (!parsed || parsed.protocol !== 'https:' || parsed.host !== HOST) errors.push(`not an https://${HOST} URL: ${url}`);
  }
  if (urls.length > max) errors.push(`${urls.length} URLs is more than --max ${max}; IndexNow is for changed pages, not the whole site`);
  if (max > HARD_MAX) errors.push(`--max cannot exceed ${HARD_MAX}`);
  return errors;
}

export function requestBody(urls) {
  return { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList: urls };
}

function parseArgs(argv) {
  const known = new Set(['--changed-since', '--urls', '--send', '--max', '--log', '--public-dir']);
  const args = { send: false, max: DEFAULT_MAX, publicDir: path.join(repoRoot, 'public_site') };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!known.has(arg)) throw new Error(`unknown argument ${arg}`);
    if (arg === '--send') { args.send = true; continue; }
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
    i += 1;
    if (arg === '--changed-since') args.since = value;
    if (arg === '--urls') args.urlsFile = value;
    if (arg === '--max') args.max = Number(value);
    if (arg === '--log') args.log = value;
    if (arg === '--public-dir') args.publicDir = path.resolve(value);
  }
  if (!args.since === !args.urlsFile) throw new Error('give exactly one of --changed-since <git-ref> or --urls <file>');
  if (!Number.isInteger(args.max) || args.max < 1) throw new Error('--max must be a positive integer');
  return args;
}

async function status(url) {
  const once = () => fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    headers: { 'User-Agent': 'appraisily-directory-indexnow/1.0' },
    signal: AbortSignal.timeout(15000),
  }).then((r) => r.status).catch(() => null);
  return (await once()) ?? (await once()); // one retry on a network error only
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const listed = sitemapUrls(fs.readFileSync(path.join(args.publicDir, 'sitemap.xml'), 'utf8'));
  let changed = [];
  let removed = [];
  let skipped = [];
  if (args.since) {
    const out = execFileSync('git', ['-C', repoRoot, 'diff', '--name-status', '-M', args.since, 'HEAD', '--', 'public_site'], { encoding: 'utf8' });
    ({ changed, removed, skipped } = planFromNameStatus(out.split('\n').filter(Boolean), listed));
  } else {
    changed = [...new Set(fs.readFileSync(args.urlsFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean))];
  }
  const urls = [...changed, ...removed];
  const errors = validateUrls(urls, args.max);
  const plan = { host: HOST, since: args.since ?? null, changed: changed.length, removed: removed.length, skipped, sample: urls.slice(0, 10) };
  if (errors.length) {
    console.error(JSON.stringify({ ...plan, errors }, null, 2));
    process.exit(1);
  }
  if (!urls.length) {
    console.log(JSON.stringify({ ...plan, action: 'nothing-to-send' }, null, 2));
    return;
  }
  if (!args.send) {
    console.log(JSON.stringify({ ...plan, action: 'dry-run', urls }, null, 2));
    return;
  }

  const live = await fetch(KEY_LOCATION, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  if (live.trim() !== KEY) {
    console.error(`refusing: ${KEY_LOCATION} does not serve the key (release the key file first)`);
    process.exit(1);
  }
  const bad = [];
  for (const url of changed) { const s = await status(url); if (s !== 200) bad.push(`${url} -> ${s ?? 'error'} (expected 200)`); }
  for (const url of removed) { const s = await status(url); if (!GONE_OK.has(s)) bad.push(`${url} -> ${s ?? 'error'} (expected 301/308/404/410)`); }
  if (bad.length) {
    console.error(`refusing: ${bad.length} URL(s) not in the expected state:\n${bad.slice(0, 10).join('\n')}`);
    process.exit(1);
  }

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(requestBody(urls)),
    signal: AbortSignal.timeout(30000),
  });
  const result = { ...plan, action: 'sent', at: new Date().toISOString(), status: response.status, body: (await response.text()).slice(0, 300) };
  if (args.log) fs.writeFileSync(args.log, `${JSON.stringify({ ...result, urls }, null, 1)}\n`);
  console.log(JSON.stringify(result, null, 2));
  if (![200, 202].includes(response.status)) process.exit(3);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`[indexnow] ${error.message}`);
    process.exit(1);
  });
}
