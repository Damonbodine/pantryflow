import { v } from "convex/values";

// Kept free of other imports so the schema can use these without a cycle.

// Programs whose participation can qualify a household for TEFAP. Which ones a
// state accepts varies; confirm the list with your state agency or food bank.
export const tefapProgramValidator = v.union(
  v.literal("SNAP"),
  v.literal("WIC"),
  v.literal("Medicaid"),
  v.literal("SSI"),
  v.literal("TANF"),
  v.literal("Other")
);

// Check-in rules a staff member overrode, with a reason, to record a visit.
export const overrideRuleValidator = v.union(
  v.literal("VisitFrequency"),
  v.literal("AlreadyCheckedIn"),
  v.literal("Ineligible")
);
