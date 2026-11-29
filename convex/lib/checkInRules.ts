import { Doc } from "../_generated/dataModel";

export const DAY_MS = 24 * 60 * 60 * 1000;

// A visit counts toward "once every N days" by calendar day, not to the
// minute: someone who came at 10am can come back N days later at 9am.
export const VISIT_FREQUENCY_GRACE_MS = 12 * 60 * 60 * 1000;

export const DEFAULT_VISIT_FREQUENCY_DAYS = 14;
export const DEFAULT_TEFAP_RENEWAL_MONTHS = 12;
// A declaration this close to expiring shows as "renew soon" at check-in.
export const TEFAP_RENEW_SOON_DAYS = 30;

export const MAX_HOUSEHOLD_MEMBERS_PER_BRACKET = 30;

export type TefapStatus = "eligible" | "renew_soon" | "needs_renewal" | "not_declared" | "not_eligible";

type HouseholdFields = Pick<Doc<"clients">, "householdSize" | "householdMinors" | "householdSeniors">;
type TefapFields = Pick<
  Doc<"clients">,
  "tefapSignedAt" | "tefapIncomeAtOrBelowThreshold" | "tefapPrograms" | "tefapExpiresAt"
>;

/** Children 0-17, adults 18-59 and seniors 60+, from the client record. */
export function householdBreakdown(client: HouseholdFields): { children: number; adults: number; seniors: number } {
  const size = Math.max(1, Math.round(client.householdSize || 1));
  const children = Math.min(size, Math.max(0, Math.round(client.householdMinors ?? 0)));
  const seniors = Math.min(size - children, Math.max(0, Math.round(client.householdSeniors ?? 0)));
  return { children, adults: size - children - seniors, seniors };
}

export function visitFrequencyDays(
  client: Pick<Doc<"clients">, "visitFrequencyOverrideDays">,
  org: Pick<Doc<"organizations">, "defaultVisitFrequencyDays"> | null
): number {
  const days = client.visitFrequencyOverrideDays ?? org?.defaultVisitFrequencyDays ?? DEFAULT_VISIT_FREQUENCY_DAYS;
  return Math.max(0, days);
}

/** When the client may next visit, or undefined if they may visit now. */
export function nextEligibleVisitAt(lastVisitAt: number | undefined, frequencyDays: number, now: number): number | undefined {
  if (!lastVisitAt || frequencyDays <= 0) return undefined;
  const next = lastVisitAt + frequencyDays * DAY_MS - VISIT_FREQUENCY_GRACE_MS;
  return next > now ? next : undefined;
}

export function tefapRenewalMonths(org: Pick<Doc<"organizations">, "tefapRenewalMonths"> | null): number {
  const months = org?.tefapRenewalMonths ?? DEFAULT_TEFAP_RENEWAL_MONTHS;
  return Math.min(36, Math.max(1, Math.round(months)));
}

export function addMonths(timestamp: number, months: number): number {
  const d = new Date(timestamp);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

/** True if the declaration says the household qualifies by income or by program. */
export function tefapQualifies(client: TefapFields): boolean {
  return client.tefapIncomeAtOrBelowThreshold === true || (client.tefapPrograms?.length ?? 0) > 0;
}

export function isTefapEligibleAt(client: TefapFields, at: number): boolean {
  if (!client.tefapSignedAt || !client.tefapExpiresAt) return false;
  return tefapQualifies(client) && client.tefapSignedAt <= at + DAY_MS && client.tefapExpiresAt > at;
}

export function tefapStatus(client: TefapFields, now: number): TefapStatus {
  if (!client.tefapSignedAt) return "not_declared";
  if (!tefapQualifies(client)) return "not_eligible";
  if (!client.tefapExpiresAt || client.tefapExpiresAt <= now) return "needs_renewal";
  if (client.tefapExpiresAt - now <= TEFAP_RENEW_SOON_DAYS * DAY_MS) return "renew_soon";
  return "eligible";
}
