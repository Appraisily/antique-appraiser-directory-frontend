(function installAppraisilyDirectoryTelemetry(window, document) {
  'use strict';

  if (window.__appraisilyDirectoryTelemetryV1) return;
  window.__appraisilyDirectoryTelemetryV1 = true;

  var CONTROL_PLANE = 'https://appraisily.com/api/public/analytics/collect';
  var GTM_ID = 'GTM-PSLHDGM';
  var ANONYMOUS_ID_KEY = 'appraisily_analytics_anonymous_id';
  var SESSION_ID_KEY = 'appraisily_analytics_session_id';
  var QA_MARKER_KEY = 'appraisily_qa_marker';
  var QA_FAMILIES = {
    qa: 'qa',
    synthetic_browser: 'qa',
    customer_qa: 'qa',
    browser_automation: 'browser_automation',
    agent: 'agent',
    canary: 'monitoring',
    smoke: 'monitoring',
    monitoring: 'monitoring',
    staff: 'staff'
  };
  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
  var CLICK_ID_KEYS = ['gclid', 'gbraid', 'wbraid', 'msclkid'];
  var originalFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  var originalSendBeacon = window.navigator && typeof window.navigator.sendBeacon === 'function' ? window.navigator.sendBeacon.bind(window.navigator) : null;
  var originalInsertBefore = window.Node && window.Node.prototype.insertBefore;
  var originalAppendChild = window.Node && window.Node.prototype.appendChild;
  var recentFirstPartyEvents = Object.create(null);
  var arrivalPaths = Object.create(null);
  var googlePageViewPaths = Object.create(null);
  var gtmSystemStarted = false;
  var gtmScriptInserted = false;

  function bounded(value, limit) {
    if (typeof value !== 'string') return undefined;
    value = value.trim();
    return value ? value.slice(0, limit) : undefined;
  }

  function canonicalPath(value) {
    try {
      var path = new URL(value || window.location.pathname || '/', window.location.origin).pathname || '/';
      path = path.replace(/\/{2,}/g, '/');
      return (path.charAt(0) === '/' ? path : '/' + path).slice(0, 512);
    } catch (_error) {
      return '/';
    }
  }

  function canonicalExternalUrl(value) {
    try {
      var parsed = new URL(value);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
      return (parsed.origin + canonicalPath(parsed.pathname)).slice(0, 1024);
    } catch (_error) {
      return undefined;
    }
  }

  function readCookie(name) {
    try {
      var prefix = encodeURIComponent(name) + '=';
      var parts = String(document.cookie || '').split(';');
      for (var index = 0; index < parts.length; index += 1) {
        var part = parts[index].trim();
        if (part.indexOf(prefix) === 0) return bounded(decodeURIComponent(part.slice(prefix.length)), 128);
      }
    } catch (_error) {
      // Storage failures must not break the directory.
    }
    return undefined;
  }

  function writeSharedId(value) {
    try {
      window.localStorage.setItem(ANONYMOUS_ID_KEY, value);
    } catch (_error) {
      // Ignore blocked storage.
    }
    try {
      document.cookie = encodeURIComponent(ANONYMOUS_ID_KEY) + '=' + encodeURIComponent(value) +
        '; Max-Age=34128000; Path=/; Domain=.appraisily.com; SameSite=Lax; Secure';
    } catch (_error) {
      // Ignore blocked cookies.
    }
  }

  function isOpaqueId(value) {
    if (typeof value !== 'string') return false;
    var trimmed = value.trim();
    if (trimmed.length < 8 || trimmed.length > 80 || trimmed.indexOf('@') >= 0) return false;
    return /^[A-Za-z0-9._:-]+$/.test(trimmed);
  }

  function isAdoptableJourney(value) {
    if (!isOpaqueId(value) || value.trim().length < 16) return false;
    return /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|anon_[A-Za-z0-9._-]{8,64})$/i.test(value.trim());
  }

  function getJourneyId() {
    var shared;
    try {
      var fromQuery = new URLSearchParams(window.location.search || '').get('journey_id');
      if (isAdoptableJourney(fromQuery)) shared = fromQuery.trim();
    } catch (_error) {
      // Ignore malformed query strings.
    }
    if (!shared) {
      var cookieVal = readCookie(ANONYMOUS_ID_KEY);
      if (isOpaqueId(cookieVal)) shared = cookieVal;
    }
    if (!shared) {
      try {
        var localVal = bounded(window.localStorage.getItem(ANONYMOUS_ID_KEY), 128);
        if (isOpaqueId(localVal)) shared = localVal;
      } catch (_error) {
        // Ignore blocked storage.
      }
    }
    if (!shared) {
      shared = window.crypto && typeof window.crypto.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : 'anon_' + Date.now() + '_' + Math.random().toString(16).slice(2);
    }
    writeSharedId(shared);
    return shared;
  }

  var cachedSessionId;
  function writeSharedSessionId(value) {
    try {
      window.sessionStorage.setItem(SESSION_ID_KEY, value);
    } catch (_error) {}
    try {
      document.cookie = encodeURIComponent(SESSION_ID_KEY) + '=' + encodeURIComponent(value) +
        '; Max-Age=1800; Path=/; Domain=.appraisily.com; SameSite=Lax; Secure';
    } catch (_error) {}
  }

  function getSessionId() {
    var s = readCookie(SESSION_ID_KEY);
    if (!isOpaqueId(s)) {
      try {
        s = bounded(window.sessionStorage.getItem(SESSION_ID_KEY), 80);
      } catch (_error) {}
    }
    if (!isOpaqueId(s)) s = cachedSessionId;
    if (!isOpaqueId(s)) {
      s = window.crypto && typeof window.crypto.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : 'sess_' + Date.now() + '_' + Math.random().toString(16).slice(2);
    }
    cachedSessionId = s;
    writeSharedSessionId(s);
    return s;
  }

  function getGaClientId() {
    var raw = readCookie('_ga');
    if (!raw) return undefined;
    var parts = String(raw).split('.');
    if (parts.length < 4) return undefined;
    var cid = (parts[2] + '.' + parts[3]).trim();
    return cid && cid.indexOf('@') < 0 ? bounded(cid, 80) : undefined;
  }

  function getSyntheticContext() {
    var marker;
    try {
      var params = new URLSearchParams(window.location.search || '');
      var explicit = String(params.get('appraisily_synthetic') || '').trim().toLowerCase();
      if (QA_FAMILIES[explicit]) marker = explicit;
      else if (params.get('appraisily_qa') === '1') marker = 'synthetic_browser';
      if (marker) window.sessionStorage.setItem(QA_MARKER_KEY, marker);
      else {
        var stored = String(window.sessionStorage.getItem(QA_MARKER_KEY) || '').trim().toLowerCase();
        if (QA_FAMILIES[stored]) marker = stored;
      }
    } catch (_error) {
      // The explicit URL marker still works when session storage is unavailable.
    }
    return marker ? { marker: marker, family: QA_FAMILIES[marker] } : {};
  }

  function isLikelyBot() {
    try {
      var userAgent = String(window.navigator && window.navigator.userAgent || '');
      if (window.navigator && window.navigator.webdriver) return true;
      return /HeadlessChrome|PhantomJS|Playwright|Puppeteer|bot|crawler|spider|slurp|googlebot|adsbot-google|mediapartners-google|google-inspectiontool|storebot-google|bingbot|bingpreview|applebot|duckduckbot|yandexbot|baiduspider|facebookexternalhit|twitterbot|linkedinbot/i.test(userAgent);
    } catch (_error) {
      return false;
    }
  }

  function surfaceContract() {
    var art = window.location.hostname.indexOf('art-appraisers-directory.') === 0;
    return art
      ? { app: 'art_appraiser_directory_frontend', surface: 'art_appraisers_directory' }
      : { app: 'antique_appraiser_directory_frontend', surface: 'antique_appraiser_directory' };
  }

  function pageContext(path) {
    var parts = path.split('/').filter(Boolean);
    var first = parts[0];
    var second = bounded(parts[1], 128);
    if (!first) return { page_type: 'home', page_category: 'directory_home' };
    if (first === 'location') return { page_type: 'location', page_category: 'directory_city', city_slug: second };
    if (first === 'appraiser') return { page_type: 'appraiser', page_category: 'directory_profile', appraiser_slug: second };
    return { page_type: 'content', page_category: 'marketing' };
  }

  var synthetic = getSyntheticContext();
  var crawlerTraffic = !synthetic.marker && isLikelyBot();
  var vendorExcluded = Boolean(synthetic.marker) || crawlerTraffic;
  var journeyId = crawlerTraffic ? '' : getJourneyId();
  var sessionId = crawlerTraffic ? '' : getSessionId();
  var clarityIdentified = false;

  function ensureClarityQueue() {
    if (typeof window.clarity === 'function') return;
    var clarity = function () { clarity.q.push(arguments); };
    clarity.q = [];
    window.clarity = clarity;
  }

  function tagClarityOpaque(pageCategory) {
    if (vendorExcluded || clarityIdentified || !isAdoptableJourney(journeyId)) return;
    if (typeof window.clarity !== 'function') return;
    try {
      clarityIdentified = true;
      var safeSess = isOpaqueId(sessionId) ? sessionId : undefined;
      var safePage = isOpaqueId(pageCategory) ? pageCategory : undefined;
      window.clarity('identify', journeyId, safeSess, safePage);
      window.clarity('set', 'surface', surfaceContract().surface);
    } catch (_error) {}
  }

  function acquisitionContext() {
    var result = {};
    try {
      var params = new URLSearchParams(window.location.search || '');
      UTM_KEYS.concat(CLICK_ID_KEYS).forEach(function addAcquisition(key) {
        var value = bounded(params.get(key), CLICK_ID_KEYS.indexOf(key) >= 0 ? 128 : 200);
        if (value) result[key] = value;
      });
    } catch (_error) {
      // Ignore malformed query strings.
    }
    result.landing_page = (window.location.origin + canonicalPath(window.location.pathname)).slice(0, 1024);
    var referrer = canonicalExternalUrl(document.referrer);
    if (referrer) result.referrer = referrer;
    if (synthetic.marker) {
      result.synthetic = synthetic.marker;
      result.synthetic_family = synthetic.family;
    }
    return result;
  }

  function noOpResponse() {
    return Promise.resolve({
      ok: true,
      status: 204,
      text: function text() { return Promise.resolve(''); },
      json: function json() { return Promise.resolve({}); }
    });
  }

  function eventKey(event, path) {
    return event + '|' + path;
  }

  function rememberRecent(event, path) {
    if (!event) return false;
    var key = eventKey(event, path);
    var recentAt = recentFirstPartyEvents[key];
    if (recentAt && Date.now() - recentAt < 1500) return false;
    recentFirstPartyEvents[key] = Date.now();
    return true;
  }

  function sendFirstParty(event, params, markRecent, preferBeacon) {
    if (crawlerTraffic || (!originalFetch && !originalSendBeacon) || !event) return;
    var path = canonicalPath(params && params.page_path || window.location.pathname);
    if (markRecent) {
      var specific = bounded(params && params.cta_kind, 128)
        || bounded(params && params.destination, 200)
        || bounded(params && params.placement, 128);
      if (!rememberRecent(event, specific ? path + '|' + specific : path)) return;
      recentFirstPartyEvents[eventKey(event, path)] = Date.now();
    }
    var contract = surfaceContract();
    var context = pageContext(path);
    var cleanParams = Object.assign({}, params || {});
    delete cleanParams.event;
    delete cleanParams.page_location;
    delete cleanParams.page_title;
    cleanParams.page_path = path;
    cleanParams.journey_id = journeyId;
    if (synthetic.marker) {
      cleanParams.qa_marker = synthetic.marker;
      cleanParams.is_synthetic = true;
      cleanParams.synthetic_family = synthetic.family;
    }
    var envelope = {
      event: event,
      occurred_at: new Date().toISOString(),
      routing_version: 'control-plane-v1',
      source: {
        app: contract.app,
        surface: contract.surface,
        page_path: path,
        page_key: context.page_category
      },
      identity: Object.assign(
        { anonymous_id: journeyId },
        sessionId ? { session_id: sessionId } : {},
        getGaClientId() ? { ga_client_id: getGaClientId() } : {}
      ),
      traffic: acquisitionContext(),
      payload: Object.assign({
        page_location: window.location.origin + path,
        page_title: bounded(document.title, 200),
        page_path: path,
        page_type: context.page_type,
        page_category: context.page_category
      }, context.city_slug ? { city_slug: context.city_slug } : {},
      context.appraiser_slug ? { appraiser_slug: context.appraiser_slug } : {}, cleanParams)
    };
    tagClarityOpaque(context.page_category);
    var serialized = JSON.stringify(envelope);
    if (preferBeacon && originalSendBeacon) {
      try {
        var beaconBody = typeof window.Blob === 'function'
          ? new window.Blob([serialized], { type: 'application/json' })
          : serialized;
        if (originalSendBeacon(CONTROL_PLANE, beaconBody)) return;
      } catch (_error) {
        // Fall back to keepalive fetch.
      }
    }
    if (!originalFetch) return;
    try {
      originalFetch(CONTROL_PLANE, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: serialized
      }).catch(function ignoreCollectionFailure() {});
    } catch (_error) {
      // Telemetry must never interrupt navigation.
    }
  }

  function recordArrival(path) {
    path = canonicalPath(path);
    if (arrivalPaths[path]) return;
    arrivalPaths[path] = true;
    sendFirstParty('surface_arrived', {
      page_path: path,
      arrival_owner: 'directory_static_bootstrap'
    }, false);
  }

  function readDomAttr(node, name) {
    if (!node || typeof node.getAttribute !== 'function') return undefined;
    try {
      return bounded(node.getAttribute(name), 1024);
    } catch (_error) {
      return undefined;
    }
  }

  function closestDirectoryCta(node) {
    var current = node;
    while (current && current !== document) {
      if (readDomAttr(current, 'data-gtm-event') === 'directory_cta') return current;
      current = current.parentNode || current.parentElement;
    }
    return null;
  }

  function directoryCtaClickParams(link) {
    var params = { click_owner: 'directory_static_bootstrap' };
    var kind = bounded(readDomAttr(link, 'data-cta-kind'), 128);
    var placement = bounded(readDomAttr(link, 'data-gtm-placement'), 128);
    var campaign = bounded(readDomAttr(link, 'data-gtm-campaign'), 200);
    var gtmCta = bounded(readDomAttr(link, 'data-gtm-cta'), 128);
    var href = readDomAttr(link, 'href');
    if (kind) params.cta_kind = kind;
    if (placement) params.placement = placement;
    if (campaign) params.campaign = campaign;
    if (gtmCta) params.gtm_cta = gtmCta;
    if (href) params.destination = href;
    return params;
  }

  function ensureNoFollow(link, target) {
    if (!link || typeof link.getAttribute !== 'function' || typeof link.setAttribute !== 'function') return;
    var path = String(target && target.pathname || '');
    if (!/^\/(?:start|insurance|screener|inherited-objects|qualified-appraisals|sample-reports|contact)(?:\/|$)/i.test(path)) return;
    var current = String(link.getAttribute('rel') || '').trim();
    var tokens = current ? current.split(/\s+/).filter(Boolean) : [];
    var lower = tokens.map(function (t) { return t.toLowerCase(); });
    if (lower.indexOf('nofollow') < 0) {
      tokens.push('nofollow');
      link.setAttribute('rel', tokens.join(' '));
    }
  }

  function stampHandoff(link) {
    try {
      var target = new URL(readDomAttr(link, 'href'), window.location.origin);
      if (target.protocol !== 'https:' ||
          ['appraisily.com', 'www.appraisily.com', 'articles.appraisily.com'].indexOf(target.hostname.toLowerCase()) < 0) return;
      ensureNoFollow(link, target);
      if (crawlerTraffic) return;
      var kind = surfaceContract().app === 'art_appraiser_directory_frontend' ? 'art_directory' : 'antique_directory';
      if (target.searchParams.get('utm_source') === 'directory') target.searchParams.set('utm_source', kind);
      target.searchParams.set('seo_site', kind);
      target.searchParams.set('ref_path', canonicalPath(window.location.pathname));
      target.searchParams.set('journey_id', journeyId);
      if (synthetic.marker) target.searchParams.set('appraisily_synthetic', synthetic.marker);
      if (readDomAttr(link, 'href') !== target.toString()) link.setAttribute('href', target.toString());
    } catch (_error) {
      // Leave unrelated links and unsupported DOM nodes intact.
    }
  }

  // Stamp all owned handoffs, including older unannotated links and new-tab clicks.
  function stampHandoffs() {
    if (typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('a[href]').forEach(stampHandoff);
  }
  stampHandoffs();
  if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', stampHandoffs, { once: true });
  }
  // Legacy page patches replace links after DOM ready. Keep their owned handoffs
  // tagged too; the equality check above makes our own mutations idempotent.
  if (!crawlerTraffic && window.MutationObserver) {
    new window.MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type === 'attributes' && mutation.target.tagName === 'A') stampHandoff(mutation.target);
        else Array.prototype.forEach.call(mutation.addedNodes || [], function (node) {
          if (node.nodeType !== 1) return;
          if (node.tagName === 'A') stampHandoff(node);
          if (typeof node.querySelectorAll === 'function') node.querySelectorAll('a[href]').forEach(stampHandoff);
        });
      });
    }).observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  }

  function closestAnchor(node) {
    var current = node;
    while (current && current !== document) {
      if (String(current.tagName || '').toUpperCase() === 'A' && readDomAttr(current, 'href')) return current;
      current = current.parentNode || current.parentElement;
    }
    return null;
  }

  function onDirectoryCtaClick(event) {
    try {
      if (!event || (typeof event.button === 'number' && event.button !== 0)) return;
      var anyAnchor = closestAnchor(event.target);
      if (anyAnchor) stampHandoff(anyAnchor);
      var link = closestDirectoryCta(event.target);
      if (!link) return;
      stampHandoff(link);
      sendFirstParty('directory_cta', directoryCtaClickParams(link), true, true);
    } catch (_error) {
      // Click telemetry must never interrupt navigation.
    }
  }

  if (typeof document.addEventListener === 'function') {
    document.addEventListener('click', onDirectoryCtaClick, true);
  }

  function vendorKind(value) {
    try {
      var host = new URL(String(value), window.location.origin).hostname.toLowerCase();
      if (host === 'posthog.com' || host.endsWith('.posthog.com')) return 'posthog';
      if (host === 'clarity.ms' || host.endsWith('.clarity.ms')) return 'clarity';
      if (host.indexOf('googletagmanager.com') >= 0 || host.indexOf('google-analytics.com') >= 0 ||
          host.indexOf('googleadservices.com') >= 0 || host.indexOf('doubleclick.net') >= 0) return 'google';
    } catch (_error) {
      // Not a URL we own or need to filter.
    }
    return undefined;
  }

  function shouldBlockVendor(value) {
    var kind = vendorKind(value);
    return kind === 'posthog' || (vendorExcluded && Boolean(kind));
  }

  if (originalFetch) {
    window.fetch = function governedDirectoryFetch(input, init) {
      var url = typeof input === 'string' ? input : input && input.url;
      if (shouldBlockVendor(url)) return noOpResponse();
      if (url && new URL(String(url), window.location.origin).toString().indexOf(CONTROL_PLANE) === 0) {
        try {
          var body = init && typeof init.body === 'string' ? JSON.parse(init.body) : null;
          var event = body && bounded(body.event, 100);
          var path = canonicalPath(body && body.source && body.source.page_path || window.location.pathname);
          if (event === 'page_view') return noOpResponse();
          var recentAt = event && recentFirstPartyEvents[eventKey(event, path)];
          if (recentAt && Date.now() - recentAt < 1500) return noOpResponse();
        } catch (_error) {
          // Preserve unrecognized first-party collector requests.
        }
      }
      return originalFetch(input, init);
    };
  }

  if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    var xhrOpen = window.XMLHttpRequest.prototype.open;
    var xhrSend = window.XMLHttpRequest.prototype.send;
    window.XMLHttpRequest.prototype.open = function governedXhrOpen(method, url) {
      this.__appraisilyVendorBlocked = shouldBlockVendor(url);
      if (this.__appraisilyVendorBlocked) return undefined;
      return xhrOpen.apply(this, arguments);
    };
    window.XMLHttpRequest.prototype.send = function governedXhrSend() {
      if (this.__appraisilyVendorBlocked) return undefined;
      return xhrSend.apply(this, arguments);
    };
  }

  if (originalSendBeacon) {
    window.navigator.sendBeacon = function governedSendBeacon(url, data) {
      if (shouldBlockVendor(url)) return true;
      return originalSendBeacon(url, data);
    };
  }

  function isBlockedScript(node) {
    if (!node || String(node.tagName || '').toUpperCase() !== 'SCRIPT') return false;
    var kind = vendorKind(node.src || '');
    if (kind === 'posthog') return true;
    if (kind === 'google') return vendorExcluded || gtmScriptInserted;
    if (kind === 'clarity') return vendorExcluded;
    return false;
  }

  if (originalInsertBefore) {
    window.Node.prototype.insertBefore = function governedInsertBefore(node, reference) {
      if (isBlockedScript(node)) return node;
      return originalInsertBefore.call(this, node, reference);
    };
  }
  if (originalAppendChild) {
    window.Node.prototype.appendChild = function governedAppendChild(node) {
      if (isBlockedScript(node)) return node;
      return originalAppendChild.call(this, node);
    };
  }

  var layer = Array.isArray(window.dataLayer) ? window.dataLayer : [];
  var nativePush = Array.prototype.push;
  layer.push = function governedDataLayerPush() {
    for (var index = 0; index < arguments.length; index += 1) {
      var entry = arguments[index];
      var event = entry && typeof entry.event === 'string' ? entry.event.trim() : '';
      if (event === 'page_view') {
        var path = canonicalPath(entry.page_path || entry.page_location || window.location.pathname);
        recordArrival(path);
        if (vendorExcluded || googlePageViewPaths[path]) continue;
        googlePageViewPaths[path] = true;
        var context = pageContext(path);
        nativePush.call(layer, Object.assign({
          event: 'page_view',
          page_location: window.location.origin + path,
          page_path: path,
          page_title: bounded(entry.page_title || document.title, 200),
          page_type: context.page_type,
          page_category: context.page_category
        }, context.city_slug ? { city_slug: context.city_slug } : {},
        context.appraiser_slug ? { appraiser_slug: context.appraiser_slug } : {}));
      } else if (event === 'gtm.js') {
        if (!vendorExcluded && !gtmSystemStarted) {
          gtmSystemStarted = true;
          nativePush.call(layer, entry);
        }
      } else if (event && event.indexOf('gtm.') !== 0) {
        var eventParams = Object.assign({}, entry);
        delete eventParams.event;
        sendFirstParty(event, eventParams, true);
      } else if (!vendorExcluded) {
        nativePush.call(layer, entry);
      }
    }
    return layer.length;
  };
  window.dataLayer = layer;

  layer.push({
    event: 'page_view',
    page_path: canonicalPath(window.location.pathname),
    page_title: document.title
  });

  if (!vendorExcluded && originalInsertBefore) {
    ensureClarityQueue();
    tagClarityOpaque(pageContext(canonicalPath(window.location.pathname)).page_category);
    var firstScript = document.getElementsByTagName('script')[0];
    var gtmScript = document.createElement('script');
    gtmScript.async = true;
    gtmScript.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(GTM_ID);
    gtmScript.setAttribute('data-appraisily-telemetry-owner', 'directory-static-bootstrap');
    layer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    gtmScriptInserted = true;
    if (firstScript && firstScript.parentNode) originalInsertBefore.call(firstScript.parentNode, gtmScript, firstScript);
    else if (document.head && originalAppendChild) originalAppendChild.call(document.head, gtmScript);
  }
})(window, document);
