// Everything the check-in screen keeps on the device: the offline visit
// queue, the opt-in client lookup list, and the last session's settings.
//
// Privacy: the queue holds visits not yet saved to the server (client IDs,
// household counts, and for brand-new clients their name and phone) and is
// only removed once each visit syncs. The lookup list is opt-in per device,
// holds only name, ID, card code, household counts and last visit date for
// one location, expires after a pantry day, and is wiped on sign-out.

export const QUEUE_KEY = "pantryflow.checkin.queue.v1";
export const LOOKUP_KEY = "pantryflow.checkin.lookup.v1";
export const LOOKUP_ENABLED_KEY = "pantryflow.checkin.offlineLookup.v1";
export const SESSION_KEY = "pantryflow.checkin.session.v1";
export const CHANGE_EVENT = "pantryflow:checkin-device";
export const SW_CACHE_PREFIX = "pantryflow-checkin-";

export const LOOKUP_TTL_MS = 18 * 60 * 60 * 1000;

export type OverrideRule = "VisitFrequency" | "AlreadyCheckedIn" | "Ineligible";
export type TefapProgram = "SNAP" | "WIC" | "Medicaid" | "SSI" | "TANF" | "Other";
export type Language = "English" | "Spanish" | "Mandarin" | "Vietnamese" | "Arabic" | "French" | "Other";

export type VisitPayload = {
  clientId?: string;
  clientCode?: string;
  newClient?: { firstName: string; lastName: string; phone?: string; preferredLanguage?: Language };
  children: number;
  adults: number;
  seniors: number;
  weightLbs?: number;
  overrideRules?: OverrideRule[];
  overrideReason?: string;
  tefap?: { signedAt: number; incomeAtOrBelowThreshold: boolean; programs: TefapProgram[] };
  updateHousehold?: boolean;
};

export type QueuedVisit = {
  key: string;
  distributionId: string;
  /** Device time the visit happened. */
  visitedAt: number;
  /** Short label for the queue list, e.g. "Rosa H." (first name and initial only). */
  label: string;
  payload: VisitPayload;
  /** Made while the device was offline. */
  offline: boolean;
  state: "pending" | "failed" | "needs_override";
  error?: string;
  rules?: OverrideRule[];
  attempts: number;
};

export type LookupClient = {
  id: string;
  firstName: string;
  lastName: string;
  code: string | null;
  children: number;
  adults: number;
  seniors: number;
  lastVisitAt: number | null;
  frequencyDays: number;
};

export type LookupCache = {
  ownerId: string;
  distributionId: string;
  locationId: string;
  savedAt: number;
  clients: LookupClient[];
};

export type SavedSession = {
  ownerId: string;
  distributionId: string;
  name: string;
  locationName: string;
  visitFrequencyDays: number;
  canQuickAdd: boolean;
  defaultPoundsPerHousehold: number | null;
  households: number;
  individuals: number;
  savedAt: number;
};

function read<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked (private mode). The visit still goes to the
    // server when online; offline it can't be kept.
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: key }));
}

// ── Queue ──────────────────────────────────────────────────────────────

export function loadQueue(): QueuedVisit[] {
  const items = read<QueuedVisit[]>(QUEUE_KEY);
  return Array.isArray(items) ? items : [];
}

export function saveQueue(items: QueuedVisit[]) {
  write(QUEUE_KEY, items.length ? items : null);
}

export function enqueueVisit(item: QueuedVisit) {
  saveQueue([...loadQueue().filter((q) => q.key !== item.key), item]);
}

export function updateQueued(key: string, patch: Partial<QueuedVisit>) {
  saveQueue(loadQueue().map((q) => (q.key === key ? { ...q, ...patch } : q)));
}

export function removeQueued(key: string) {
  saveQueue(loadQueue().filter((q) => q.key !== key));
}

/** A random key per visit, so the server records each visit only once. */
export function newVisitKey(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Lookup list (opt-in) ───────────────────────────────────────────────

export function isLookupEnabled(): boolean {
  return read<boolean>(LOOKUP_ENABLED_KEY) === true;
}

export function setLookupEnabled(enabled: boolean) {
  write(LOOKUP_ENABLED_KEY, enabled ? true : null);
  if (!enabled) write(LOOKUP_KEY, null);
}

export function loadLookup(distributionId: string): LookupCache | null {
  const cache = read<LookupCache>(LOOKUP_KEY);
  if (!cache || cache.distributionId !== distributionId) return null;
  if (Date.now() - cache.savedAt > LOOKUP_TTL_MS) {
    write(LOOKUP_KEY, null);
    return null;
  }
  return cache;
}

export function saveLookup(cache: LookupCache) {
  write(LOOKUP_KEY, cache);
}

// ── Last session (for reopening offline) ───────────────────────────────

export function loadSession(): SavedSession | null {
  return read<SavedSession>(SESSION_KEY);
}

export function saveSession(session: SavedSession) {
  write(SESSION_KEY, session);
}

// ── Sign-out ───────────────────────────────────────────────────────────

/**
 * Removes the lookup list, saved session and the check-in page cache. The
 * visit queue stays: those are families who were already served and still
 * need to reach the server.
 */
export async function clearCheckInDeviceData() {
  write(LOOKUP_KEY, null);
  write(LOOKUP_ENABLED_KEY, null);
  write(SESSION_KEY, null);
  if (typeof caches !== "undefined") {
    try {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(SW_CACHE_PREFIX)).map((n) => caches.delete(n)));
    } catch {
      // Cache storage unavailable.
    }
  }
}

/** Clears another person's lookup list and session when someone new signs in on a shared device. */
export function clearIfOtherUser(userId: string) {
  const lookup = read<LookupCache>(LOOKUP_KEY);
  const session = read<SavedSession>(SESSION_KEY);
  if ((lookup && lookup.ownerId !== userId) || (session && session.ownerId !== userId)) {
    void clearCheckInDeviceData();
  }
}
