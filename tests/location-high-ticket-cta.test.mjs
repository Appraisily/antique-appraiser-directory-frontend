import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(repoRoot, 'public_site');
const injector = path.join(repoRoot, 'scripts/inject-location-high-ticket-cta.mjs');

const EXPECTED_DESTINATIONS = [
  'https://appraisily.com/donation',
  'https://appraisily.com/estate',
  'https://appraisily.com/collection-insurance',
  'https://appraisily.com/start',
];

const BANNED_COPY = [
  /\bquick check\b/i,
  /\brecent\b/i,
  /\baccurate\b/i,
  /\bsame[- ]day\b/i,
  /\bmoney[- ]back guarantee\b/i,
  /\bUSPAP certified\b/i,
  /\b(?:40M|3M|18M)\+/i,
  /\b48\s*h(?:ours?)?\b/i,
  /\b(?:within|in)\s+hours\b/i,
];

function citySlugs() {
  return fs
    .readdirSync(path.join(publicDir, 'location'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(publicDir, 'location', entry.name, 'index.html')))
    .map((entry) => entry.name)
    .sort();
}

test('all /location/* city pages carry one zero-CLS SSR high-ticket CTA card with tagged links and clean copy', () => {
  const slugs = citySlugs();
  assert.equal(slugs.length, 101, 'expected 101 published city directories');

  for (const slug of slugs) {
    const filePath = path.join(publicDir, 'location', slug, 'index.html');
    const html = fs.readFileSync(filePath, 'utf8');
    const dom = new JSDOM(html);
    try {
      const { document } = dom.window;
      const sections = document.querySelectorAll('section[data-appraisily-high-ticket-cta="1"]');
      assert.equal(sections.length, 1, `${slug}: expected exactly one high-ticket CTA section`);

      const section = sections[0];
      assert.ok(section.querySelector('style[data-appraisily-high-ticket-cta-style="1"]'), `${slug}: missing inline SSR CSS`);
      assert.equal(section.querySelectorAll('img').length, 0, `${slug}: CTA section must not inject unsized images`);

      const chooser = document.querySelector('section[data-appraisily-directory-intent-chooser="1"]');
      assert.ok(chooser, `${slug}: expected directory intent chooser`);
      assert.ok(
        (section.compareDocumentPosition(chooser) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        `${slug}: high-ticket CTA must sit before the intent chooser`,
      );

      const links = [...section.querySelectorAll('a[href]')];
      assert.equal(links.length, 4, `${slug}: expected 4 CTA links`);

      for (const expectedBase of EXPECTED_DESTINATIONS) {
        const match = links.find((link) => {
          const url = new URL(link.getAttribute('href'));
          return `${url.origin}${url.pathname}` === expectedBase;
        });
        assert.ok(match, `${slug}: missing link to ${expectedBase}`);
        const parsed = new URL(match.getAttribute('href'));
        assert.equal(parsed.searchParams.get('utm_source'), 'antique_directory', `${slug}: utm_source`);
        assert.equal(parsed.searchParams.get('utm_medium'), 'location_cta', `${slug}: utm_medium`);
        assert.equal(parsed.searchParams.get('utm_campaign'), 'high_ticket_seo', `${slug}: utm_campaign`);
        assert.equal(match.getAttribute('data-gtm-event'), 'directory_cta', `${slug}: data-gtm-event`);
        assert.equal(match.getAttribute('data-gtm-placement'), 'high_ticket_location_cta', `${slug}: data-gtm-placement`);

        if (expectedBase === 'https://appraisily.com/start') {
          assert.equal(parsed.searchParams.get('service'), 'regular', `${slug}: /start requires service=regular`);
          assert.match(match.getAttribute('rel') || '', /\bnofollow\b/, `${slug}: /start requires rel=nofollow`);
        }
      }

      const clone = section.cloneNode(true);
      clone.querySelectorAll('style, script').forEach((node) => node.remove());
      const visible = clone.textContent.replace(/\s+/g, ' ').trim();
      assert.match(visible, /within 24 hours of receiving your photos/);
      for (const pattern of BANNED_COPY) {
        assert.doesNotMatch(visible, pattern, `${slug}: banned copy matched ${pattern}`);
      }
    } finally {
      dom.window.close();
    }
  }
});

test('injector handles city name overrides, fallback anchors, and remains idempotent', () => {
  const tempPublic = fs.mkdtempSync(path.join(os.tmpdir(), 'high-ticket-cta-'));
  try {
    const fixtures = [
      ['st-john-s', '<main><section data-appraisily-directory-intent-chooser="1"></section></main>', "St. John's"],
      ['washington-dc', '<main><section id="local-appraisers"></section></main>', 'Washington, DC'],
      ['seattle', '<main><section data-appraisily-donation-purpose-bridge="1"></section></main>', 'Seattle'],
    ];
    for (const [slug, body] of fixtures) {
      const dir = path.join(tempPublic, 'location', slug);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><body>${body}</body>`);
    }

    const writeRes = spawnSync(process.execPath, [injector, '--public-dir', tempPublic, '--write'], { encoding: 'utf8' });
    assert.equal(writeRes.status, 0, writeRes.stderr);
    assert.equal(JSON.parse(writeRes.stdout).changedFiles, 3);

    for (const [slug, _body, expectedCity] of fixtures) {
      const html = fs.readFileSync(path.join(tempPublic, 'location', slug, 'index.html'), 'utf8');
      assert.ok(html.includes(`Need a signed written appraisal in ${expectedCity}?`), `${slug}: missing city name`);
      assert.doesNotMatch(html, /&amp;amp;/);
    }

    const checkRes = spawnSync(process.execPath, [injector, '--public-dir', tempPublic, '--check'], { encoding: 'utf8' });
    assert.equal(checkRes.status, 0, checkRes.stderr);
    assert.equal(JSON.parse(checkRes.stdout).changedFiles, 0);
  } finally {
    fs.rmSync(tempPublic, { recursive: true, force: true });
  }
});
