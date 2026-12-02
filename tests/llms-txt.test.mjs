import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const llmsPath = path.join(repoRoot, 'public_site', 'llms.txt');

test('public_site/llms.txt lists directory feeds and factual Appraisily publisher references without hype or USPAP claims', () => {
  const text = fs.readFileSync(llmsPath, 'utf8');

  for (const requiredUrl of [
    'https://antique-appraiser-directory.appraisily.com/directory.json',
    'https://antique-appraiser-directory.appraisily.com/appraisers.json',
    'https://antique-appraiser-directory.appraisily.com/locations.json',
    'https://antique-appraiser-directory.appraisily.com/sitemap.xml',
    'https://appraisily.com/',
    'https://appraisily.com/llms.txt',
    'https://appraisily.com/screener',
    'https://appraisily.com/start',
  ]) {
    assert.ok(text.includes(requiredUrl), `llms.txt must include ${requiredUrl}`);
  }

  assert.match(text, /not affiliated with Appraisily/i, 'llms.txt must state independent provider non-affiliation');
  assert.doesNotMatch(text, /\bUSPAP\b/i, 'llms.txt must not make USPAP claims');
  assert.doesNotMatch(
    text,
    /\b(best|premier|leading|#1|top-rated|guaranteed|revolutionary|world-class)\b/i,
    'llms.txt must avoid hype language',
  );
});
