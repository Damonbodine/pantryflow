/*
 * PantryFlow check-in service worker. Hand-written, no build step.
 *
 * Registered only from the check-in pages, with scope /check-in, so the rest
 * of the app is untouched. It keeps the check-in page shell and its static
 * bundles available offline. It never caches API traffic (Convex, Clerk) or
 * any cross-origin request, so no client data is stored here: visits made
 * offline live in the page's own queue until they sync.
 *
 * Signing out clears these caches (see src/lib/checkin/device.ts).
 */

const VERSION = "v1";
const PREFIX = "pantryflow-checkin-";
const PAGES = `${PREFIX}pages-${VERSION}`;
const STATIC = `${PREFIX}static-${VERSION}`;
const SHELL_URL = "/check-in";
const NETWORK_TIMEOUT_MS = 4000;
const MAX_STATIC_ENTRIES = 200;
const MAX_PAGE_ENTRIES = 20;

const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · PantryFlow</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#15181f;color:#e9ebef;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}a{color:#4ec27a}</style></head>
<body><div><h1 style="font-size:22px">You're offline</h1><p>This check-in screen hasn't been opened on this device yet.<br>Open it once while online and it will keep working when the wifi drops.</p><p><a href="/check-in">Try again</a></p></div></body></html>`;

function isCacheable(response) {
  return response && response.ok && response.type === "basic" && !response.redirected;
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) {
    await cache.delete(keys[i]);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(PAGES);
        const response = await fetch(SHELL_URL, { credentials: "same-origin", cache: "no-store" });
        // Signed-out visitors get redirected to sign-in; don't keep that.
        if (isCacheable(response)) await cache.put(SHELL_URL, response);
      } catch (_) {
        // Offline at install time: the page is cached on first online visit.
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith(PREFIX) && n !== PAGES && n !== STATIC).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function networkFirstPage(request) {
  const url = new URL(request.url);
  const cache = await caches.open(PAGES);
  try {
    const response = await Promise.race([fetch(request), timeout(NETWORK_TIMEOUT_MS)]);
    if (isCacheable(response)) {
      await cache.put(url.pathname, response.clone());
      trim(PAGES, MAX_PAGE_ENTRIES);
    }
    return response;
  } catch (_) {
    const cached = (await cache.match(url.pathname)) || (await cache.match(SHELL_URL));
    if (cached) return cached;
    return new Response(OFFLINE_HTML, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(STATIC);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheable(response)) {
    await cache.put(request, response.clone());
    trim(STATIC, MAX_STATIC_ENTRIES);
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (isCacheable(response)) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Only this site's own files. Convex, Clerk and everything else go
  // straight to the network and are never cached.
  if (url.origin !== self.location.origin) return;
  // React Server Component payloads change per request; let them through.
  if (request.headers.get("RSC") || url.searchParams.has("_rsc")) return;

  if (request.mode === "navigate") {
    if (url.pathname === "/check-in" || url.pathname.startsWith("/check-in/")) {
      event.respondWith(networkFirstPage(request));
    }
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirstStatic(request));
    return;
  }
  if (url.pathname === "/manifest.webmanifest" || url.pathname.startsWith("/icons/") || url.pathname === "/favicon.ico") {
    event.respondWith(staleWhileRevalidate(request));
  }
});
