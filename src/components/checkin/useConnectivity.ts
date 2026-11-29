"use client";

import { useEffect, useState } from "react";
import { useConvex } from "convex/react";

/**
 * True while the browser reports a network and the Convex connection is up
 * (or only briefly down). A flaky pantry wifi often keeps navigator.onLine
 * true while nothing gets through, so the socket state matters too.
 */
export function useConnectivity(): { online: boolean } {
  const convex = useConvex();
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const mountedAt = Date.now();
    let socketDownSince: number | null = null;

    const check = () => {
      const browserOnline = typeof navigator === "undefined" ? true : navigator.onLine;
      let socketUp = true;
      try {
        const client = convex as unknown as { connectionState?: () => { isWebSocketConnected?: boolean } };
        const state = typeof client.connectionState === "function" ? client.connectionState() : undefined;
        if (state && typeof state.isWebSocketConnected === "boolean") socketUp = state.isWebSocketConnected;
      } catch {
        socketUp = true;
      }
      const now = Date.now();
      if (socketUp) socketDownSince = null;
      else if (socketDownSince === null) socketDownSince = now;
      const socketOk = socketUp || now - (socketDownSince ?? now) < 5000 || now - mountedAt < 6000;
      setOnline(browserOnline && socketOk);
    };

    check();
    const timer = window.setInterval(check, 1500);
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, [convex]);

  return { online };
}
