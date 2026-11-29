"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  CHANGE_EVENT,
  QUEUE_KEY,
  enqueueVisit,
  loadQueue,
  removeQueued,
  updateQueued,
  type OverrideRule,
  type QueuedVisit,
} from "@/lib/checkin/device";
import { errorCode, errorMessage } from "@/lib/checkin/rules";

export type SendOutcome =
  | { kind: "recorded"; recordId: string; clientId: string; clientCode: string | null; createdClient: boolean; needsReview: boolean }
  | { kind: "duplicate"; recordId: string; clientId: string }
  | { kind: "needs_override"; rules: OverrideRule[] }
  | { kind: "failed"; message: string }
  | { kind: "queued" };

const TIMEOUT = Symbol("timeout");
const SEND_TIMEOUT_MS = 12000;
const SYNC_INTERVAL_MS = 8000;
// Errors that mean "try again later" rather than "a person needs to look".
const TRANSIENT_CODES = new Set(["UNAUTHENTICATED"]);

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMEOUT), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** Drops undefined fields (Convex arguments can't carry them). */
function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(compact) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = compact(v);
    }
    return out as T;
  }
  return value;
}

/**
 * The device's visit queue. Every check-in is written here first, then sent;
 * it leaves the queue only once the server confirms it (or says it already
 * had it). Pending visits retry every few seconds while signed in and online.
 */
export function useVisitQueue(canSync: boolean) {
  const recordVisit = useMutation(api.checkIn.recordVisit);
  const [queue, setQueue] = useState<QueuedVisit[]>([]);
  const [syncing, setSyncing] = useState(false);
  const inflight = useRef(new Set<string>());
  const flushing = useRef(false);

  useEffect(() => {
    const refresh = () => setQueue(loadQueue());
    const onStorage = (e: StorageEvent) => {
      if (e.key === QUEUE_KEY) refresh();
    };
    refresh();
    window.addEventListener(CHANGE_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const send = useCallback(
    async (item: QueuedVisit): Promise<SendOutcome> => {
      if (inflight.current.has(item.key)) return { kind: "queued" };
      inflight.current.add(item.key);
      try {
        const p = item.payload;
        const args = compact({
          idempotencyKey: item.key,
          distributionId: item.distributionId as Id<"distributions">,
          clientId: p.clientId as Id<"clients"> | undefined,
          clientCode: p.clientCode,
          newClient: p.newClient,
          children: p.children,
          adults: p.adults,
          seniors: p.seniors,
          weightLbs: p.weightLbs,
          overrideRules: p.overrideRules,
          overrideReason: p.overrideReason,
          tefap: p.tefap,
          updateHousehold: p.updateHousehold,
          recordedOffline: item.offline ? true : undefined,
          visitedAt: item.offline ? item.visitedAt : undefined,
        });
        const result = await withTimeout(recordVisit(args), SEND_TIMEOUT_MS);
        if (result === TIMEOUT) return { kind: "queued" };
        if (result.status === "needs_override") {
          updateQueued(item.key, { state: "needs_override", rules: result.rules });
          return { kind: "needs_override", rules: result.rules };
        }
        removeQueued(item.key);
        if (result.status === "duplicate") {
          return { kind: "duplicate", recordId: result.recordId, clientId: result.clientId };
        }
        return {
          kind: "recorded",
          recordId: result.recordId,
          clientId: result.clientId,
          clientCode: result.clientCode,
          createdClient: result.createdClient,
          needsReview: result.needsReview,
        };
      } catch (err) {
        const code = errorCode(err);
        if (code && TRANSIENT_CODES.has(code)) return { kind: "queued" };
        const attempts = item.attempts + 1;
        // Coded errors come from our own checks and won't fix themselves;
        // anything else gets a few more tries first.
        const permanent = code !== null || attempts >= 3;
        const message = errorMessage(err);
        updateQueued(item.key, permanent ? { state: "failed", error: message, attempts } : { attempts });
        return permanent ? { kind: "failed", message } : { kind: "queued" };
      } finally {
        inflight.current.delete(item.key);
      }
    },
    [recordVisit]
  );

  const flush = useCallback(async () => {
    if (!canSync || flushing.current) return;
    const pending = loadQueue().filter((q) => q.state === "pending");
    if (pending.length === 0) return;
    flushing.current = true;
    setSyncing(true);
    try {
      for (const item of pending) {
        await send(item);
      }
    } finally {
      flushing.current = false;
      setSyncing(false);
    }
  }, [canSync, send]);

  useEffect(() => {
    if (!canSync) return;
    void flush();
    const timer = window.setInterval(() => void flush(), SYNC_INTERVAL_MS);
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [canSync, flush]);

  /** Saves the visit on the device, then sends it right away if possible. */
  const submit = useCallback(
    async (item: QueuedVisit, online: boolean): Promise<SendOutcome> => {
      enqueueVisit(item);
      if (!online || !canSync) return { kind: "queued" };
      return await send(item);
    },
    [canSync, send]
  );

  const retry = useCallback(
    (key: string) => {
      updateQueued(key, { state: "pending", error: undefined, attempts: 0 });
      void flush();
    },
    [flush]
  );

  const discard = useCallback((key: string) => removeQueued(key), []);

  const resolveOverride = useCallback(
    async (key: string, reason: string, rules: OverrideRule[], online: boolean): Promise<SendOutcome> => {
      const item = loadQueue().find((q) => q.key === key);
      if (!item) return { kind: "failed", message: "That visit is no longer in the queue." };
      const updated: QueuedVisit = {
        ...item,
        state: "pending",
        error: undefined,
        payload: { ...item.payload, overrideReason: reason, overrideRules: rules },
      };
      return await submit(updated, online);
    },
    [submit]
  );

  return { queue, syncing, submit, flush, retry, discard, resolveOverride };
}
