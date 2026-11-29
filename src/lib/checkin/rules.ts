import type { LookupClient, OverrideRule } from "./device";

export const DAY_MS = 24 * 60 * 60 * 1000;
// Mirrors convex/lib/checkInRules.ts: visits count by calendar day.
const VISIT_FREQUENCY_GRACE_MS = 12 * 60 * 60 * 1000;

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type TefapStatus = "eligible" | "renew_soon" | "needs_renewal" | "not_declared" | "not_eligible";

export const TEFAP_LABELS: Record<TefapStatus, { label: string; tone: "success" | "warning" | "destructive" | "muted" }> = {
  eligible: { label: "TEFAP eligible", tone: "success" },
  renew_soon: { label: "TEFAP renew soon", tone: "warning" },
  needs_renewal: { label: "TEFAP needs renewal", tone: "destructive" },
  not_declared: { label: "TEFAP not declared", tone: "muted" },
  not_eligible: { label: "TEFAP not eligible", tone: "muted" },
};

export const TEFAP_PROGRAMS = ["SNAP", "WIC", "Medicaid", "SSI", "TANF", "Other"] as const;

/** A client as the check-in screen shows it, from the server or the device's lookup list. */
export type StationClient = {
  key: string;
  clientId: string | null;
  clientCode: string | null;
  firstName: string;
  lastName: string;
  phoneLast4: string | null;
  children: number;
  adults: number;
  seniors: number;
  lastVisitAt: number | null;
  visitFrequencyDays: number;
  eligibilityStatus: string | null;
  tefapStatus: TefapStatus | null;
  dietaryRestrictions: string[];
  preferredLanguage: string | null;
  source: "server" | "device" | "code";
};

export type Warning = { rule: OverrideRule; title: string; detail: string };

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-_.]/g, "");
}

export function looksLikeCode(raw: string): boolean {
  const code = normalizeCode(raw);
  return code.length === 6 && Array.from(code).every((ch) => CODE_ALPHABET.includes(ch));
}

/** "K7M3QP" → "K7M-3QP", easier to read aloud. */
export function formatCode(code: string | null | undefined): string {
  if (!code) return "";
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

export function shortName(firstName: string, lastName: string): string {
  const initial = lastName.trim().charAt(0);
  return initial ? `${firstName} ${initial}.` : firstName;
}

export function daysAgo(ts: number, now = Date.now()): string {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfThen = new Date(ts);
  startOfThen.setHours(0, 0, 0, 0);
  const days = Math.round((startOfToday.getTime() - startOfThen.getTime()) / DAY_MS);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  const months = Math.round(days / 30);
  return months < 18 ? `${months} months ago` : `${Math.round(days / 365)} years ago`;
}

export function shortDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function nextEligibleAt(lastVisitAt: number | null, frequencyDays: number, now = Date.now()): number | null {
  if (!lastVisitAt || frequencyDays <= 0) return null;
  const next = lastVisitAt + frequencyDays * DAY_MS - VISIT_FREQUENCY_GRACE_MS;
  return next > now ? next : null;
}

/** The rules a visit would break, as the screen knows them. The server checks again. */
export function warningsFor(client: StationClient, alreadyHereIds: Set<string>, now = Date.now()): Warning[] {
  const warnings: Warning[] = [];
  const here = client.clientId ? alreadyHereIds.has(client.clientId) : client.clientCode ? alreadyHereIds.has(`code:${client.clientCode}`) : false;
  if (here) {
    warnings.push({
      rule: "AlreadyCheckedIn",
      title: "Already checked in this session",
      detail: "This household has a visit recorded at this check-in session.",
    });
  }
  const next = nextEligibleAt(client.lastVisitAt, client.visitFrequencyDays, now);
  if (next && client.lastVisitAt) {
    warnings.push({
      rule: "VisitFrequency",
      title: `Visited ${daysAgo(client.lastVisitAt, now)}`,
      detail: `The rule is one visit every ${client.visitFrequencyDays} days. Next visit from ${shortDate(next)}.`,
    });
  }
  if (client.eligibilityStatus === "Ineligible") {
    warnings.push({
      rule: "Ineligible",
      title: "Marked ineligible",
      detail: "Client Services marked this household ineligible. Check with a lead before serving.",
    });
  }
  return warnings;
}

export function fromLookup(c: LookupClient): StationClient {
  return {
    key: c.id,
    clientId: c.id,
    clientCode: c.code,
    firstName: c.firstName,
    lastName: c.lastName,
    phoneLast4: null,
    children: c.children,
    adults: c.adults,
    seniors: c.seniors,
    lastVisitAt: c.lastVisitAt,
    visitFrequencyDays: c.frequencyDays,
    eligibilityStatus: null,
    tefapStatus: null,
    dietaryRestrictions: [],
    preferredLanguage: null,
    source: "device",
  };
}

/** Search the device's lookup list: card code exactly, or every word as a name prefix. */
export function searchLookup(clients: LookupClient[], raw: string, limit = 8): LookupClient[] {
  const q = raw.trim().toLowerCase();
  if (q.length < 2) return [];
  if (looksLikeCode(q)) {
    const code = normalizeCode(q);
    const hit = clients.find((c) => c.code === code);
    if (hit) return [hit];
  }
  const words = q.split(/\s+/).filter(Boolean);
  const out: LookupClient[] = [];
  for (const c of clients) {
    const names = `${c.firstName} ${c.lastName}`.toLowerCase().split(/[\s\-']+/);
    if (words.every((w) => names.some((n) => n.startsWith(w)))) {
      out.push(c);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/[A-Z_]{4,}: ([^\n]*)/);
  return (match ? match[1] : message).replace(/\s*Called by client\s*$/, "");
}

export function errorCode(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/([A-Z_]{4,}):/);
  return match ? match[1] : null;
}
