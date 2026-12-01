import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TELEMETRY_PATH = path.join(ROOT, 'public_site', 'assets', 'appraisily-directory-telemetry-20261001-v3.js');
const ANALYTICS_TS_PATH = path.join(ROOT, 'src', 'utils', 'analytics.ts');
const ORIGIN = 'https://antique-appraiser-directory.appraisily.com';

test('static directory bootstrap hydrates anonymous_id, session_id, and _ga, tags opaque Clarity, and uses sendBeacon on outbound CTA click', async () => {
  const dom = new JSDOM(
    `<!DOCTYPE html><html lang="en"><head><script></script></head><body>
      <a id="cta" href="https://appraisily.com/start?utm_source=directory&utm_medium=header" data-gtm-event="directory_cta" data-cta-kind="signed_report">Start</a>
      <a id="www-screener" href="https://www.appraisily.com/screener">Free Check</a>
    </body></html>`,
    { url: `${ORIGIN}/location/boston/`, runScripts: 'outside-only' }
  );

  const fetchBodies = [];
  const beaconBodies = [];
  const clarityCalls = [];

  dom.window.document.cookie = 'appraisily_analytics_anonymous_id=22222222-3333-4444-8555-666666666666';
  dom.window.document.cookie = 'appraisily_analytics_session_id=sess_existing_123456';
  dom.window.document.cookie = '_ga=GA1.1.987654321.1700000000';

  Object.defineProperty(dom.window.navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    configurable: true,
  });

  dom.window.clarity = (...args) => {
    clarityCalls.push(args);
  };

  dom.window.navigator.sendBeacon = (_url, body) => {
    beaconBodies.push(body);
    return true;
  };

  dom.window.fetch = async (_input, init) => {
    if (init?.body) fetchBodies.push(JSON.parse(String(init.body)));
    return { ok: true, status: 204, text: async () => '', json: async () => ({}) };
  };

  const code = fs.readFileSync(TELEMETRY_PATH, 'utf8');
  new vm.Script(code, { filename: 'appraisily-directory-telemetry-20261001-v3.js' }).runInContext(dom.getInternalVMContext());

  // 1. Arrival event carries shared anonymous_id, session_id, and ga_client_id
  assert.equal(fetchBodies.length, 1);
  assert.equal(fetchBodies[0].event, 'surface_arrived');
  assert.equal(fetchBodies[0].identity.anonymous_id, '22222222-3333-4444-8555-666666666666');
  assert.equal(fetchBodies[0].identity.session_id, 'sess_existing_123456');
  assert.equal(fetchBodies[0].identity.ga_client_id, '987654321.1700000000');

  // 2. Both appraisily.com and www.appraisily.com outbound links carry ?journey_id=
  const ctaUrl = new URL(dom.window.document.getElementById('cta').getAttribute('href'));
  const wwwUrl = new URL(dom.window.document.getElementById('www-screener').getAttribute('href'));
  assert.equal(ctaUrl.searchParams.get('journey_id'), '22222222-3333-4444-8555-666666666666');
  assert.equal(wwwUrl.searchParams.get('journey_id'), '22222222-3333-4444-8555-666666666666');

  // 3. Opaque Clarity identify + surface tag fired once with zero PII
  const identifyCalls = clarityCalls.filter((c) => c[0] === 'identify');
  assert.equal(identifyCalls.length, 1);
  assert.deepEqual(identifyCalls[0], [
    'identify',
    '22222222-3333-4444-8555-666666666666',
    'sess_existing_123456',
    'directory_city',
  ]);
  assert.ok(clarityCalls.some((c) => c[0] === 'set' && c[1] === 'surface' && c[2] === 'antique_appraiser_directory'));

  // 4. Outbound CTA click sends directory_cta via navigator.sendBeacon
  const ctaNode = dom.window.document.getElementById('cta');
  ctaNode.addEventListener('click', (e) => e.preventDefault());
  ctaNode.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  assert.equal(beaconBodies.length, 1, 'expected outbound directory_cta click to use navigator.sendBeacon');
  const rawBeaconText = await new Promise((resolve, reject) => {
    if (typeof beaconBodies[0] === 'string') return resolve(beaconBodies[0]);
    const reader = new dom.window.FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(beaconBodies[0]);
  });
  const parsedBeacon = JSON.parse(rawBeaconText);
  assert.equal(parsedBeacon.event, 'directory_cta');
  assert.equal(parsedBeacon.identity.anonymous_id, '22222222-3333-4444-8555-666666666666');
  assert.equal(parsedBeacon.identity.session_id, 'sess_existing_123456');
  assert.equal(parsedBeacon.identity.ga_client_id, '987654321.1700000000');
});

test('polluted email cookie is rejected and never forwarded to Clarity or journey_id', () => {
  const dom = new JSDOM(
    `<!DOCTYPE html><html lang="en"><head><script></script></head><body>
      <a id="cta" href="https://appraisily.com/start" data-gtm-event="directory_cta">Start</a>
    </body></html>`,
    { url: `${ORIGIN}/location/boston/`, runScripts: 'outside-only' }
  );
  dom.window.document.cookie = 'appraisily_analytics_anonymous_id=owner%40example.com';
  Object.defineProperty(dom.window.navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    configurable: true,
  });
  Object.defineProperty(dom.window, 'crypto', {
    value: { randomUUID: () => '33333333-4444-4555-8666-777777777777' },
    configurable: true,
  });
  const clarityCalls = [];
  dom.window.clarity = (...args) => clarityCalls.push(args);
  dom.window.fetch = async () => ({ ok: true, status: 204, text: async () => '', json: async () => ({}) });

  const code = fs.readFileSync(TELEMETRY_PATH, 'utf8');
  new vm.Script(code, { filename: 'appraisily-directory-telemetry-20261001-v3.js' }).runInContext(dom.getInternalVMContext());

  const ctaHref = dom.window.document.getElementById('cta').getAttribute('href');
  assert.equal(ctaHref.includes('@'), false);
  assert.equal(new URL(ctaHref).searchParams.get('journey_id'), '33333333-4444-4555-8666-777777777777');
  for (const args of clarityCalls) {
    for (const arg of args) {
      assert.equal(String(arg || '').includes('@'), false, `PII leaked to Clarity: ${arg}`);
    }
  }
});

test('analytics.ts implements shared session_id & _ga cookies, journey_id outbound handoff, sendBeacon, and opaque Clarity', () => {
  const src = fs.readFileSync(ANALYTICS_TS_PATH, 'utf8');
  assert.match(src, /const SESSION_ID_KEY = 'appraisily_analytics_session_id'/);
  assert.match(src, /readCookie\('_ga'\)/);
  assert.match(src, /target\.searchParams\.set\('journey_id', anonymousId\)/);
  assert.match(src, /navigator\.sendBeacon\(endpoint, body\)/);
  assert.match(src, /window\.clarity\('identify', anonymousId, safeSession, safePageKey\)/);
  assert.match(src, /window\.clarity\('set', 'surface', SURFACE_ID\)/);
  assert.match(src, /trimmed\.includes\('@'\)/);
});
