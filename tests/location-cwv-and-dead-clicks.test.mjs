import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(repoRoot, 'public_site');
const read = (...parts) => fs.readFileSync(path.join(publicRoot, ...parts), 'utf8');

const CLEANED_NOINDEX_CITIES = [
  'boise', 'charlotte', 'dallas', 'detroit', 'fresno', 'hartford',
  'houston', 'kingston', 'las-vegas', 'lexington', 'omaha', 'regina', 'san-diego',
  'oklahoma-city',
];

test('no /location/* page loads the legacy React SPA client bundle or preload', () => {
  const locationDir = path.join(publicRoot, 'location');
  const slugs = fs.readdirSync(locationDir).filter((entry) =>
    fs.existsSync(path.join(locationDir, entry, 'index.html')),
  );
  assert.ok(slugs.length >= 100, `expected >= 100 location pages, got ${slugs.length}`);

  const offenders = [];
  for (const slug of slugs) {
    const html = read('location', slug, 'index.html');
    if (/<(?:script|link)\b[^>]*\/assets\/index-[A-Za-z0-9_-]+\.js/.test(html)) {
      offenders.push(`/location/${slug}/`);
    }
  }
  assert.deepEqual(offenders, [], `location pages still loading legacy React SPA bundle: ${offenders.join(', ')}`);
});

test('non-sitemap noindex location pages ship static header, authored utilities CSS, and honest zero-provider links', () => {
  for (const slug of CLEANED_NOINDEX_CITIES) {
    const html = read('location', slug, 'index.html');
    assert.match(html, /<link rel="stylesheet" href="\/assets\/directory-authored-utilities-20261012\.css">/, `${slug}: missing authored utilities CSS`);
    assert.match(html, /<header data-appraisily-directory-site-header="1"/, `${slug}: missing static site header`);
    assert.match(html, /<meta name="robots" content="noindex, follow">/, `${slug}: must keep noindex, follow`);
    assert.match(
      html,
      new RegExp(`<link rel="canonical" href="https://antique-appraiser-directory\\.appraisily\\.com/location/${slug}/">`),
      `${slug}: must keep self-canonical`,
    );
    if (slug !== 'houston') {
      assert.doesNotMatch(html, /Jump to local providers/, `${slug}: must not jump to empty #local-appraisers`);
      assert.doesNotMatch(html, /This page lists [1-9]\d* providers\./, `${slug}: stale non-zero provider count`);
    }
  }
});

test('fine-art specialist cards stretch their single official-website link across the entire card', () => {
  const css = read('assets', 'directory-authored-utilities-20261012.css');
  assert.match(css, /#fine-art-specialists article\{position:relative;/);
  assert.match(css, /#fine-art-specialists article a\[data-gtm-surface="fine_art_specialist"\]::after\{content:"";position:absolute;inset:0;/);

  const fineArtCities = [
    'atlanta', 'boston', 'denver', 'los-angeles', 'new-york',
    'philadelphia', 'portland', 'san-francisco', 'seattle',
  ];
  for (const slug of fineArtCities) {
    const html = read('location', slug, 'index.html');
    assert.match(html, /directory-authored-utilities-20261012\.css/, `${slug}: must load authored utilities CSS`);
    const dom = new JSDOM(html);
    try {
      const articles = [...dom.window.document.querySelectorAll('#fine-art-specialists article')];
      assert.ok(articles.length >= 1, `${slug}: expected fine-art specialist article`);
      for (const article of articles) {
        const controls = article.querySelectorAll('a[href], button, input, select');
        assert.equal(controls.length, 1, `${slug}: stretched fine-art card must hold exactly one link`);
        assert.equal(controls[0].getAttribute('data-gtm-surface'), 'fine_art_specialist');
      }
    } finally {
      dom.window.close();
    }
  }

  for (const slug of ['portland', 'atlanta', 'san-francisco']) {
    const html = read('location', slug, 'index.html');
    assert.doesNotMatch(html, /Jump to local providers/, `${slug}: hero must not jump to empty #local-appraisers`);
    assert.match(html, /href="#fine-art-specialists"[^>]*>\s*Jump to fine-art specialist/, `${slug}: hero should jump to #fine-art-specialists`);
  }
});

test('fine-art-specialists.js skips attaching a permanent MutationObserver on static pages', () => {
  const script = read('assets', 'fine-art-specialists.js');
  const dom = new JSDOM('<!doctype html><html><head></head><body><section id="fine-art-specialists" data-fine-art-specialists="1"></section></body></html>', {
    runScripts: 'outside-only',
    url: 'https://antique-appraiser-directory.appraisily.com/location/portland/',
  });
  let observerConstructed = 0;
  dom.window.MutationObserver = class {
    constructor() { observerConstructed += 1; }
    observe() {}
  };
  try {
    dom.window.eval(script);
    assert.equal(observerConstructed, 0, 'static pages without legacy index-*.js must not attach MutationObserver');
  } finally {
    dom.window.close();
  }
});

test('/location/ eliminates deferred browse-controls CLS, uses sized local monogram, and hides Clear filters when idle', () => {
  const html = read('location', 'index.html');
  assert.doesNotMatch(html, /fonts\.googleapis\.com\/css2\?family=Fraunces/, 'drop unused Fraunces font request');
  assert.match(html, /<img src="\/assets\/appraisily-logo-monogram-64\.png" alt="Appraisily" width="32" height="32"/);
  assert.match(html, /<a href="\/location\/" aria-current="page">Locations<\/a>/);
  assert.match(html, /<button type="button" data-browse-reset hidden>Clear filters<\/button>/);
  assert.match(html, /previousElementSibling\.hidden=false;/);

  const script = read('assets', 'directory-browse-v1.js');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://antique-appraiser-directory.appraisily.com/location/' });
  try {
    const d = dom.window.document;
    dom.window.eval(script);
    const query = d.querySelector('[data-browse-query]');
    const reset = d.querySelector('[data-browse-reset]');
    assert.equal(reset.hidden, true, 'Clear filters stays hidden when no filter is active');
    query.value = 'portland';
    query.dispatchEvent(new dom.window.Event('input'));
    assert.equal(reset.hidden, false, 'Clear filters appears when a filter is active');
    reset.click();
    assert.equal(query.value, '');
    assert.equal(reset.hidden, true, 'Clear filters hides again after clearing');
  } finally {
    dom.window.close();
  }
});
