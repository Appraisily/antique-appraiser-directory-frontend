#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const JSON_LD_SCRIPT_RE = /<script\b([^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*)>([\s\S]*?)<\/script>/gi;

function serializeJsonLd(value) {
  return JSON.stringify(value).replace(/<\//g, '<\\/');
}

export function unwrapTopLevelJsonLdArrays(html) {
  let replacements = 0;
  const output = html.replace(JSON_LD_SCRIPT_RE, (fullMatch, _attrs, body) => {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return fullMatch;
    }
    if (!Array.isArray(parsed)) {
      return fullMatch;
    }
    const objects = parsed.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
    if (objects.length !== parsed.length || objects.length === 0) {
      return fullMatch;
    }
    replacements += 1;
    return objects
      .map((item) => `<script type="application/ld+json">${serializeJsonLd(item)}</script>`)
      .join('');
  });
  return { html: output, changed: output !== html, replacements };
}

export function auditJsonLdTopLevelObjects(html) {
  const issues = [];
  let blockIndex = 0;
  for (const match of html.matchAll(JSON_LD_SCRIPT_RE)) {
    blockIndex += 1;
    let parsed;
    try {
      parsed = JSON.parse(match[2]);
    } catch (error) {
      issues.push(`block#${blockIndex}:invalid-json:${error.message}`);
      continue;
    }
    if (Array.isArray(parsed)) {
      issues.push(`block#${blockIndex}:top-level-array(len=${parsed.length})`);
      continue;
    }
    if (!parsed || typeof parsed !== 'object') {
      issues.push(`block#${blockIndex}:non-object(${typeof parsed})`);
      continue;
    }
    if (typeof parsed['@context'] !== 'string' || !parsed['@context'].trim()) {
      issues.push(`block#${blockIndex}:missing-string-@context`);
    }
  }
  return issues;
}

function walkHtmlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkHtmlFiles(fullPath, out);
    } else if (entry.name.endsWith('.html')) {
      out.push(fullPath);
    }
  }
  return out;
}

function runCli() {
  const args = process.argv.slice(2);
  let publicDir = path.resolve(process.cwd(), 'public_site');
  let write = false;
  let check = false;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--public-dir' && args[i + 1]) {
      publicDir = path.resolve(process.cwd(), args[i + 1]);
      i += 1;
    } else if (args[i] === '--write') {
      write = true;
    } else if (args[i] === '--check') {
      check = true;
    }
  }

  if (!write && !check) {
    check = true;
  }

  const files = walkHtmlFiles(publicDir);
  let changedFiles = 0;
  let unwrappedBlocks = 0;
  const failures = [];

  for (const file of files) {
    const original = fs.readFileSync(file, 'utf8');
    const rel = path.relative(publicDir, file);
    if (write) {
      const result = unwrapTopLevelJsonLdArrays(original);
      if (result.changed) {
        fs.writeFileSync(file, result.html, 'utf8');
        changedFiles += 1;
        unwrappedBlocks += result.replacements;
      }
      const issues = auditJsonLdTopLevelObjects(result.html);
      if (issues.length > 0) failures.push({ rel, issues });
    } else {
      const issues = auditJsonLdTopLevelObjects(original);
      if (issues.length > 0) failures.push({ rel, issues });
    }
  }

  if (failures.length > 0) {
    console.error(`[jsonld-top-level] ${failures.length} HTML file(s) failed JSON-LD top-level object check:`);
    for (const f of failures.slice(0, 20)) {
      console.error(`  - ${f.rel}: ${f.issues.join(', ')}`);
    }
    process.exit(1);
  }

  if (write) {
    console.log(`[jsonld-top-level] scanned=${files.length} changed=${changedFiles} unwrapped_blocks=${unwrappedBlocks}`);
  } else {
    console.log(`[jsonld-top-level] ok: ${files.length} HTML files use top-level JSON-LD objects with string @context.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
