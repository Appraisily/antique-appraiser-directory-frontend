/* eslint-disable @typescript-eslint/no-explicit-any */

import { getPosthogDistinctId } from '../lib/posthog';
import { getClickIdsFromRuntime } from './startAttribution';
import { getSyntheticContext, isSyntheticTelemetrySession } from './syntheticTraffic';

const isBrowser = typeof window !== 'undefined';
const CONTROL_PLANE_ENDPOINT = 'https://appraisily.com/api/public/analytics/collect';
const ANONYMOUS_ID_KEY = 'appraisily_analytics_anonymous_id';
const SESSION_ID_KEY = 'appraisily_analytics_session_id';
const SESSION_MAX_AGE_SECONDS = 60 * 30;
const ANON_MAX_AGE_SECONDS = 60 * 60 * 24 * 395;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
const APP_ID = 'antique_appraiser_directory_frontend';
const SURFACE_ID = 'antique_appraiser_directory';
const OUTBOUND_BEACON_EVENT_RE = /(?:_cta(?:_click)?|_bridge_click|outbound|handoff)$/i;

type DataLayerEvent = Record<string, any>;
type RuntimeEnv = Partial<Record<string, unknown>> & {
  ANALYTICS_CONTROL_PLANE_URL?: string;
  VITE_ANALYTICS_CONTROL_PLANE_URL?: string;
  PUBLIC_ANALYTICS_CONTROL_PLANE_URL?: string;
};

declare global {
  interface Window {
    __ENV__?: RuntimeEnv;
    dataLayer?: DataLayerEvent[];
    clarity?: ((...args: any[]) => void) & { q?: unknown[] };
    __appraisilyDirectoryOutboundHandoffInstalled?: boolean;
    __appraisilyDirectoryClarityIdentifiedKey?: string;
  }
}

let inMemoryAnonymousId: string | undefined;
let inMemorySessionId: string | undefined;

function firstNonEmpty(source: RuntimeEnv | undefined, keys: string[]): string | undefined {
  if (!source) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function sanitizeString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function isOpaqueIdentifier(value: string | undefined, minLen = 12, maxLen = 80): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen || trimmed.includes('@')) return false;
  return /^[A-Za-z0-9._:-]+$/.test(trimmed);
}

function isAdoptableJourneyId(value: string | undefined): value is string {
  if (!isOpaqueIdentifier(value, 16, 80)) return false;
  return /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|anon_[A-Za-z0-9._-]{8,64})$/i.test(
    value.trim()
  );
}

function isLikelySearchBot(): boolean {
  if (!isBrowser) return false;
  try {
    const ua = String(window.navigator?.userAgent || '');
    if (window.navigator?.webdriver) return true;
    return /HeadlessChrome|PhantomJS|Playwright|Puppeteer|bot|crawler|spider|slurp|googlebot|adsbot-google|mediapartners-google|google-inspectiontool|storebot-google|bingbot|bingpreview|applebot|duckduckbot|yandexbot|baiduspider|facebookexternalhit|twitterbot|linkedinbot/i.test(
      ua
    );
  } catch {
    return false;
  }
}

function readRuntimeEnv(): RuntimeEnv | undefined {
  if (!isBrowser) return undefined;
  return window.__ENV__;
}

function readCookie(name: string): string | undefined {
  if (!isBrowser) return undefined;
  try {
    const prefix = `${encodeURIComponent(name)}=`;
    const parts = String(document.cookie || '').split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length)).trim() || undefined;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

function writeCookie(name: string, value: string, maxAge = ANON_MAX_AGE_SECONDS) {
  if (!isBrowser) return;
  try {
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; Domain=.appraisily.com; SameSite=Lax; Secure`;
  } catch {
    // ignore
  }
}

export function getAnonymousId(): string | undefined {
  if (!isBrowser) return undefined;
  try {
    const queryJourney = new URLSearchParams(window.location.search || '').get('journey_id') || undefined;
    if (isAdoptableJourneyId(queryJourney)) {
      const adopted = queryJourney.trim();
      inMemoryAnonymousId = adopted;
      try {
        window.localStorage.setItem(ANONYMOUS_ID_KEY, adopted);
      } catch {
        // ignore
      }
      writeCookie(ANONYMOUS_ID_KEY, adopted, ANON_MAX_AGE_SECONDS);
      return adopted;
    }
  } catch {
    // ignore
  }

  const cookieValue = readCookie(ANONYMOUS_ID_KEY);
  if (cookieValue && isOpaqueIdentifier(cookieValue)) {
    inMemoryAnonymousId = cookieValue;
    try {
      window.localStorage.setItem(ANONYMOUS_ID_KEY, cookieValue);
    } catch {
      // ignore
    }
    return cookieValue;
  }

  try {
    const existing = window.localStorage.getItem(ANONYMOUS_ID_KEY);
    if (existing && isOpaqueIdentifier(existing)) {
      const normalized = existing.trim();
      inMemoryAnonymousId = normalized;
      writeCookie(ANONYMOUS_ID_KEY, normalized, ANON_MAX_AGE_SECONDS);
      return normalized;
    }
  } catch {
    // ignore
  }

  if (inMemoryAnonymousId) return inMemoryAnonymousId;

  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `anon_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  inMemoryAnonymousId = generated;
  try {
    window.localStorage.setItem(ANONYMOUS_ID_KEY, generated);
  } catch {
    // ignore
  }
  writeCookie(ANONYMOUS_ID_KEY, generated, ANON_MAX_AGE_SECONDS);
  return generated;
}

export function getSessionId(): string | undefined {
  if (!isBrowser) return undefined;
  const cookieSession = readCookie(SESSION_ID_KEY);
  if (cookieSession && isOpaqueIdentifier(cookieSession, 8, 80)) {
    inMemorySessionId = cookieSession;
    try {
      window.sessionStorage.setItem(SESSION_ID_KEY, cookieSession);
    } catch {
      // ignore
    }
    writeCookie(SESSION_ID_KEY, cookieSession, SESSION_MAX_AGE_SECONDS);
    return cookieSession;
  }

  try {
    const stored = window.sessionStorage.getItem(SESSION_ID_KEY);
    if (stored && isOpaqueIdentifier(stored, 8, 80)) {
      const normalized = stored.trim();
      inMemorySessionId = normalized;
      writeCookie(SESSION_ID_KEY, normalized, SESSION_MAX_AGE_SECONDS);
      return normalized;
    }
  } catch {
    // ignore
  }

  if (inMemorySessionId) {
    writeCookie(SESSION_ID_KEY, inMemorySessionId, SESSION_MAX_AGE_SECONDS);
    return inMemorySessionId;
  }

  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `sess_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  inMemorySessionId = generated;
  try {
    window.sessionStorage.setItem(SESSION_ID_KEY, generated);
  } catch {
    // ignore
  }
  writeCookie(SESSION_ID_KEY, generated, SESSION_MAX_AGE_SECONDS);
  return generated;
}

export function getGaClientId(): string | undefined {
  const raw = readCookie('_ga');
  if (!raw) return undefined;
  const parts = String(raw).split('.');
  if (parts.length < 4) return undefined;
  const clientId = `${parts[2]}.${parts[3]}`.trim();
  return clientId && !clientId.includes('@') ? clientId.slice(0, 80) : undefined;
}

export function syncOpaqueClarityIdentity(pageKey?: string) {
  if (!isBrowser || isSyntheticTelemetrySession() || isLikelySearchBot()) return;
  if (typeof window.clarity !== 'function') return;
  try {
    const anonymousId = getAnonymousId();
    if (!isAdoptableJourneyId(anonymousId)) return;
    const sessionId = getSessionId();
    const safeSession = isOpaqueIdentifier(sessionId, 8, 80) ? sessionId : undefined;
    const safePageKey = pageKey && isOpaqueIdentifier(pageKey, 2, 80) ? pageKey : undefined;
    const dedupKey = `${anonymousId}|${safeSession || ''}|${safePageKey || ''}`;
    if (window.__appraisilyDirectoryClarityIdentifiedKey === dedupKey) return;
    window.__appraisilyDirectoryClarityIdentifiedKey = dedupKey;
    window.clarity('identify', anonymousId, safeSession, safePageKey);
    window.clarity('set', 'surface', SURFACE_ID);
  } catch {
    // ignore
  }
}

export function decorateAppraisilyOutboundHref(rawHref: string): string {
  if (!isBrowser || !rawHref) return rawHref;
  if (!getSyntheticContext().marker && isLikelySearchBot()) return rawHref;
  try {
    const target = new URL(rawHref, window.location.origin);
    if (target.protocol !== 'https:') return rawHref;
    const host = target.hostname.toLowerCase();
    if (host !== 'appraisily.com' && host !== 'www.appraisily.com' && host !== 'articles.appraisily.com') {
      return rawHref;
    }
    const anonymousId = getAnonymousId();
    if (isAdoptableJourneyId(anonymousId) && !target.searchParams.get('journey_id')) {
      target.searchParams.set('journey_id', anonymousId);
    }
    return target.toString();
  } catch {
    return rawHref;
  }
}

function installOutboundJourneyHandoff() {
  if (!isBrowser || window.__appraisilyDirectoryOutboundHandoffInstalled) return;
  window.__appraisilyDirectoryOutboundHandoffInstalled = true;
  if (!getSyntheticContext().marker && isLikelySearchBot()) return;

  const stampAnchors = () => {
    try {
      document.querySelectorAll('a[href]').forEach((node) => {
        const href = node.getAttribute('href');
        if (!href) return;
        const decorated = decorateAppraisilyOutboundHref(href);
        if (decorated !== href) node.setAttribute('href', decorated);
      });
    } catch {
      // ignore
    }
  };

  stampAnchors();
  document.addEventListener(
    'click',
    (event) => {
      try {
        const target = event.target as Element | null;
        const anchor = target?.closest ? target.closest('a[href]') : null;
        if (!anchor) return;
        const href = anchor.getAttribute('href');
        if (!href) return;
        const decorated = decorateAppraisilyOutboundHref(href);
        if (decorated !== href) anchor.setAttribute('href', decorated);
      } catch {
        // ignore
      }
    },
    true
  );
}

function getControlPlaneEndpoint(): string {
  return (
    firstNonEmpty(readRuntimeEnv(), [
      'ANALYTICS_CONTROL_PLANE_URL',
      'VITE_ANALYTICS_CONTROL_PLANE_URL',
      'PUBLIC_ANALYTICS_CONTROL_PLANE_URL',
    ]) || CONTROL_PLANE_ENDPOINT
  );
}

function getPagePath(): string {
  if (!isBrowser) return '/';
  return window.location.pathname || '/';
}

function getTrafficContext(): Record<string, string> {
  if (!isBrowser) return {};

  const traffic: Record<string, string> = {};
  const params = new URLSearchParams(window.location.search || '');

  for (const key of UTM_KEYS) {
    const value = sanitizeString(params.get(key), 200);
    if (value) {
      traffic[key] = value;
    }
  }

  const clickIds = getClickIdsFromRuntime();
  for (const [key, value] of Object.entries(clickIds)) {
    const safeValue = sanitizeString(value, 128);
    if (safeValue) {
      traffic[key] = safeValue;
    }
  }

  const landingPage = sanitizeString(window.location.href, 4096);
  if (landingPage) {
    traffic.landing_page = landingPage;
  }

  const referrer = sanitizeString(document.referrer, 2048);
  if (referrer) {
    traffic.referrer = referrer;
  }

  return traffic;
}

function shouldPreferSendBeacon(event: string, params: Record<string, any>, explicitBeacon?: boolean): boolean {
  if (explicitBeacon) return true;
  if (OUTBOUND_BEACON_EVENT_RE.test(event)) return true;
  if (typeof params.destination === 'string' && params.destination.trim()) return true;
  return false;
}

function sendControlPlaneEvent(
  event: string,
  params: Record<string, any> = {},
  options: { preferBeacon?: boolean } = {}
) {
  if (!isBrowser || !event.trim()) {
    return;
  }

  installOutboundJourneyHandoff();
  const pageContext = derivePageContext(window.location.pathname || '/');
  const anonymousId = getAnonymousId();
  const sessionId = getSessionId();
  const gaClientId = getGaClientId();
  const posthogDistinctId = getPosthogDistinctId();
  const synthetic = getSyntheticContext();
  syncOpaqueClarityIdentity(pageContext.pageCategory);

  const payload = {
    event,
    occurred_at: new Date().toISOString(),
    routing_version: 'control-plane-v1',
    source: {
      app: APP_ID,
      surface: SURFACE_ID,
      page_path: getPagePath(),
      page_key: pageContext.pageCategory,
    },
    identity: {
      anonymous_id: anonymousId,
      ...(sessionId ? { session_id: sessionId } : {}),
      ...(gaClientId ? { ga_client_id: gaClientId } : {}),
      posthog_distinct_id: posthogDistinctId,
    },
    traffic: {
      ...getTrafficContext(),
      ...(synthetic.marker ? { synthetic: synthetic.marker, synthetic_family: synthetic.family } : {}),
    },
    payload: {
      page_location: new URL(getPagePath(), window.location.origin).toString(),
      page_title: document.title,
      page_path: getPagePath(),
      ...params,
      ...(synthetic.marker
        ? { qa_marker: synthetic.marker, is_synthetic: true, synthetic_family: synthetic.family }
        : {}),
    },
  };

  const endpoint = getControlPlaneEndpoint();
  const serialized = JSON.stringify(payload);

  if (shouldPreferSendBeacon(event, params, options.preferBeacon) && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const body = typeof Blob === 'function' ? new Blob([serialized], { type: 'application/json' }) : serialized;
      if (navigator.sendBeacon(endpoint, body)) {
        return;
      }
    } catch {
      // fall back to keepalive fetch
    }
  }

  try {
    void fetch(endpoint, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
      },
      body: serialized,
    }).catch(() => {});
  } catch {
    // ignore
  }
}

export function trackFirstPartyEvent(
  event: string,
  params: Record<string, any> = {},
  options: { preferBeacon?: boolean } = {}
) {
  sendControlPlaneEvent(event, params, options);
}

export function recordSurfaceArrival(params: Record<string, any> = {}) {
  const arrival = { ...params };
  delete arrival.event;
  delete arrival.page_location;
  delete arrival.page_title;
  sendControlPlaneEvent('surface_arrived', {
    ...arrival,
    arrival_owner: 'directory_route_analytics',
  });
}

export function pushToDataLayer(payload: DataLayerEvent) {
  if (!isBrowser) {
    return;
  }

  const eventName = typeof payload.event === 'string' ? payload.event.trim() : '';
  const rest = { ...payload };
  delete rest.event;
  if (eventName === 'page_view') {
    recordSurfaceArrival(rest);
  } else if (eventName) {
    sendControlPlaneEvent(eventName, rest);
  }

  if (isSyntheticTelemetrySession()) return;

  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push(payload);
}

/**
 * Record a named directory event first-party. Vendor copies are controlled by
 * the server routing contract, never by direct browser SDK calls.
 */
export function trackEvent(
  event: string,
  params: Record<string, any> = {},
  options: { preferBeacon?: boolean } = {}
) {
  const clickIds = getClickIdsFromRuntime();
  const enrichedParams = {
    ...params,
    source: 'antique_directory',
    ...(Object.keys(clickIds).length ? { click_ids: clickIds } : {}),
  };

  trackFirstPartyEvent(event, enrichedParams, options);
}

export function derivePageContext(pathname: string) {
  const [firstSegment, secondSegment] = pathname.split('/').filter(Boolean);

  if (!firstSegment) {
    return {
      pageType: 'home',
      pageCategory: 'directory_home' as const,
      citySlug: undefined,
      appraiserSlug: undefined,
    };
  }

  if (firstSegment === 'location') {
    return {
      pageType: 'location',
      pageCategory: 'directory_city' as const,
      citySlug: secondSegment,
      appraiserSlug: undefined,
    };
  }

  if (firstSegment === 'appraiser') {
    return {
      pageType: 'appraiser',
      pageCategory: 'directory_profile' as const,
      citySlug: undefined,
      appraiserSlug: secondSegment,
    };
  }

  return {
    pageType: 'content',
    pageCategory: 'marketing' as const,
    citySlug: undefined,
    appraiserSlug: undefined,
  };
}
