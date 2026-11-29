import { v } from "convex/values";
import { query, mutation, internalMutation, MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc } from "./_generated/dataModel";
import {
  getCurrentUser,
  assertRole,
  assertLocationAccess,
  assertSameOrg,
  getOrgDistribution,
  getOrgDistributionRecord,
  ActiveUser,
} from "./lib/auth";
import { tefapProgramValidator, overrideRuleValidator } from "./lib/validators";
import {
  DAY_MS,
  VISIT_FREQUENCY_GRACE_MS,
  MAX_HOUSEHOLD_MEMBERS_PER_BRACKET,
  householdBreakdown,
  visitFrequencyDays,
  nextEligibleVisitAt,
  tefapRenewalMonths,
  addMonths,
  isTefapEligibleAt,
  tefapStatus,
} from "./lib/checkInRules";
import {
  normalizeClientCode,
  looksLikeClientCode,
  phoneDigits,
  buildClientSearchText,
  generateUniqueClientCode,
} from "./lib/clientCodes";

// Same roles that could already check clients in (distributionRecords.checkIn).
const CHECK_IN_ROLES = ["Admin", "PantryManager", "VolunteerLead", "Volunteer"];
// Roles that can open a walk-in check-in session for a location.
const SESSION_ROLES = ["Admin", "PantryManager", "VolunteerLead"];
// Roles that can always add a new client from the check-in screen. Volunteer
// Leads and Volunteers can too when an Admin turns on allowVolunteerQuickAdd.
const QUICK_ADD_ROLES = ["Admin", "PantryManager"];
// Roles that can record a TEFAP self-declaration (at check-in or on the client page).
const TEFAP_ROLES = ["Admin", "PantryManager", "VolunteerLead", "Volunteer", "ClientServices"];

// Bounds that keep every read in this module predictable.
const MAX_SESSION_RECORDS = 2000;
const MAX_SEARCH_RESULTS = 8;
const MAX_LOOKUP_CLIENTS = 800;
const LOOKUP_WINDOW_DAYS = 120;
const MAX_OFFLINE_AGE_MS = 7 * DAY_MS;
const UNDO_WINDOW_MS = 15 * 60 * 1000;

const languageValidator = v.union(
  v.literal("English"),
  v.literal("Spanish"),
  v.literal("Mandarin"),
  v.literal("Vietnamese"),
  v.literal("Arabic"),
  v.literal("French"),
  v.literal("Other")
);

type OverrideRule = "VisitFrequency" | "AlreadyCheckedIn" | "Ineligible";

function canQuickAdd(user: ActiveUser, org: Doc<"organizations"> | null): boolean {
  if (QUICK_ADD_ROLES.includes(user.role)) return true;
  return (user.role === "VolunteerLead" || user.role === "Volunteer") && org?.allowVolunteerQuickAdd === true;
}

function cleanText(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed.length === 0 ? undefined : trimmed.slice(0, max);
}

function assertCount(n: number, label: string) {
  if (!Number.isInteger(n) || n < 0 || n > MAX_HOUSEHOLD_MEMBERS_PER_BRACKET) {
    throw new Error(`INVALID_HOUSEHOLD: ${label} must be a whole number from 0 to ${MAX_HOUSEHOLD_MEMBERS_PER_BRACKET}.`);
  }
}

function displayName(client: Pick<Doc<"clients">, "firstName" | "lastName"> | null): string {
  if (!client) return "Client";
  const initial = client.lastName.trim().charAt(0);
  return initial ? `${client.firstName} ${initial}.` : client.firstName;
}

/** Only what the check-in screen needs about a client: no address, income or notes. */
function toCheckInClient(client: Doc<"clients">, org: Doc<"organizations"> | null, now: number) {
  const hh = householdBreakdown(client);
  const frequencyDays = visitFrequencyDays(client, org);
  const digits = phoneDigits(client.phone);
  return {
    _id: client._id,
    firstName: client.firstName,
    lastName: client.lastName,
    clientCode: client.clientCode ?? null,
    phoneLast4: digits.length >= 4 ? digits.slice(-4) : null,
    householdSize: hh.children + hh.adults + hh.seniors,
    children: hh.children,
    adults: hh.adults,
    seniors: hh.seniors,
    lastVisitAt: client.lastVisitAt ?? null,
    visitFrequencyDays: frequencyDays,
    nextEligibleAt: nextEligibleVisitAt(client.lastVisitAt, frequencyDays, now) ?? null,
    eligibilityStatus: client.eligibilityStatus,
    tefapStatus: tefapStatus(client, now),
    tefapExpiresAt: client.tefapExpiresAt ?? null,
    dietaryRestrictions: client.dietaryRestrictions ?? [],
    preferredLanguage: client.preferredLanguage,
  };
}

// ── Sessions ────────────────────────────────────────────────────────────

/** Today's check-in sessions in the caller's organization, and where a new one can start. */
export const sessions = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, CHECK_IN_ROLES);
    const now = Date.now();

    const recent = await ctx.db
      .query("distributions")
      .withIndex("by_organizationId_and_scheduledDate", (q) =>
        q.eq("organizationId", user.organizationId).gte("scheduledDate", now - 3 * DAY_MS).lte("scheduledDate", now + DAY_MS)
      )
      .take(200);

    const relevant = recent.filter(
      (d) => d.status === "Active" || (d.status === "Scheduled" && Math.abs(d.scheduledDate - now) < DAY_MS)
    );

    const locations = await ctx.db
      .query("locations")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", user.organizationId))
      .take(200);
    const locationName = new Map(locations.map((l) => [l._id as string, l.name]));

    const canStart = SESSION_ROLES.includes(user.role);
    const assigned = new Set((user.assignedLocationIds ?? []).map((id) => id as string));

    return {
      role: user.role,
      canStartSession: canStart,
      sessions: relevant
        .sort((a, b) => (a.status === b.status ? b.scheduledDate - a.scheduledDate : a.status === "Active" ? -1 : 1))
        .map((d) => ({
          _id: d._id,
          name: d.name,
          type: d.type,
          status: d.status,
          scheduledDate: d.scheduledDate,
          locationId: d.locationId,
          locationName: locationName.get(d.locationId as string) ?? "Location",
          canActivate:
            d.status === "Scheduled" &&
            (user.role === "Admin" ||
              (user.role === "PantryManager" && assigned.has(d.locationId as string)) ||
              (user.role === "VolunteerLead" && d.leadId === user._id)),
        })),
      locations: canStart
        ? locations
            .filter((l) => l.isActive && (user.role === "Admin" || assigned.has(l._id as string)))
            .map((l) => ({ _id: l._id, name: l.name, type: l.type }))
        : [],
    };
  },
});

/** Opens (or reuses) today's walk-in check-in session at a location. */
export const startWalkInSession = mutation({
  args: { locationId: v.id("locations"), name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, SESSION_ROLES);
    const location = assertSameOrg(user, await ctx.db.get(args.locationId));
    if (!location.isActive) {
      throw new Error("INACTIVE_LOCATION: This location is currently inactive and cannot host distributions.");
    }
    assertLocationAccess(user, args.locationId);

    const now = Date.now();
    const sameDay = await ctx.db
      .query("distributions")
      .withIndex("by_locationId_and_scheduledDate", (q) =>
        q.eq("locationId", args.locationId).gte("scheduledDate", now - 16 * 60 * 60 * 1000)
      )
      .take(50);
    const open = sameDay.find((d) => d.status === "Active" && d.type === "WalkIn");
    if (open) return open._id;

    const distributionId = await ctx.db.insert("distributions", {
      organizationId: user.organizationId,
      locationId: args.locationId,
      name: cleanText(args.name, 80) ?? `${location.name} walk-in`,
      type: "WalkIn",
      scheduledDate: now,
      status: "Active",
      assignedStaffIds: [user._id],
      leadId: user._id,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("auditLogs", {
      organizationId: user.organizationId,
      userId: user._id,
      action: "Create",
      entityType: "distributions",
      entityId: distributionId,
      details: "Opened a walk-in check-in session",
      locationId: args.locationId,
      createdAt: now,
    });

    return distributionId;
  },
});

/** Everything the check-in screen shows besides search: rules, totals and the last few visits. */
export const context = query({
  args: { distributionId: v.id("distributions") },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, CHECK_IN_ROLES);
    const distribution = await getOrgDistribution(ctx, user, args.distributionId);
    const [location, org] = await Promise.all([
      ctx.db.get(distribution.locationId),
      ctx.db.get(user.organizationId),
    ]);

    const records = await ctx.db
      .query("distributionRecords")
      .withIndex("by_distributionId", (q) => q.eq("distributionId", args.distributionId))
      .order("desc")
      .take(MAX_SESSION_RECORDS);
    const visits = records.filter((r) => r.status !== "NoShow");

    let individuals = 0;
    let children = 0;
    let adults = 0;
    let seniors = 0;
    let unknownAge = 0;
    let pounds = 0;
    let overrides = 0;
    let firstVisits = 0;
    for (const r of visits) {
      individuals += r.householdSizeAtVisit;
      if (r.childrenAtVisit === undefined && r.adultsAtVisit === undefined && r.seniorsAtVisit === undefined) {
        unknownAge += r.householdSizeAtVisit;
      } else {
        children += r.childrenAtVisit ?? 0;
        adults += r.adultsAtVisit ?? 0;
        seniors += r.seniorsAtVisit ?? 0;
      }
      pounds += r.totalWeightLbs ?? 0;
      if (r.overrideReason) overrides++;
      if (r.isFirstVisit) firstVisits++;
    }

    const recent = await Promise.all(
      visits.slice(0, 6).map(async (r) => {
        const client = await ctx.db.get(r.clientId);
        return {
          recordId: r._id,
          name: displayName(client),
          householdSize: r.householdSizeAtVisit,
          checkedInAt: r.checkedInAt,
          status: r.status,
          recordedOffline: r.recordedOffline === true,
          overridden: !!r.overrideReason,
          canUndo:
            r.status === "CheckedIn" &&
            Date.now() - r.createdAt < UNDO_WINDOW_MS &&
            (r.checkedInById === user._id || SESSION_ROLES.includes(user.role)),
        };
      })
    );

    return {
      me: { name: user.name, role: user.role },
      organizationName: org?.name ?? "",
      distribution: {
        _id: distribution._id,
        name: distribution.name,
        status: distribution.status,
        type: distribution.type,
        scheduledDate: distribution.scheduledDate,
      },
      location: { _id: distribution.locationId, name: location?.name ?? "Location" },
      rules: {
        visitFrequencyDays: org?.defaultVisitFrequencyDays ?? 14,
        canQuickAdd: canQuickAdd(user, org),
        defaultPoundsPerHousehold: org?.defaultPoundsPerHousehold ?? null,
        tefapRenewalMonths: tefapRenewalMonths(org),
        tefapIncomeLimits: org?.tefapIncomeLimits ?? [],
        tefapIncomeLimitPerAdditionalMember: org?.tefapIncomeLimitPerAdditionalMember ?? null,
        tefapThresholdNote: org?.tefapThresholdNote ?? null,
      },
      totals: {
        households: visits.length,
        individuals,
        children,
        adults,
        seniors,
        unknownAge,
        pounds: Math.round(pounds * 10) / 10,
        overrides,
        firstVisits,
        truncated: records.length >= MAX_SESSION_RECORDS,
      },
      checkedInClientIds: visits.map((r) => r.clientId),
      recent,
    };
  },
});

// ── Search ──────────────────────────────────────────────────────────────

/** Name, phone or card-code search for the check-in screen. Indexed and capped. */
export const search = query({
  args: { query: v.string() },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, CHECK_IN_ROLES);
    const raw = args.query.trim().slice(0, 64);
    if (raw.length < 2) return [];

    const org = await ctx.db.get(user.organizationId);
    const now = Date.now();
    const found: Doc<"clients">[] = [];
    const seen = new Set<string>();
    const add = (c: Doc<"clients"> | null) => {
      if (c && c.organizationId === user.organizationId && !seen.has(c._id)) {
        seen.add(c._id);
        found.push(c);
      }
    };

    if (looksLikeClientCode(raw)) {
      const code = normalizeClientCode(raw);
      add(
        await ctx.db
          .query("clients")
          .withIndex("by_organizationId_and_clientCode", (q) =>
            q.eq("organizationId", user.organizationId).eq("clientCode", code)
          )
          .first()
      );
    }

    const isPhoneLike = /^[\d\s()+\-.]+$/.test(raw);
    const term = isPhoneLike ? phoneDigits(raw) : raw.toLowerCase();
    if (term.length >= 2) {
      const hits = await ctx.db
        .query("clients")
        .withSearchIndex("search_text", (q) => q.search("searchText", term).eq("organizationId", user.organizationId))
        .take(MAX_SEARCH_RESULTS);
      hits.forEach(add);
    }

    return found.slice(0, MAX_SEARCH_RESULTS).map((c) => toCheckInClient(c, org, now));
  },
});

/**
 * A small lookup list for offline check-in on one device: people whose last
 * visit was at this session's location in the last few months. Name, ID, card
 * code, household counts and last visit only. The screen only asks for it when
 * staff turn on offline lookup for that device.
 */
export const lookupSet = query({
  args: { distributionId: v.id("distributions") },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, CHECK_IN_ROLES);
    const distribution = await getOrgDistribution(ctx, user, args.distributionId);
    const org = await ctx.db.get(user.organizationId);
    const now = Date.now();

    const clients = await ctx.db
      .query("clients")
      .withIndex("by_lastVisitLocationId_and_lastVisitAt", (q) =>
        q.eq("lastVisitLocationId", distribution.locationId).gte("lastVisitAt", now - LOOKUP_WINDOW_DAYS * DAY_MS)
      )
      .order("desc")
      .take(MAX_LOOKUP_CLIENTS);

    return {
      locationId: distribution.locationId,
      generatedAt: now,
      clients: clients
        .filter((c) => c.organizationId === user.organizationId)
        .map((c) => {
          const hh = householdBreakdown(c);
          return {
            id: c._id,
            firstName: c.firstName,
            lastName: c.lastName,
            code: c.clientCode ?? null,
            children: hh.children,
            adults: hh.adults,
            seniors: hh.seniors,
            lastVisitAt: c.lastVisitAt ?? null,
            frequencyDays: visitFrequencyDays(c, org),
          };
        }),
    };
  },
});

// ── Recording visits ────────────────────────────────────────────────────

async function applyTefapDeclaration(
  ctx: MutationCtx,
  user: ActiveUser,
  org: Doc<"organizations"> | null,
  client: Doc<"clients">,
  declaration: { signedAt: number; householdSize: number; incomeAtOrBelowThreshold: boolean; programs: Doc<"clients">["tefapPrograms"] },
  now: number
): Promise<Doc<"clients">> {
  const signedAt = Math.min(declaration.signedAt, now);
  if (signedAt < now - 400 * DAY_MS) {
    throw new Error("INVALID_TEFAP_DECLARATION: The date signed is more than a year ago.");
  }
  if (!Number.isInteger(declaration.householdSize) || declaration.householdSize < 1 || declaration.householdSize > 90) {
    throw new Error("INVALID_TEFAP_DECLARATION: Household size must be a whole number of at least 1.");
  }
  const programs = Array.from(new Set(declaration.programs ?? []));
  const updates = {
    tefapSignedAt: signedAt,
    tefapHouseholdSize: declaration.householdSize,
    tefapIncomeAtOrBelowThreshold: declaration.incomeAtOrBelowThreshold,
    tefapPrograms: programs,
    tefapExpiresAt: addMonths(signedAt, tefapRenewalMonths(org)),
    tefapRecordedById: user._id,
    updatedAt: now,
  };
  await ctx.db.patch(client._id, updates);
  await ctx.db.insert("auditLogs", {
    organizationId: user.organizationId,
    userId: user._id,
    action: "Update",
    entityType: "clients",
    entityId: client._id,
    details: "Recorded TEFAP self-declaration",
    createdAt: now,
  });
  return { ...client, ...updates };
}

const tefapDeclarationValidator = v.object({
  signedAt: v.number(),
  incomeAtOrBelowThreshold: v.boolean(),
  programs: v.array(tefapProgramValidator),
});

/**
 * Records one visit. Called for every check-in, online or synced from the
 * offline queue, with a key the screen generates once per visit so a retry
 * never records the same family twice.
 */
export const recordVisit = mutation({
  args: {
    idempotencyKey: v.string(),
    distributionId: v.id("distributions"),
    clientId: v.optional(v.id("clients")),
    clientCode: v.optional(v.string()),
    newClient: v.optional(
      v.object({
        firstName: v.string(),
        lastName: v.string(),
        phone: v.optional(v.string()),
        preferredLanguage: v.optional(languageValidator),
      })
    ),
    children: v.number(),
    adults: v.number(),
    seniors: v.number(),
    weightLbs: v.optional(v.number()),
    overrideRules: v.optional(v.array(overrideRuleValidator)),
    overrideReason: v.optional(v.string()),
    tefap: v.optional(tefapDeclarationValidator),
    updateHousehold: v.optional(v.boolean()),
    recordedOffline: v.optional(v.boolean()),
    visitedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, CHECK_IN_ROLES);

    const key = args.idempotencyKey.trim();
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
      throw new Error("INVALID_REQUEST: The check-in key is malformed.");
    }
    const existing = await ctx.db
      .query("distributionRecords")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", key))
      .first();
    if (existing) {
      const existingDistribution = await ctx.db.get(existing.distributionId);
      if (existingDistribution?.organizationId !== user.organizationId) {
        throw new Error("INVALID_REQUEST: The check-in key is already in use.");
      }
      return { status: "duplicate" as const, recordId: existing._id, clientId: existing.clientId };
    }

    const distribution = await getOrgDistribution(ctx, user, args.distributionId);
    const offline = args.recordedOffline === true;
    if (distribution.status !== "Active" && !(offline && distribution.status === "Completed")) {
      throw new Error("DISTRIBUTION_NOT_ACTIVE: This check-in session is not active.");
    }

    assertCount(args.children, "Children");
    assertCount(args.adults, "Adults");
    assertCount(args.seniors, "Seniors");
    const householdSize = args.children + args.adults + args.seniors;
    if (householdSize < 1) throw new Error("INVALID_HOUSEHOLD: A household needs at least one person.");
    if (args.weightLbs !== undefined && (!Number.isFinite(args.weightLbs) || args.weightLbs < 0 || args.weightLbs > 2000)) {
      throw new Error("INVALID_WEIGHT: Pounds must be between 0 and 2000.");
    }

    const now = Date.now();
    const visitedAt =
      offline && args.visitedAt !== undefined ? Math.min(now, Math.max(now - MAX_OFFLINE_AGE_MS, args.visitedAt)) : now;
    const org = await ctx.db.get(user.organizationId);
    const reason = cleanText(args.overrideReason, 500);

    const targets = [args.clientId, args.clientCode, args.newClient].filter((t) => t !== undefined).length;
    if (targets !== 1) throw new Error("INVALID_REQUEST: Give exactly one of a client, a card code or a new client.");

    // ── Resolve the client ──
    let client: Doc<"clients">;
    let createdClient = false;
    if (args.clientId !== undefined) {
      client = assertSameOrg(user, await ctx.db.get(args.clientId));
    } else if (args.clientCode !== undefined) {
      const code = normalizeClientCode(args.clientCode);
      const byCode = looksLikeClientCode(code)
        ? await ctx.db
            .query("clients")
            .withIndex("by_organizationId_and_clientCode", (q) =>
              q.eq("organizationId", user.organizationId).eq("clientCode", code)
            )
            .first()
        : null;
      if (!byCode) throw new Error(`CLIENT_NOT_FOUND: No client has card code ${code}.`);
      client = byCode;
    } else {
      if (!canQuickAdd(user, org)) {
        throw new Error("UNAUTHORIZED_ROLE: Your role can't add new clients at check-in. Ask a Pantry Manager or Admin.");
      }
      const nc = args.newClient!;
      const firstName = cleanText(nc.firstName, 60);
      const lastName = cleanText(nc.lastName, 60);
      if (!firstName || !lastName) throw new Error("INVALID_CLIENT: First and last name are required.");
      const phone = cleanText(nc.phone, 30) ?? "";
      const clientCode = await generateUniqueClientCode(ctx, user.organizationId);
      const newId = await ctx.db.insert("clients", {
        organizationId: user.organizationId,
        firstName,
        lastName,
        phone,
        householdSize,
        householdMinors: args.children,
        householdSeniors: args.seniors,
        preferredLanguage: nc.preferredLanguage ?? "English",
        eligibilityStatus: "Pending",
        clientCode,
        searchText: buildClientSearchText({ firstName, lastName, phone, clientCode }),
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("auditLogs", {
        organizationId: user.organizationId,
        userId: user._id,
        action: "Create",
        entityType: "clients",
        entityId: newId,
        details: offline ? "Registered client at check-in (offline)" : "Registered client at check-in",
        locationId: distribution.locationId,
        createdAt: now,
      });
      client = (await ctx.db.get(newId))!;
      createdClient = true;
    }

    // ── Check the rules ──
    const prior: Doc<"distributionRecords">[] = createdClient
      ? []
      : await ctx.db
          .query("distributionRecords")
          .withIndex("by_clientId", (q) => q.eq("clientId", client._id))
          .order("desc")
          .take(50);
    const priorVisits = prior.filter((r) => r.status !== "NoShow");

    const broken: OverrideRule[] = [];
    const frequencyDays = visitFrequencyDays(client, org);
    if (frequencyDays > 0) {
      const windowMs = frequencyDays * DAY_MS - VISIT_FREQUENCY_GRACE_MS;
      const visitTimes = priorVisits.map((r) => r.checkedInAt);
      if (client.lastVisitAt) visitTimes.push(client.lastVisitAt);
      if (visitTimes.some((t) => Math.abs(visitedAt - t) < windowMs)) broken.push("VisitFrequency");
    }
    if (priorVisits.some((r) => r.distributionId === distribution._id)) broken.push("AlreadyCheckedIn");
    if (client.eligibilityStatus === "Ineligible") broken.push("Ineligible");

    const acknowledged = new Set(args.overrideRules ?? []);
    const unacknowledged = broken.filter((r) => !acknowledged.has(r) || !reason);
    let needsReview = false;
    if (unacknowledged.length > 0) {
      if (!offline) {
        const lastVisitAt = client.lastVisitAt ?? priorVisits[0]?.checkedInAt ?? null;
        return {
          status: "needs_override" as const,
          rules: broken,
          lastVisitAt,
          nextEligibleAt: lastVisitAt ? nextEligibleVisitAt(lastVisitAt, frequencyDays, now) ?? null : null,
        };
      }
      // The family was already served while the device was offline: record
      // the visit and flag it for a manager to review.
      needsReview = true;
    }

    if (args.tefap) {
      client = await applyTefapDeclaration(
        ctx,
        user,
        org,
        client,
        { ...args.tefap, householdSize, programs: args.tefap.programs },
        now
      );
    }

    // ── Record it ──
    const recordId = await ctx.db.insert("distributionRecords", {
      distributionId: distribution._id,
      clientId: client._id,
      checkedInById: user._id,
      checkedInAt: visitedAt,
      householdSizeAtVisit: householdSize,
      dietaryRestrictionsAtVisit: client.dietaryRestrictions,
      status: "CheckedIn",
      totalWeightLbs: args.weightLbs,
      childrenAtVisit: args.children,
      adultsAtVisit: args.adults,
      seniorsAtVisit: args.seniors,
      isFirstVisit: priorVisits.length === 0 && !client.lastVisitAt,
      tefapEligibleAtVisit: isTefapEligibleAt(client, visitedAt),
      overrideRules: reason && broken.length > 0 ? broken.filter((r) => acknowledged.has(r)) : undefined,
      overrideReason: broken.length > 0 ? reason : undefined,
      idempotencyKey: key,
      recordedOffline: offline || undefined,
      needsReview: needsReview || undefined,
      clientLastVisitAtBefore: client.lastVisitAt,
      createdAt: now,
    });

    const clientPatch: Partial<Doc<"clients">> = { updatedAt: now };
    if (!client.lastVisitAt || visitedAt >= client.lastVisitAt) {
      clientPatch.lastVisitAt = visitedAt;
      clientPatch.lastVisitLocationId = distribution.locationId;
    }
    const current = householdBreakdown(client);
    if (
      !createdClient &&
      args.updateHousehold !== false &&
      (current.children !== args.children || current.adults !== args.adults || current.seniors !== args.seniors)
    ) {
      clientPatch.householdSize = householdSize;
      clientPatch.householdMinors = args.children;
      clientPatch.householdSeniors = args.seniors;
    }
    let clientCode = client.clientCode;
    if (!clientCode) {
      clientCode = await generateUniqueClientCode(ctx, user.organizationId);
      clientPatch.clientCode = clientCode;
      clientPatch.searchText = buildClientSearchText({ ...client, clientCode });
    }
    await ctx.db.patch(client._id, clientPatch);

    const notes = [
      `Household of ${householdSize}`,
      broken.length > 0 && reason ? `override (${broken.join(", ")}): ${reason}` : null,
      needsReview ? "needs review: rule broken while offline" : null,
      offline ? "recorded offline" : null,
    ].filter(Boolean);
    await ctx.db.insert("auditLogs", {
      organizationId: user.organizationId,
      userId: user._id,
      action: "CheckIn",
      entityType: "distributionRecords",
      entityId: recordId,
      details: `Checked in at the check-in screen. ${notes.join("; ")}`,
      locationId: distribution.locationId,
      createdAt: now,
    });

    return {
      status: "recorded" as const,
      recordId,
      clientId: client._id,
      clientCode: clientCode ?? null,
      createdClient,
      needsReview,
    };
  },
});

/** Takes back a check-in made by mistake, within 15 minutes, before any food is logged against it. */
export const undoVisit = mutation({
  args: { recordId: v.id("distributionRecords") },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, CHECK_IN_ROLES);
    const { record, distribution } = await getOrgDistributionRecord(ctx, user, args.recordId);
    if (record.checkedInById !== user._id && !SESSION_ROLES.includes(user.role)) {
      throw new Error("UNAUTHORIZED_ROLE: Only the person who checked this family in, or a lead, can undo it.");
    }
    if (record.status !== "CheckedIn" || Date.now() - record.createdAt > UNDO_WINDOW_MS) {
      throw new Error("UNDO_NOT_ALLOWED: This check-in can no longer be undone here.");
    }
    const lineItem = await ctx.db
      .query("distributionLineItems")
      .withIndex("by_distributionRecordId", (q) => q.eq("distributionRecordId", record._id))
      .first();
    if (lineItem) throw new Error("UNDO_NOT_ALLOWED: Food has already been logged for this visit.");

    const now = Date.now();
    await ctx.db.patch(record._id, { status: "NoShow", notes: "Check-in undone at the check-in screen" });

    const client = await ctx.db.get(record.clientId);
    if (client && client.lastVisitAt === record.checkedInAt) {
      const earlier = await ctx.db
        .query("distributionRecords")
        .withIndex("by_clientId", (q) => q.eq("clientId", client._id))
        .order("desc")
        .take(20);
      const previous = earlier.find((r) => r._id !== record._id && r.status !== "NoShow");
      await ctx.db.patch(client._id, {
        lastVisitAt: previous?.checkedInAt ?? record.clientLastVisitAtBefore,
        updatedAt: now,
      });
    }

    await ctx.db.insert("auditLogs", {
      organizationId: user.organizationId,
      userId: user._id,
      action: "StatusChange",
      entityType: "distributionRecords",
      entityId: record._id,
      details: "Undid a check-in from the check-in screen",
      locationId: distribution.locationId,
      createdAt: now,
    });
    return record._id;
  },
});

// ── TEFAP ───────────────────────────────────────────────────────────────

/** Records a TEFAP self-declaration for a client (from check-in or the client page). */
export const recordTefapDeclaration = mutation({
  args: {
    clientId: v.id("clients"),
    signedAt: v.number(),
    householdSize: v.number(),
    incomeAtOrBelowThreshold: v.boolean(),
    programs: v.array(tefapProgramValidator),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, TEFAP_ROLES);
    const client = assertSameOrg(user, await ctx.db.get(args.clientId));
    const org = await ctx.db.get(user.organizationId);
    const now = Date.now();
    const updated = await applyTefapDeclaration(ctx, user, org, client, args, now);
    return { tefapStatus: tefapStatus(updated, now), tefapExpiresAt: updated.tefapExpiresAt ?? null };
  },
});

/** TEFAP details for the client page. Status only for Volunteers. */
export const tefapForClient = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, TEFAP_ROLES);
    const client = assertSameOrg(user, await ctx.db.get(args.clientId));
    const org = await ctx.db.get(user.organizationId);
    const now = Date.now();
    const status = tefapStatus(client, now);
    const limits = org?.tefapIncomeLimits ?? [];
    if (user.role === "Volunteer") {
      return { status, signedAt: client.tefapSignedAt ?? null, expiresAt: client.tefapExpiresAt ?? null, details: null, limits };
    }
    return {
      status,
      signedAt: client.tefapSignedAt ?? null,
      expiresAt: client.tefapExpiresAt ?? null,
      details: {
        householdSize: client.tefapHouseholdSize ?? null,
        incomeAtOrBelowThreshold: client.tefapIncomeAtOrBelowThreshold ?? null,
        programs: client.tefapPrograms ?? [],
      },
      limits,
    };
  },
});

// ── Client cards ────────────────────────────────────────────────────────

/** What the printable client card shows: name, card code and organization. */
export const clientCard = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, TEFAP_ROLES);
    const client = assertSameOrg(user, await ctx.db.get(args.clientId));
    const org = await ctx.db.get(user.organizationId);
    return {
      firstName: client.firstName,
      lastName: client.lastName,
      clientCode: client.clientCode ?? null,
      organizationName: org?.name ?? "",
      organizationPhone: org?.phone ?? "",
    };
  },
});

/** Gives an older client a card code if they don't have one yet. */
export const ensureClientCode = mutation({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const user = await getCurrentUser(ctx);
    assertRole(user, TEFAP_ROLES);
    const client = assertSameOrg(user, await ctx.db.get(args.clientId));
    if (client.clientCode) return client.clientCode;
    const clientCode = await generateUniqueClientCode(ctx, user.organizationId);
    await ctx.db.patch(client._id, {
      clientCode,
      searchText: buildClientSearchText({ ...client, clientCode }),
      updatedAt: Date.now(),
    });
    return clientCode;
  },
});

// ── Maintenance ─────────────────────────────────────────────────────────

/**
 * Fills in card codes and search text for clients created before check-in
 * search existed. Run once per deployment; it schedules itself page by page:
 *   npx convex run checkIn:backfillClientFields '{}' --prod
 */
export const backfillClientFields = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<{ updated: number; done: boolean }> => {
    const page = await ctx.db.query("clients").paginate({ numItems: 100, cursor: args.cursor ?? null });
    let updated = 0;
    for (const client of page.page) {
      const clientCode = client.clientCode ?? (await generateUniqueClientCode(ctx, client.organizationId));
      const searchText = buildClientSearchText({ ...client, clientCode });
      if (client.clientCode !== clientCode || client.searchText !== searchText) {
        await ctx.db.patch(client._id, { clientCode, searchText });
        updated++;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.checkIn.backfillClientFields, { cursor: page.continueCursor });
    }
    return { updated, done: page.isDone };
  },
});

