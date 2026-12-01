#!/usr/bin/env node
/**
 * Inject a zero-CLS SSR Appraisily Online Written Appraisal high-ticket CTA card
 * into published `/location/<city>/index.html` pages.
 *
 * Operates on `public_site`, following the same convention as
 * `inject-directory-intent-chooser.mjs` and `inject-donation-purpose-bridge.mjs`.
 *
 * Idempotent: re-running replaces the existing block rather than stacking.
 *
 *   node scripts/inject-location-high-ticket-cta.mjs --check
 *   node scripts/inject-location-high-ticket-cta.mjs --write
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

export const MARKER = 'data-appraisily-high-ticket-cta="1"';
export const UTM_QUERY = 'utm_source=antique_directory&amp;utm_medium=location_cta&amp;utm_campaign=high_ticket_seo';
const BLOCK_RE = /<section\s+data-appraisily-high-ticket-cta=["']1["'][\s\S]*?<\/section>\s*/i;
const ANCHOR_RES = [
  /<section\s+data-appraisily-directory-intent-chooser=["']1["']/i,
  /<section\s+data-appraisily-donation-purpose-bridge=["']1["']/i,
  /<section\s+id=["']local-appraisers["']/i,
];

const CITY_NAME_OVERRIDES = new Map([
  ['st-john-s', "St. John's"],
  ['st-louis', 'St. Louis'],
  ['st-paul', 'St. Paul'],
  ['washington-dc', 'Washington, DC'],
]);

const SCOPED_STYLE =
  '<style data-appraisily-high-ticket-cta-style="1">' +
  '.aht-cta{box-sizing:border-box;margin:0 0 2rem;padding:1.5rem;border:1px solid #cbd5e1;border-radius:0.75rem;background:#f8fafc;color:#0f172a}' +
  '.aht-eyebrow{margin:0;font-size:0.75rem;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1d4ed8}' +
  '.aht-heading{margin:0.35rem 0 0;font-size:1.375rem;line-height:1.3;font-weight:700;color:#0f172a}' +
  '.aht-lead{margin:0.5rem 0 0;font-size:0.95rem;line-height:1.6;color:#334155}' +
  '.aht-grid{margin-top:1rem;display:grid;grid-template-columns:1fr;gap:0.75rem}' +
  '.aht-card{box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;min-height:44px;padding:0.875rem 1rem;border:1px solid #cbd5e1;border-radius:0.625rem;background:#ffffff;color:inherit;text-decoration:none;transition:border-color 150ms ease,box-shadow 150ms ease}' +
  '.aht-card:hover{border-color:#1d4ed8;box-shadow:0 1px 4px rgba(15,23,42,0.08)}' +
  '.aht-card-title{display:block;font-size:0.95rem;font-weight:700;line-height:1.35;color:#0f172a}' +
  '.aht-card-desc{display:block;margin-top:0.25rem;font-size:0.85rem;line-height:1.45;color:#475569}' +
  '.aht-card-link{display:inline-block;margin-top:0.5rem;font-size:0.85rem;font-weight:600;color:#1d4ed8}' +
  '.aht-footer{margin-top:1rem;display:flex;flex-wrap:wrap;align-items:center;gap:0.75rem 1rem}' +
  '.aht-primary{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0.625rem 1.25rem;border-radius:0.5rem;background:#0f172a;color:#ffffff;font-size:0.9rem;font-weight:700;text-decoration:none}' +
  '.aht-primary:hover{background:#1e293b}' +
  '.aht-note{margin:0;font-size:0.85rem;line-height:1.4;color:#475569}' +
  '@media(min-width:768px){.aht-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}' +
  '</style>';

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function titleCaseSlug(slug) {
  if (CITY_NAME_OVERRIDES.has(slug)) return CITY_NAME_OVERRIDES.get(slug);
  return slug.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

function taggedHref(pathname, extraQuery = '') {
  return `https://appraisily.com${pathname}?${UTM_QUERY}${extraQuery}`;
}

function serviceCard({ pathname, title, description, ctaLabel, ctaKind }) {
  const href = taggedHref(pathname);
  return (
    `<a class="aht-card" href="${href}" data-gtm-event="directory_cta" data-cta-kind="${ctaKind}" data-gtm-placement="high_ticket_location_cta">` +
    '<span>' +
    `<span class="aht-card-title">${title}</span>` +
    `<span class="aht-card-desc">${description}</span>` +
    '</span>' +
    `<span class="aht-card-link">${ctaLabel} &rarr;</span>` +
    '</a>'
  );
}

export function buildHighTicketBlock(cityName) {
  const city = escapeHtml(cityName);
  const startHref = taggedHref('/start', '&amp;service=regular');
  return (
    `<section ${MARKER} aria-labelledby="high-ticket-cta-heading" class="aht-cta">` +
    SCOPED_STYLE +
    '<p class="aht-eyebrow">Appraisily Online Written Appraisal</p>' +
    `<h2 id="high-ticket-cta-heading" class="aht-heading">Need a signed written appraisal in ${city}?</h2>` +
    `<p class="aht-lead">Order an online written appraisal from clear photos for charitable donations, estate and probate planning, divorce property division, or scheduled collection insurance &mdash; delivered within 24 hours of receiving your photos.</p>` +
    '<div class="aht-grid">' +
    serviceCard({
      pathname: '/donation',
      title: 'Charitable Donation',
      description: 'Fair-market-value written reports for IRS Form 8283 charitable gifts.',
      ctaLabel: 'Explore donation appraisals',
      ctaKind: 'donation',
    }) +
    serviceCard({
      pathname: '/estate',
      title: 'Estate, Probate &amp; Divorce',
      description: 'Date-of-death valuations, probate inventories, and neutral equitable distribution reports.',
      ctaLabel: 'Explore estate appraisals',
      ctaKind: 'estate',
    }) +
    serviceCard({
      pathname: '/collection-insurance',
      title: 'Collection Insurance',
      description: 'Replacement-value documentation for scheduled fine art, antiques, and collections.',
      ctaLabel: 'Explore collection insurance',
      ctaKind: 'collection_insurance',
    }) +
    '</div>' +
    '<div class="aht-footer">' +
    `<a class="aht-primary" href="${startHref}" rel="nofollow" data-gtm-event="directory_cta" data-cta-kind="signed_report" data-gtm-placement="high_ticket_location_cta">Start an Online Written Appraisal</a>` +
    `<p class="aht-note">No home visit required &mdash; upload photos online from ${city}.</p>` +
    '</div>' +
    '</section>\n      '
  );
}

export function stripHighTicketBlock(html) {
  BLOCK_RE.lastIndex = 0;
  return html.replace(BLOCK_RE, '');
}

export function injectCityHtml(html, citySlug) {
  const stripped = stripHighTicketBlock(html);
  const block = buildHighTicketBlock(titleCaseSlug(citySlug));
  for (const anchorRe of ANCHOR_RES) {
    if (anchorRe.test(stripped)) {
      return stripped.replace(anchorRe, `${block}$&`);
    }
  }
  return null;
}

function parseArgs(argv) {
  const options = { publicDir: path.resolve(process.cwd(), 'public_site'), write: false, check: false };
  const args = [...argv];
  while (args.length) {
    const [flag, inline] = String(args.shift() || '').split('=');
    const value = () => inline ?? args.shift();
    if (flag === '--public-dir') options.publicDir = path.resolve(process.cwd(), String(value() || ''));
    else if (flag === '--write') options.write = true;
    else if (flag === '--dry-run') options.write = false;
    else if (flag === '--check') options.check = true;
    else throw new Error(`Unknown flag ${flag}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const locationRoot = path.join(options.publicDir, 'location');
  const entries = (await fs.readdir(locationRoot, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  let changed = 0;
  let skippedNoAnchor = 0;
  let total = 0;
  const missing = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const filePath = path.join(locationRoot, entry.name, 'index.html');
    let html;
    try {
      html = await fs.readFile(filePath, 'utf8');
    } catch {
      continue;
    }
    total += 1;
    const nextHtml = injectCityHtml(html, entry.name);
    if (nextHtml == null) {
      skippedNoAnchor += 1;
      missing.push(entry.name);
      continue;
    }
    if (nextHtml !== html) {
      changed += 1;
      if (options.write) await fs.writeFile(filePath, nextHtml);
    }
  }

  console.log(JSON.stringify({
    action: options.write ? 'location-high-ticket-cta-applied' : 'location-high-ticket-cta-planned',
    publicDir: options.publicDir,
    pages: total,
    changedFiles: changed,
    skippedNoAnchor,
    ...(missing.length ? { pagesWithoutAnchor: missing } : {}),
  }, null, 2));

  if (options.check && changed > 0) {
    console.error(`[location-high-ticket-cta] ${changed} page(s) are missing or out of sync with the high-ticket CTA; run --write.`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
