import { MutationCtx } from "../_generated/server";
import { Id } from "../_generated/dataModel";

// Card codes use an alphabet without look-alikes (no 0/O, 1/I/L), so a code
// read off a worn card or spoken aloud is hard to get wrong. 31^6 is about
// 887 million codes per organization.
export const CLIENT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CLIENT_CODE_LENGTH = 6;

/** Upper-cases and strips spaces and dashes, so "k7m-3qp" matches "K7M3QP". */
export function normalizeClientCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-_.]/g, "");
}

export function looksLikeClientCode(raw: string): boolean {
  const code = normalizeClientCode(raw);
  if (code.length !== CLIENT_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!CLIENT_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

export function phoneDigits(phone: string | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}

/**
 * The text the client search index matches against: names, phone digits (full,
 * without country code, last 7 and last 4) and the card code, lower-cased.
 */
export function buildClientSearchText(fields: {
  firstName: string;
  lastName: string;
  phone?: string;
  clientCode?: string;
}): string {
  const digits = phoneDigits(fields.phone);
  const phoneTokens = new Set<string>();
  if (digits.length > 0) {
    phoneTokens.add(digits);
    if (digits.length === 11 && digits.startsWith("1")) phoneTokens.add(digits.slice(1));
    if (digits.length > 7) phoneTokens.add(digits.slice(-7));
    if (digits.length > 4) phoneTokens.add(digits.slice(-4));
  }
  return [fields.firstName, fields.lastName, ...phoneTokens, fields.clientCode ?? ""]
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function randomCode(): string {
  let code = "";
  for (let i = 0; i < CLIENT_CODE_LENGTH; i++) {
    code += CLIENT_CODE_ALPHABET[Math.floor(Math.random() * CLIENT_CODE_ALPHABET.length)];
  }
  return code;
}

/** A card code not yet used in this organization. */
export async function generateUniqueClientCode(
  ctx: MutationCtx,
  organizationId: Id<"organizations">
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomCode();
    const taken = await ctx.db
      .query("clients")
      .withIndex("by_organizationId_and_clientCode", (q) =>
        q.eq("organizationId", organizationId).eq("clientCode", code)
      )
      .first();
    if (!taken) return code;
  }
  throw new Error("CLIENT_CODE_UNAVAILABLE: Could not assign a client card code. Please try again.");
}
