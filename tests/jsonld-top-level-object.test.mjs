import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  auditJsonLdTopLevelObjects,
  unwrapTopLevelJsonLdArrays,
} from '../scripts/repair-jsonld-top-level-arrays.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public_site');

test('unwraps top-level JSON-LD arrays into separate object scripts with string @context', () => {
  const input = [
    '<!doctype html><html><head>',
    '<script type="application/ld+json" data-appraisily-schema="schemas">',
    '[{"@context":"https://schema.org","@type":"ItemList","name":"Chicago"},',
    '{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]}]',
    '</script>',
    '<script type="application/ld+json" data-appraisily-schema="location">',
    '{"@context":"https://schema.org","@type":"Service","name":"Chicago"}',
    '</script>',
    '</head><body></body></html>',
  ].join('');

  assert.deepEqual(auditJsonLdTopLevelObjects(input), ['block#1:top-level-array(len=2)']);

  const first = unwrapTopLevelJsonLdArrays(input);
  assert.equal(first.changed, true);
  assert.equal(first.replacements, 1);
  assert.deepEqual(auditJsonLdTopLevelObjects(first.html), []);

  const parsedBlocks = [
    ...first.html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
  ].map((m) => JSON.parse(m[1]));
  assert.equal(parsedBlocks.length, 3);
  assert.deepEqual(parsedBlocks.map((b) => b['@type']), ['ItemList', 'BreadcrumbList', 'Service']);
  for (const block of parsedBlocks) {
    assert.equal(block['@context'].toLowerCase(), 'https://schema.org');
  }

  // Idempotent on second pass
  const second = unwrapTopLevelJsonLdArrays(first.html);
  assert.equal(second.changed, false);
  assert.equal(second.html, first.html);
});

test('flags objects missing string @context', () => {
  const html = '<script type="application/ld+json">{"@type":"WebPage"}</script>';
  assert.deepEqual(auditJsonLdTopLevelObjects(html), ['block#1:missing-string-@context']);
});

test('public_site HTML pages contain no top-level JSON-LD arrays and always provide string @context', () => {
  const walk = (dir, out = []) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p, out);
      else if (ent.name.endsWith('.html')) out.push(p);
    }
    return out;
  };
  const files = walk(PUBLIC_DIR);
  assert.ok(files.length > 0);
  const failures = [];
  for (const f of files) {
    const issues = auditJsonLdTopLevelObjects(fs.readFileSync(f, 'utf8'));
    if (issues.length > 0) failures.push(`${path.relative(PUBLIC_DIR, f)}: ${issues.join(', ')}`);
  }
  assert.deepEqual(failures, []);
});
