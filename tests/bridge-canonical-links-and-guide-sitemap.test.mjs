import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { injectHeader } from '../scripts/inject-directory-site-header.mjs';

// appraisily.com/robots.txt disallows /*?*utm_source=*, so a tagged bridge link
// is not crawlable. Bridges link the canonical URL; data-* attributes attribute.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(repoRoot, 'public_site');
const ORIGIN = 'https://antique-appraiser-directory.appraisily.com';
const BRIDGES = {
  'data-appraisily-near-me-hub-bridge': 'inject-near-me-hub-bridge.mjs',
  'data-appraisily-directory-intent-chooser': 'inject-directory-intent-chooser.mjs',
  'data-appraisily-donation-purpose-bridge': 'inject-donation-purpose-bridge.mjs',
};
const LISTED_GUIDES = ['detroit', 'oklahoma-city', 'omaha', 'san-diego', 'las-vegas', 'lexington'];

test('the three bridge injectors never emit utm_source', () => {
  for (const script of Object.values(BRIDGES)) {
    assert.doesNotMatch(fs.readFileSync(path.join(repoRoot, 'scripts', script), 'utf8'), /utm_source/, script);
  }
});

test('published bridge links to appraisily.com are canonical', () => {
  const blocks = Object.fromEntries(Object.keys(BRIDGES).map((marker) => [marker, 0]));
  const failures = [];
  let links = 0;
  for (const relative of fs.readdirSync(publicDir, { recursive: true })) {
    if (!relative.endsWith('.html')) continue;
    const html = fs.readFileSync(path.join(publicDir, relative), 'utf8');
    for (const marker of Object.keys(BRIDGES)) {
      for (const [block] of html.matchAll(new RegExp(`<section[^>]*\\s${marker}="1"[\\s\\S]*?</section>`, 'g'))) {
        blocks[marker] += 1;
        for (const [, href] of block.matchAll(/href="(https:\/\/appraisily\.com[^"]*)"/g)) {
          links += 1;
          const { pathname, search } = new URL(href);
          // service=regular selects the product on /start; nothing else may carry a query.
          if (search && !(pathname === '/start' && search === '?service=regular')) failures.push(`${relative}: ${href}`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(Object.values(blocks), [196, 103, 101]);
  assert.equal(links, 1304);
});

test('home keeps its own campaign on the header Start link', () => {
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  assert.match(html, /class="adh-start" href="[^"]*utm_campaign=antique-directory&amp;/);
  assert.equal(injectHeader(html, '/'), html);
});

test('six indexable appraisal guides are listed once in a well-formed sitemap', () => {
  const xml = fs.readFileSync(path.join(publicDir, 'sitemap.xml'), 'utf8');
  const { document } = new JSDOM(xml, { contentType: 'text/xml' }).window; // throws on malformed XML
  const locs = [...document.querySelectorAll('url > loc')].map((node) => node.textContent);
  assert.equal(new Set(locs).size, locs.length, 'no duplicate <loc>');
  for (const slug of LISTED_GUIDES) {
    const url = `${ORIGIN}/location/${slug}/appraisal-guide/`;
    assert.equal(locs.filter((loc) => loc === url).length, 1, `${slug} listed once`);
    const html = fs.readFileSync(path.join(publicDir, 'location', slug, 'appraisal-guide', 'index.html'), 'utf8');
    assert.doesNotMatch(html, /noindex/i, `${slug} is indexable`);
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), `${slug} canonical`);
  }
});
