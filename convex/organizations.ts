import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { getCurrentUser, assertRole } from "./lib/auth";

export const get = query({
  args: {},
  handler: async (ctx) => {
    const currentUser = await getCurrentUser(ctx);
    const org = await ctx.db.get(currentUser.organizationId);
    if (!org) throw new Error("ENTITY_NOT_FOUND: The requested record was not found.");
    return org;
  },
});

export const update = mutation({
  args: {
    id: v.id("organizations"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    address: v.optional(v.string()),
    city: v.optional(v.string()),
    state: v.optional(v.string()),
    zipCode: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    website: v.optional(v.string()),
    taxId: v.optional(v.string()),
    defaultVisitFrequencyDays: v.optional(v.number()),
    allowVolunteerQuickAdd: v.optional(v.boolean()),
    defaultPoundsPerHousehold: v.optional(v.number()),
    tefapRenewalMonths: v.optional(v.number()),
    tefapIncomeLimits: v.optional(v.array(v.object({ householdSize: v.number(), annualIncome: v.number() }))),
    tefapIncomeLimitPerAdditionalMember: v.optional(v.number()),
    tefapThresholdNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const currentUser = await getCurrentUser(ctx);
    assertRole(currentUser, ["Admin"]);

    if (args.defaultVisitFrequencyDays !== undefined && (!Number.isInteger(args.defaultVisitFrequencyDays) || args.defaultVisitFrequencyDays < 0 || args.defaultVisitFrequencyDays > 365)) {
      throw new Error("INVALID_SETTING: Visit frequency must be a whole number of days from 0 to 365.");
    }
    if (args.defaultPoundsPerHousehold !== undefined && (!Number.isFinite(args.defaultPoundsPerHousehold) || args.defaultPoundsPerHousehold < 0 || args.defaultPoundsPerHousehold > 500)) {
      throw new Error("INVALID_SETTING: Default pounds per household must be between 0 and 500.");
    }
    if (args.tefapRenewalMonths !== undefined && (!Number.isInteger(args.tefapRenewalMonths) || args.tefapRenewalMonths < 1 || args.tefapRenewalMonths > 36)) {
      throw new Error("INVALID_SETTING: TEFAP renewal must be 1 to 36 months.");
    }
    if (args.tefapIncomeLimits !== undefined) {
      if (args.tefapIncomeLimits.length > 20) throw new Error("INVALID_SETTING: Enter at most 20 household sizes.");
      for (const row of args.tefapIncomeLimits) {
        if (!Number.isInteger(row.householdSize) || row.householdSize < 1 || row.householdSize > 20 || !Number.isFinite(row.annualIncome) || row.annualIncome < 0) {
          throw new Error("INVALID_SETTING: Each income limit needs a household size from 1 to 20 and an amount of 0 or more.");
        }
      }
    }
    if (args.tefapThresholdNote !== undefined && args.tefapThresholdNote.length > 500) {
      throw new Error("INVALID_SETTING: Keep the threshold note under 500 characters.");
    }

    if (args.id !== currentUser.organizationId) {
      throw new Error("ENTITY_NOT_FOUND: The requested record was not found.");
    }
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("ENTITY_NOT_FOUND: The requested record was not found.");

    const { id, ...fields } = args;
    const updates: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(fields)) {
      if (val !== undefined) updates[key] = val;
    }
    updates.updatedAt = Date.now();

    await ctx.db.patch(id, updates);

    await ctx.db.insert("auditLogs", {
      organizationId: currentUser.organizationId,
      userId: currentUser._id,
      action: "Update",
      entityType: "organizations",
      entityId: id,
      details: `Updated organization fields: ${Object.keys(updates).filter((k) => k !== "updatedAt").join(", ")}`,
      createdAt: Date.now(),
    });

    return id;
  },
});

// Create an organization for a fresh deployment. Not callable from the browser:
//   npx convex run organizations:create '{"name":"Your Food Bank"}' --prod
// Fill in the rest of the details afterwards.
export const create = internalMutation({
  args: {
    name: v.string(),
    address: v.optional(v.string()),
    city: v.optional(v.string()),
    state: v.optional(v.string()),
    zipCode: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    defaultVisitFrequencyDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("organizations", {
      name: args.name,
      address: args.address ?? "",
      city: args.city ?? "",
      state: args.state ?? "",
      zipCode: args.zipCode ?? "",
      phone: args.phone ?? "",
      email: args.email ?? "",
      defaultVisitFrequencyDays: args.defaultVisitFrequencyDays ?? 14,
      createdAt: now,
      updatedAt: now,
    });
  },
});
