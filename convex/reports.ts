import { v } from "convex/values";
import { query, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, assertRole, assertLocationAccess, assertSameOrg, ActiveUser } from "./lib/auth";
import { DAY_MS, householdBreakdown } from "./lib/checkInRules";

const REPORT_ROLES = ["Admin", "PantryManager"];
const IMPACT_ROLES = ["Admin", "PantryManager", "VolunteerLead"];

// Bounds: a month at a busy pantry is a few thousand visits.
const MAX_DISTRIBUTIONS = 1000;
const MAX_RECORDS_PER_DISTRIBUTION = 3000;
const MAX_RECORDS_TOTAL = 12000;
const MAX_DONATIONS = 3000;

type Ages = { children: number; adults: number; seniors: number; unknown: number };

function emptyAges(): Ages {
  return { children: 0, adults: 0, seniors: 0, unknown: 0 };
}

function addAges(target: Ages, record: Doc<"distributionRecords">, client: Doc<"clients"> | null) {
  if (record.childrenAtVisit !== undefined || record.adultsAtVisit !== undefined || record.seniorsAtVisit !== undefined) {
    target.children += record.childrenAtVisit ?? 0;
    target.adults += record.adultsAtVisit ?? 0;
    target.seniors += record.seniorsAtVisit ?? 0;
    return;
  }
  // Visits recorded before age brackets existed: use the client's current
  // breakdown when the household size still matches, otherwise "unknown".
  if (client && client.householdSize === record.householdSizeAtVisit && client.householdMinors !== undefined) {
    const hh = householdBreakdown(client);
    target.children += hh.children;
    target.adults += hh.adults;
    target.seniors += hh.seniors;
    return;
  }
  target.unknown += record.householdSizeAtVisit;
}

/** Distributions in range that the caller may report on. */
async function distributionsInRange(
  ctx: QueryCtx,
  user: ActiveUser,
  locationId: Id<"locations"> | undefined,
  start: number,
  end: number
): Promise<{ distributions: Doc<"distributions">[]; truncated: boolean }> {
  const rows = locationId
    ? await ctx.db
        .query("distributions")
        .withIndex("by_locationId_and_scheduledDate", (q) =>
          q.eq("locationId", locationId).gte("scheduledDate", start).lt("scheduledDate", end)
        )
        .take(MAX_DISTRIBUTIONS)
    : await ctx.db
        .query("distributions")
        .withIndex("by_organizationId_and_scheduledDate", (q) =>
          q.eq("organizationId", user.organizationId).gte("scheduledDate", start).lt("scheduledDate", end)
        )
        .take(MAX_DISTRIBUTIONS);
  const assigned = new Set((user.assignedLocationIds ?? []).map((id) => id as string));
  const allowed = rows.filter(
    (d) =>
      d.organizationId === user.organizationId &&
      d.status !== "Cancelled" &&
      (user.role === "Admin" || assigned.has(d.locationId as string))
  );
  return { distributions: allowed, truncated: rows.length >= MAX_DISTRIBUTIONS };
}

async function visitsFor(
  ctx: QueryCtx,
  distributions: Doc<"distributions">[],
  start: number,
  end: number
): Promise<{ visits: Doc<"distributionRecords">[]; truncated: boolean }> {
  const visits: Doc<"distributionRecords">[] = [];
  let read = 0;
  let truncated = false;
  for (const d of distributions) {
    if (read >= MAX_RECORDS_TOTAL) {
      truncated = true;
      break;
    }
    const records = await ctx.db
      .query("distributionRecords")
      .withIndex("by_distributionId", (q) => q.eq("distributionId", d._id))
      .take(Math.min(MAX_RECORDS_PER_DISTRIBUTION, MAX_RECORDS_TOTAL - read));
    read += records.length;
    if (records.length >= MAX_RECORDS_PER_DISTRIBUTION) truncated = true;
    for (const r of records) {
      if (r.status !== "NoShow" && r.checkedInAt >= start && r.checkedInAt < end) visits.push(r);
    }
  }
  return { visits, truncated };
}

async function poundsReceived(
  ctx: QueryCtx,
  user: ActiveUser,
  locationId: Id<"locations"> | undefined,
  start: number,
  end: number
): Promise<{ pounds: number; batches: number }> {
  const rows = locationId
    ? await ctx.db
        .query("donationBatches")
        .withIndex("by_locationId_and_receivedAt", (q) =>
          q.eq("locationId", locationId).gte("receivedAt", start).lt("receivedAt", end)
        )
        .take(MAX_DONATIONS)
    : await ctx.db
        .query("donationBatches")
        .withIndex("by_organizationId_and_receivedAt", (q) =>
          q.eq("organizationId", user.organizationId).gte("receivedAt", start).lt("receivedAt", end)
        )
        .take(MAX_DONATIONS);
  const assigned = new Set((user.assignedLocationIds ?? []).map((id) => id as string));
  let pounds = 0;
  let batches = 0;
  for (const b of rows) {
    if (b.organizationId !== user.organizationId || b.status === "Rejected") continue;
    if (user.role !== "Admin" && !locationId && !assigned.has(b.locationId as string)) continue;
    pounds += b.totalWeightLbs;
    batches++;
  }
  return { pounds: Math.round(pounds * 10) / 10, batches };
}

/**
 * Monthly TEFAP-style report for one location or the whole organization.
 * Aggregates only: no names or other client details leave this function.
 * The screen passes the month's start and end in its own time zone.
 */
export const monthly = query({
  args: {
    monthStart: v.number(),
    monthEnd: v.number(),
    locationId: v.optional(v.id("locations")),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, REPORT_ROLES);
    if (!(args.monthEnd > args.monthStart) || args.monthEnd - args.monthStart > 32 * DAY_MS) {
      throw new Error("INVALID_RANGE: Pick a single month.");
    }
    let locationName = "All locations";
    if (args.locationId !== undefined) {
      const location = assertSameOrg(user, await ctx.db.get(args.locationId));
      assertLocationAccess(user, args.locationId);
      locationName = location.name;
    }
    const org = await ctx.db.get(user.organizationId);

    // Distributions near the month's edges can hold visits inside it.
    const { distributions, truncated: distTruncated } = await distributionsInRange(
      ctx,
      user,
      args.locationId,
      args.monthStart - DAY_MS,
      args.monthEnd + DAY_MS
    );
    const { visits, truncated: visitsTruncated } = await visitsFor(ctx, distributions, args.monthStart, args.monthEnd);

    // Client records are read only for visits made before per-visit age
    // brackets and first-visit flags were stored.
    const needClient = new Set<string>();
    for (const r of visits) {
      const noAges = r.childrenAtVisit === undefined && r.adultsAtVisit === undefined && r.seniorsAtVisit === undefined;
      if (noAges || r.isFirstVisit === undefined) needClient.add(r.clientId);
    }
    const clients = new Map<string, Doc<"clients"> | null>();
    for (const id of Array.from(needClient).slice(0, 4000)) {
      clients.set(id, await ctx.db.get(id as Id<"clients">));
    }

    const offset = (args.tzOffsetMinutes ?? 0) * 60 * 1000;
    const agesDuplicated = emptyAges();
    const latestByClient = new Map<string, Doc<"distributionRecords">>();
    const newClients = new Set<string>();
    const tefapHouseholds = new Set<string>();
    const byDay = new Map<string, { households: number; individuals: number; pounds: number }>();
    const usedDistributions = new Set<string>();
    let individualsDuplicated = 0;
    let tefapEligibleVisits = 0;
    let tefapIndividuals = 0;
    let tefapUnknownVisits = 0;
    let poundsOut = 0;
    let visitsWithPounds = 0;
    let overrides = 0;
    let needsReview = 0;
    let offline = 0;

    for (const r of visits) {
      const client = clients.get(r.clientId) ?? null;
      individualsDuplicated += r.householdSizeAtVisit;
      addAges(agesDuplicated, r, client);
      const prev = latestByClient.get(r.clientId);
      if (!prev || r.checkedInAt > prev.checkedInAt) latestByClient.set(r.clientId, r);
      if (r.isFirstVisit === true || (r.isFirstVisit === undefined && client && client.createdAt >= args.monthStart)) {
        newClients.add(r.clientId);
      }
      if (r.tefapEligibleAtVisit === true) {
        tefapEligibleVisits++;
        tefapIndividuals += r.householdSizeAtVisit;
        tefapHouseholds.add(r.clientId);
      } else if (r.tefapEligibleAtVisit === undefined) {
        tefapUnknownVisits++;
      }
      if (r.totalWeightLbs !== undefined) {
        poundsOut += r.totalWeightLbs;
        visitsWithPounds++;
      }
      if (r.overrideReason) overrides++;
      if (r.needsReview) needsReview++;
      if (r.recordedOffline) offline++;
      usedDistributions.add(r.distributionId);
      const day = new Date(r.checkedInAt + offset).toISOString().slice(0, 10);
      const row = byDay.get(day) ?? { households: 0, individuals: 0, pounds: 0 };
      row.households++;
      row.individuals += r.householdSizeAtVisit;
      row.pounds += r.totalWeightLbs ?? 0;
      byDay.set(day, row);
    }

    const agesUnduplicated = emptyAges();
    let individualsUnduplicated = 0;
    for (const r of Array.from(latestByClient.values())) {
      individualsUnduplicated += r.householdSizeAtVisit;
      addAges(agesUnduplicated, r, clients.get(r.clientId) ?? null);
    }

    const received = await poundsReceived(ctx, user, args.locationId, args.monthStart, args.monthEnd);
    const unduplicatedHouseholds = latestByClient.size;

    return {
      organizationName: org?.name ?? "",
      locationName,
      monthStart: args.monthStart,
      monthEnd: args.monthEnd,
      generatedAt: Date.now(),
      thresholdNote: org?.tefapThresholdNote ?? null,
      households: {
        unduplicated: unduplicatedHouseholds,
        duplicated: visits.length,
        new: newClients.size,
        returning: unduplicatedHouseholds - newClients.size,
      },
      individuals: {
        unduplicated: individualsUnduplicated,
        duplicated: individualsDuplicated,
        agesUnduplicated,
        agesDuplicated,
      },
      tefap: {
        eligibleVisits: tefapEligibleVisits,
        eligibleHouseholds: tefapHouseholds.size,
        eligibleIndividuals: tefapIndividuals,
        unknownVisits: tefapUnknownVisits,
      },
      pounds: {
        distributed: Math.round(poundsOut * 10) / 10,
        visitsWithPounds,
        received: received.pounds,
        donationBatches: received.batches,
      },
      quality: { overrides, needsReview, offline },
      distributions: usedDistributions.size,
      byDay: Array.from(byDay.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, row]) => ({ date, ...row, pounds: Math.round(row.pounds * 10) / 10 })),
      truncated: distTruncated || visitsTruncated,
    };
  },
});

/** Pounds in (donations) and pounds out (visits) for the impact dashboard. */
export const pounds = query({
  args: {
    startDate: v.number(),
    endDate: v.number(),
    locationId: v.optional(v.id("locations")),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, IMPACT_ROLES);
    if (!(args.endDate > args.startDate) || args.endDate - args.startDate > 400 * DAY_MS) {
      throw new Error("INVALID_RANGE: Pick a range of up to a year.");
    }
    if (args.locationId !== undefined) {
      assertSameOrg(user, await ctx.db.get(args.locationId));
      assertLocationAccess(user, args.locationId);
    }
    // Non-admins see only their assigned locations, like the monthly report.
    const { distributions, truncated: distTruncated } = await distributionsInRange(
      ctx,
      user,
      args.locationId,
      args.startDate - DAY_MS,
      args.endDate + DAY_MS
    );
    const { visits, truncated } = await visitsFor(ctx, distributions, args.startDate, args.endDate);
    let poundsOut = 0;
    let individuals = 0;
    for (const r of visits) {
      poundsOut += r.totalWeightLbs ?? 0;
      individuals += r.householdSizeAtVisit;
    }
    const received = await poundsReceived(ctx, user, args.locationId, args.startDate, args.endDate);
    return {
      poundsIn: received.pounds,
      poundsOut: Math.round(poundsOut * 10) / 10,
      visits: visits.length,
      individuals,
      truncated: distTruncated || truncated,
    };
  },
});
