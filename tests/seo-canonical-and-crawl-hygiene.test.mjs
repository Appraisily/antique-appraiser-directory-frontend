import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PUBLIC_DIR = path.join(ROOT, 'public_site');
const ORIGIN = 'https://antique-appraiser-directory.appraisily.com';
const TELEMETRY_PATH = path.join(PUBLIC_DIR, 'assets', 'appraisily-directory-telemetry-20261001-v3.js');

function runTelemetry({ url, userAgent }) {
  const dom = new JSDOM(
    `<!DOCTYPE html><html lang="en"><head></head><body>
      <a id="ins" href="https://appraisily.com/insurance?utm_source=directory&utm_medium=intent_chooser&utm_campaign=halifax&utm_content=insurance" data-gtm-event="directory_cta" data-cta-kind="insurance">insurance</a>
      <a id="start" href="https://appraisily.com/start?utm_source=directory&utm_medium=header&utm_content=start" data-gtm-event="directory_cta" data-cta-kind="signed_report">Start</a>
      <a id="city" href="/location/halifax/">Halifax</a>
    </body></html>`,
    { url, runScripts: 'outside-only' }
  );
  const fetchCalls = [];
  Object.defineProperty(dom.window.navigator, 'userAgent', { value: userAgent, configurable: true });
  dom.window.fetch = async (input, init) => {
    fetchCalls.push({ input: String(input), init });
    return { ok: true, status: 204, text: async () => '', json: async () => ({}) };
  };
  Object.defineProperty(dom.window, 'crypto', { value: { randomUUID: () => '11111111-2222-4333-8444-555555555555' }, configurable: true });

  const code = fs.readFileSync(TELEMETRY_PATH, 'utf8');
  const script = new vm.Script(code, { filename: 'appraisily-directory-telemetry-20261001-v3.js' });
  script.runInContext(dom.getInternalVMContext());

  return {
    document: dom.window.document,
    fetchCalls,
  };
}

test('every submitted URL in sitemap.xml has a single self-referencing canonical link inside <head>', () => {
  const xml = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length >= 400, `expected >= 400 sitemap URLs, got ${locs.length}`);

  for (const loc of locs) {
    assert.ok(loc.startsWith(ORIGIN), `unexpected origin in sitemap: ${loc}`);
    const relPath = loc.slice(ORIGIN.length);
    const htmlPath = relPath === '/'
      ? path.join(PUBLIC_DIR, 'index.html')
      : path.join(PUBLIC_DIR, relPath.replace(/^\/+/, ''), 'index.html');
    assert.ok(fs.existsSync(htmlPath), `missing HTML for sitemap URL ${loc}`);
    const html = fs.readFileSync(htmlPath, 'utf8');
    const headEnd = html.toLowerCase().indexOf('</head>');
    const canons = [...html.matchAll(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi)];
    assert.equal(canons.length, 1, `${loc}: expected 1 canonical tag, found ${canons.length}`);
    assert.ok(headEnd === -1 || canons[0].index < headEnd, `${loc}: canonical tag must be inside <head>`);
    const href = canons[0][0].match(/\bhref=["']([^"']+)["']/i)?.[1];
    assert.equal(href, loc, `${loc}: canonical mismatch (${href})`);
  }
});

test('all static parameterized /start, /insurance, and /screener links in public_site carry rel="nofollow"', () => {
  const stack = [PUBLIC_DIR];
  let checkedLinks = 0;
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith('.html')) {
        const html = fs.readFileSync(full, 'utf8');
        for (const m of html.matchAll(/<a\b[^>]*href=["'](https:\/\/appraisily\.com\/(?:start|insurance|screener)\?[^"']*)["'][^>]*>/gi)) {
          checkedLinks += 1;
          assert.match(m[0], /\brel=["'][^"']*\bnofollow\b/i, `${path.relative(PUBLIC_DIR, full)}: missing rel="nofollow" on ${m[0]}`);
        }
      }
    }
  }
  assert.ok(checkedLinks >= 2000, `expected >= 2000 parameterized CTA links checked, got ${checkedLinks}`);
});

test('telemetry bootstrap does NOT append journey_id or fire analytics beacons for Googlebot', () => {
  const { document, fetchCalls } = runTelemetry({
    url: `${ORIGIN}/location/halifax/`,
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  });

  const ins = document.getElementById('ins');
  const start = document.getElementById('start');
  assert.equal(ins.getAttribute('href').includes('journey_id'), false, 'Googlebot must never see journey_id on /insurance');
  assert.equal(start.getAttribute('href').includes('journey_id'), false, 'Googlebot must never see journey_id on /start');
  assert.match(ins.getAttribute('rel') || '', /\bnofollow\b/);
  assert.match(start.getAttribute('rel') || '', /\bnofollow\b/);
  assert.equal(fetchCalls.length, 0, 'Googlebot must not trigger /api/public/analytics/collect');
});

test('telemetry bootstrap still stamps journey_id and fires first-party arrival for real users and synthetic QA', () => {
  const human = runTelemetry({
    url: `${ORIGIN}/location/halifax/`,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
  });
  const humanIns = new URL(human.document.getElementById('ins').getAttribute('href'));
  assert.equal(humanIns.searchParams.get('journey_id'), '11111111-2222-4333-8444-555555555555');
  assert.equal(humanIns.searchParams.get('seo_site'), 'antique_directory');
  assert.equal(humanIns.searchParams.get('ref_path'), '/location/halifax/');
  assert.match(human.document.getElementById('ins').getAttribute('rel') || '', /\bnofollow\b/);
  assert.ok(human.fetchCalls.some((c) => c.input.includes('/api/public/analytics/collect')));

  const qa = runTelemetry({
    url: `${ORIGIN}/location/halifax/?appraisily_synthetic=synthetic_browser`,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/128.0.0.0 Safari/537.36',
  });
  const qaIns = new URL(qa.document.getElementById('ins').getAttribute('href'));
  assert.equal(qaIns.searchParams.get('journey_id'), '11111111-2222-4333-8444-555555555555');
  assert.equal(qaIns.searchParams.get('appraisily_synthetic'), 'synthetic_browser');
});

test('location feed lookup stops at /locations.json when locations array is present and static pages avoid null URL attributes', async () => {
  const sdSrc = fs.readFileSync(path.join(ROOT, 'src/utils/standardizedData.ts'), 'utf8');
  assert.match(sdSrc, /Array\.isArray\(feed\?\.locations\)[\s\S]*?return location \? \{ location \} : null;/);

  const bundle = fs.readFileSync(path.join(PUBLIC_DIR, 'assets/index-Lwn3tpy2.js'), 'utf8');
  const m = bundle.match(/async function PS\(t\)\{.*?\}(?=async function|\n|$)/);
  assert.ok(m, 'expected compiled getPublishedLocationFeed PS(t) in index-Lwn3tpy2.js');

  const fetched = [];
  const fn = new Function(
    'window',
    'fetch',
    '$0',
    `${m[0]}; return PS;`,
  )(
    {},
    async (url) => {
      fetched.push(String(url));
      return {
        ok: true,
        async json() {
          return { locations: [{ slug: 'seattle', name: 'Seattle' }] };
        },
      };
    },
    (slug) => String(slug || '').trim().toLowerCase(),
  );

  const missingCity = await fn('boise');
  assert.equal(missingCity, null);
  assert.deepEqual(fetched, ['/locations.json'], 'empty city must not trigger a 404 fetch to /location/boise/index.json');

  const prestigeHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'appraiser/prestige-estate-services/index.html'), 'utf8');
  assert.doesNotMatch(prestigeHtml, /\b(?:href|src)=["']null["']/i);
});
