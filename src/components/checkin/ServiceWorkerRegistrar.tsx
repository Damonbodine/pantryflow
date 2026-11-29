"use client";

import { useEffect } from "react";

/**
 * Registers the check-in service worker, scoped to /check-in only, so the
 * rest of the app keeps its normal network behavior. Production builds only:
 * in development it would cache hot-reload bundles.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof window === "undefined" || !("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register("/check-in-sw.js", { scope: "/check-in" }).catch(() => {
      // Offline support is a bonus; check-in works without it.
    });
  }, []);
  return null;
}
