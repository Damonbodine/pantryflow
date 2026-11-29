import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery, MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { getCurrentUser as requireActiveUser, getUserRecord, assertRole, assertSameOrg, ActiveUser } from "./lib/auth";

const roleValidator = v.union(
  v.literal("Admin"),
  v.literal("PantryManager"),
  v.literal("VolunteerLead"),
  v.literal("Volunteer"),
  v.literal("ClientServices")
);

async function assertLocationsInOrg(ctx: MutationCtx, user: ActiveUser, ids: Id<"locations">[]) {
  for (const id of ids) {
    assertSameOrg(user, await ctx.db.get(id));
  }
}

// The signed-in person's own record, active or not, so the app can show a
// "Waiting for access" screen. Null before their first sign-in sync.
export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    return await getUserRecord(ctx);
  },
});

export const list = query({
  args: {
    role: v.optional(roleValidator),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    assertRole(currentUser, ["Admin", "PantryManager", "VolunteerLead", "ClientServices"]);

    let users = await ctx.db
      .query("users")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", currentUser.organizationId))
      .collect();
    if (args.role !== undefined) {
      users = users.filter((u) => u.role === args.role);
    }
    if (args.isActive !== undefined) {
      users = users.filter((u) => u.isActive === args.isActive);
    }
    return users;
  },
});

export const getById = query({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    return assertSameOrg(currentUser, await ctx.db.get(args.id));
  },
});

// Creates or refreshes the signed-in user's own record from the verified Clerk
// identity. The browser can't choose the Clerk ID, email, role or organization.
// New accounts start as an inactive Volunteer with no organization, and wait
// for an Admin to add them.
export const upsertCurrentUser = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("UNAUTHENTICATED: You must be logged in to perform this action.");

    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();

    const email = (identity.email ?? "").toLowerCase();
    const name =
      identity.name ||
      [identity.givenName, identity.familyName].filter(Boolean).join(" ") ||
      email ||
      "New user";
    const now = Date.now();

    if (existing) {
      await ctx.db.patch(existing._id, {
        ...(email ? { email } : {}),
        ...(identity.pictureUrl !== undefined ? { avatarUrl: identity.pictureUrl } : {}),
        lastLoginAt: now,
        updatedAt: now,
      });
      return existing._id;
    }

    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      name,
      email,
      avatarUrl: identity.pictureUrl,
      role: "Volunteer",
      isActive: false,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    });
  },
});

// Admin only: add someone who has signed in but has no organization yet to
// the Admin's own organization, with a role, and activate them.
export const addToMyOrganization = mutation({
  args: {
    email: v.string(),
    role: roleValidator,
    assignedLocationIds: v.optional(v.array(v.id("locations"))),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    assertRole(currentUser, ["Admin"]);

    const email = args.email.trim().toLowerCase();
    const matches = (
      await ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", email))
        .collect()
    ).filter((u) => u.organizationId === undefined);
    if (matches.length !== 1) {
      throw new Error(
        "ENTITY_NOT_FOUND: No one with that email is waiting for access. Ask them to sign in once first."
      );
    }
    if (args.assignedLocationIds) {
      await assertLocationsInOrg(ctx, currentUser, args.assignedLocationIds);
    }

    const target = matches[0];
    const now = Date.now();
    await ctx.db.patch(target._id, {
      organizationId: currentUser.organizationId,
      role: args.role,
      isActive: true,
      ...(args.assignedLocationIds ? { assignedLocationIds: args.assignedLocationIds } : {}),
      updatedAt: now,
    });

    await ctx.db.insert("auditLogs", {
      organizationId: currentUser.organizationId,
      userId: currentUser._id,
      action: "Create",
      entityType: "users",
      entityId: target._id,
      details: `Added ${target.name} to the organization as ${args.role}`,
      createdAt: now,
    });

    return target._id;
  },
});

// Profile edits: anyone can edit their own name, phone, avatar and bio. Only an
// Admin can edit someone else in their organization or change location
// assignments. Email comes from Clerk and isn't editable here.
export const update = mutation({
  args: {
    id: v.id("users"),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    bio: v.optional(v.string()),
    assignedLocationIds: v.optional(v.array(v.id("locations"))),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    assertSameOrg(currentUser, await ctx.db.get(args.id));

    if (currentUser.role !== "Admin" && currentUser._id !== args.id) {
      throw new Error("UNAUTHORIZED_ROLE: You do not have permission to perform this action.");
    }
    if (args.assignedLocationIds !== undefined) {
      if (currentUser.role !== "Admin") {
        throw new Error("UNAUTHORIZED_ROLE: Only Admin can update location assignments.");
      }
      await assertLocationsInOrg(ctx, currentUser, args.assignedLocationIds);
    }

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
      entityType: "users",
      entityId: id,
      details: `Updated user fields: ${Object.keys(updates).filter((k) => k !== "updatedAt").join(", ")}`,
      createdAt: Date.now(),
    });

    return id;
  },
});

export const updateRole = mutation({
  args: {
    id: v.id("users"),
    role: roleValidator,
    assignedLocationIds: v.optional(v.array(v.id("locations"))),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    assertRole(currentUser, ["Admin"]);

    const target = assertSameOrg(currentUser, await ctx.db.get(args.id));
    if (target._id === currentUser._id && args.role !== "Admin") {
      throw new Error("UNAUTHORIZED_ROLE: You can't remove your own admin access.");
    }

    const updates: Record<string, unknown> = {
      role: args.role,
      updatedAt: Date.now(),
    };
    if (args.assignedLocationIds !== undefined) {
      await assertLocationsInOrg(ctx, currentUser, args.assignedLocationIds);
      updates.assignedLocationIds = args.assignedLocationIds;
    }

    await ctx.db.patch(args.id, updates);

    await ctx.db.insert("auditLogs", {
      organizationId: currentUser.organizationId,
      userId: currentUser._id,
      action: "Update",
      entityType: "users",
      entityId: args.id,
      details: `Changed role from ${target.role} to ${args.role}`,
      createdAt: Date.now(),
    });

    return args.id;
  },
});

export const setActive = mutation({
  args: { id: v.id("users"), isActive: v.boolean() },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    assertRole(currentUser, ["Admin"]);

    const target = assertSameOrg(currentUser, await ctx.db.get(args.id));
    if (target._id === currentUser._id) {
      throw new Error("UNAUTHORIZED_ROLE: You can't change your own access.");
    }

    await ctx.db.patch(args.id, { isActive: args.isActive, updatedAt: Date.now() });

    await ctx.db.insert("auditLogs", {
      organizationId: currentUser.organizationId,
      userId: currentUser._id,
      action: "Update",
      entityType: "users",
      entityId: args.id,
      details: `${args.isActive ? "Activated" : "Deactivated"} user ${target.name}`,
      createdAt: Date.now(),
    });

    return args.id;
  },
});

export const deactivate = mutation({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    assertRole(currentUser, ["Admin"]);

    const target = assertSameOrg(currentUser, await ctx.db.get(args.id));
    if (target._id === currentUser._id) {
      throw new Error("UNAUTHORIZED_ROLE: You can't change your own access.");
    }

    await ctx.db.patch(args.id, { isActive: false, updatedAt: Date.now() });

    await ctx.db.insert("auditLogs", {
      organizationId: currentUser.organizationId,
      userId: currentUser._id,
      action: "Update",
      entityType: "users",
      entityId: args.id,
      details: `Deactivated user ${target.name}`,
      createdAt: Date.now(),
    });

    return args.id;
  },
});

// Used by AI actions: throws unless the caller is an active user with one of
// the given roles (any role if none are given).
export const assertAiCaller = internalQuery({
  args: { roles: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const currentUser = await requireActiveUser(ctx);
    if (args.roles) assertRole(currentUser, args.roles);
    return currentUser._id;
  },
});

// Bootstrap the first Admin. Not callable from the browser; run it from the
// Convex CLI after that person has signed in once:
//   npx convex run users:activateAdmin '{"email":"you@example.org"}' --prod
// If the deployment has exactly one organization they join it; otherwise pass
// organizationId (create one first with organizations:create).
export const activateAdmin = internalMutation({
  args: { email: v.string(), organizationId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const matches = (await ctx.db.query("users").collect()).filter(
      (u) => u.email.toLowerCase() === email
    );
    if (matches.length !== 1) {
      throw new Error(`Expected one user with that email, found ${matches.length}`);
    }
    const user = matches[0];

    let organizationId = args.organizationId ?? user.organizationId;
    if (organizationId === undefined) {
      const orgs = await ctx.db.query("organizations").take(2);
      if (orgs.length !== 1) {
        throw new Error(
          orgs.length === 0
            ? "No organization exists yet. Run organizations:create first, then pass its id as organizationId."
            : "More than one organization exists. Pass organizationId."
        );
      }
      organizationId = orgs[0]._id;
    }
    if (!(await ctx.db.get(organizationId))) throw new Error("Organization not found");
    if (user.organizationId !== undefined && user.organizationId !== organizationId) {
      throw new Error("That user already belongs to a different organization.");
    }

    await ctx.db.patch(user._id, { role: "Admin", isActive: true, organizationId, updatedAt: Date.now() });
    return user._id;
  },
});
