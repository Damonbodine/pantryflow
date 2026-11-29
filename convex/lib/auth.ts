import { QueryCtx, MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";

/** A user an Admin has activated and placed in an organization. */
export type ActiveUser = Doc<"users"> & { organizationId: Id<"organizations"> };

const NOT_FOUND = "ENTITY_NOT_FOUND: The requested record was not found.";

/** The signed-in person's own user record, whatever its status, or null. */
export async function getUserRecord(ctx: QueryCtx | MutationCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .unique();
}

/**
 * The signed-in, active user with an organization. Throws for anyone who is
 * signed out, has no user record yet, is waiting for access, or was deactivated.
 */
export async function getCurrentUser(ctx: QueryCtx | MutationCtx): Promise<ActiveUser> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("UNAUTHENTICATED: You must be logged in to perform this action.");
  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .unique();
  if (!user) throw new Error("UNAUTHENTICATED: User record not found for authenticated identity.");
  if (!user.isActive || !user.organizationId) {
    throw new Error("ACCOUNT_INACTIVE: Your account is waiting for an administrator to give you access.");
  }
  return user as ActiveUser;
}

export function assertRole(user: Doc<"users">, allowedRoles: string[]): void {
  if (!user.isActive || !allowedRoles.includes(user.role)) {
    throw new Error("UNAUTHORIZED_ROLE: You do not have permission to perform this action.");
  }
}

export function assertLocationAccess(user: Doc<"users">, locationId: string): void {
  if (user.role === "Admin") return;
  const assigned = user.assignedLocationIds ?? [];
  if (!assigned.some((id) => id === locationId)) {
    throw new Error("LOCATION_NOT_ASSIGNED: You are not assigned to this location and cannot perform operations on its records.");
  }
}

/** Returns the record if it belongs to the caller's organization, else throws not found. */
export function assertSameOrg<T extends { organizationId?: Id<"organizations"> }>(
  user: ActiveUser,
  doc: T | null
): T {
  if (!doc || doc.organizationId !== user.organizationId) throw new Error(NOT_FOUND);
  return doc;
}

/** True if the record belongs to the caller's organization. */
export function inSameOrg(user: ActiveUser, doc: { organizationId?: Id<"organizations"> } | null): boolean {
  return !!doc && doc.organizationId === user.organizationId;
}

/** A distribution in the caller's organization, or throws not found. */
export async function getOrgDistribution(
  ctx: QueryCtx | MutationCtx,
  user: ActiveUser,
  distributionId: Id<"distributions">
) {
  return assertSameOrg(user, await ctx.db.get(distributionId));
}

/** A distribution record (and its distribution) in the caller's organization, or throws. */
export async function getOrgDistributionRecord(
  ctx: QueryCtx | MutationCtx,
  user: ActiveUser,
  recordId: Id<"distributionRecords">
) {
  const record = await ctx.db.get(recordId);
  if (!record) throw new Error(NOT_FOUND);
  const distribution = await getOrgDistribution(ctx, user, record.distributionId);
  return { record, distribution };
}
