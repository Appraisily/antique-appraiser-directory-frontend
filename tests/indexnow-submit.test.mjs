import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_MAX,
  HOST,
  KEY,
  KEY_LOCATION,
  fileToUrl,
  planFromNameStatus,
  requestBody,
  sitemapUrls,
  validateUrls,
} from '../scripts/indexnow-submit.mjs';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (relative) => fs.readFileSync(path.join(repoRoot, relative), 'utf8');

test('the key file is served from the site root and holds only its own name', () => {
  assert.match(KEY, /^[a-f0-9]{32}$/);
  assert.equal(read(`public_site/${KEY}.txt`).trim(), KEY);
  assert.equal(KEY_LOCATION, `https://${HOST}/${KEY}.txt`);
  const nginx = read('nginx.conf');
  const block = nginx.match(new RegExp(`location = /${KEY}\\.txt \\{[\\s\\S]*?\\n    \\}`))?.[0] || '';
  assert.match(block, /default_type text\/plain;/, 'key route serves text/plain');
  assert.match(block, new RegExp(`try_files /${KEY}\\.txt =404;`), 'key route serves only the exact file');
  assert.ok(nginx.indexOf(block) < nginx.indexOf('location / {'), 'key route precedes the generic routes');
});

test('only page documents map to URLs', () => {
  assert.equal(fileToUrl('public_site/index.html'), `https://${HOST}/`);
  assert.equal(fileToUrl('public_site/location/boston/index.html'), `https://${HOST}/location/boston/`);
  assert.equal(fileToUrl('public_site/art-appraisers-near-me/index.html'), `https://${HOST}/art-appraisers-near-me/`);
  assert.equal(fileToUrl('public_site/sitemap.xml'), null);
  assert.equal(fileToUrl('public_site/assets/app.css'), null);
  assert.equal(fileToUrl('public_site/location/boston/index.json'), null);
  assert.equal(fileToUrl('scripts/indexnow-submit.mjs'), null);
});

test('the plan sends changed listed pages and deleted pages, never unlisted ones', () => {
  const listed = new Set([`https://${HOST}/art-appraisers-near-me/`, `https://${HOST}/location/new-city/`]);
  const plan = planFromNameStatus([
    'M\tpublic_site/art-appraisers-near-me/index.html',
    'A\tpublic_site/location/new-city/index.html',
    'M\tpublic_site/methodology/index.html',
    'D\tpublic_site/appraiser/gone/index.html',
    'R100\tpublic_site/location/old-name/index.html\tpublic_site/location/new-city/index.html',
    'M\tpublic_site/sitemap.xml',
  ], listed);
  assert.deepEqual(plan.changed, [`https://${HOST}/art-appraisers-near-me/`, `https://${HOST}/location/new-city/`]);
  assert.deepEqual(plan.removed, [`https://${HOST}/appraiser/gone/`, `https://${HOST}/location/old-name/`]);
  assert.deepEqual(plan.skipped, [`https://${HOST}/methodology/: not in sitemap.xml`]);
});

test('the live sitemap lists both near-me hubs', () => {
  const listed = sitemapUrls(read('public_site/sitemap.xml'));
  assert.ok(listed.size > 100);
  for (const hub of ['art-appraisers-near-me', 'antique-appraisers-near-me']) assert.ok(listed.has(`https://${HOST}/${hub}/`), hub);
});

test('it refuses other hosts and whole-site batches', () => {
  assert.deepEqual(validateUrls([`https://${HOST}/`], DEFAULT_MAX), []);
  assert.equal(validateUrls(['https://appraisily.com/'], DEFAULT_MAX).length, 1);
  assert.equal(validateUrls([`http://${HOST}/`], DEFAULT_MAX).length, 1);
  const many = Array.from({ length: DEFAULT_MAX + 1 }, (_, i) => `https://${HOST}/appraiser/p${i}/`);
  assert.match(validateUrls(many, DEFAULT_MAX).join('\n'), /more than --max 200/);
  assert.match(validateUrls([], 10001).join('\n'), /cannot exceed 10000/);
});

test('the request body follows the IndexNow protocol', () => {
  assert.deepEqual(requestBody([`https://${HOST}/`]), { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList: [`https://${HOST}/`] });
});
