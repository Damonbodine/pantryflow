"use client";

import { cn } from "@/lib/utils";
import { TEFAP_PROGRAMS } from "@/lib/checkin/rules";
import type { TefapProgram } from "@/lib/checkin/device";

export type TefapDraft = {
  signedOn: string; // yyyy-mm-dd, local
  incomeAtOrBelowThreshold: boolean | null;
  programs: TefapProgram[];
};

export function todayInputValue(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function emptyTefapDraft(): TefapDraft {
  return { signedOn: todayInputValue(), incomeAtOrBelowThreshold: null, programs: [] };
}

/** Local midday of the chosen day, so the date doesn't shift across time zones. */
export function signedAtFromDraft(draft: TefapDraft): number {
  const [y, m, d] = draft.signedOn.split("-").map(Number);
  if (!y || !m || !d) return Date.now();
  return Math.min(Date.now(), new Date(y, m - 1, d, 12).getTime());
}

export function draftIsComplete(draft: TefapDraft): boolean {
  return draft.incomeAtOrBelowThreshold !== null || draft.programs.length > 0;
}

type Limit = { householdSize: number; annualIncome: number };

/** The org's entered income limit for a household size, if an Admin set one. */
export function incomeLimitFor(size: number, limits: Limit[], perAdditional: number | null): number | null {
  const exact = limits.find((l) => l.householdSize === size);
  if (exact) return exact.annualIncome;
  if (limits.length === 0) return null;
  const largest = limits.reduce((a, b) => (b.householdSize > a.householdSize ? b : a));
  if (size > largest.householdSize && perAdditional) {
    return largest.annualIncome + (size - largest.householdSize) * perAdditional;
  }
  return null;
}

const money = (n: number) => n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/**
 * TEFAP self-declaration: date signed, income at or below the state threshold
 * (yes/no, never the amount), or participation in a qualifying program.
 */
export function TefapDeclarationFields({
  value,
  onChange,
  householdSize,
  limits,
  perAdditional,
  note,
}: {
  value: TefapDraft;
  onChange: (next: TefapDraft) => void;
  householdSize: number;
  limits: Limit[];
  perAdditional: number | null;
  note: string | null;
}) {
  const limit = incomeLimitFor(householdSize, limits, perAdditional);
  const toggleProgram = (p: TefapProgram) =>
    onChange({
      ...value,
      programs: value.programs.includes(p) ? value.programs.filter((x) => x !== p) : [...value.programs, p],
    });

  return (
    <div className="space-y-4 rounded-xl border border-border bg-background/50 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium" htmlFor="tefap-signed">
          Signed on
        </label>
        <input
          id="tefap-signed"
          type="date"
          value={value.signedOn}
          max={todayInputValue()}
          onChange={(e) => onChange({ ...value, signedOn: e.target.value })}
          className="h-11 rounded-lg border border-input bg-transparent px-3 text-base"
        />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">
          Household income at or below the threshold?
          {limit !== null && (
            <span className="ml-1 font-normal text-muted-foreground">
              (household of {householdSize}: {money(limit)} a year, from your settings)
            </span>
          )}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {[true, false].map((answer) => (
            <button
              key={String(answer)}
              type="button"
              onClick={() =>
                onChange({ ...value, incomeAtOrBelowThreshold: value.incomeAtOrBelowThreshold === answer ? null : answer })
              }
              className={cn(
                "h-12 rounded-lg border text-base font-medium transition active:scale-[0.98]",
                value.incomeAtOrBelowThreshold === answer
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border bg-secondary/40"
              )}
            >
              {answer ? "Yes" : "No"}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Or the household takes part in</p>
        <div className="flex flex-wrap gap-2">
          {TEFAP_PROGRAMS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => toggleProgram(p)}
              aria-pressed={value.programs.includes(p)}
              className={cn(
                "h-11 rounded-full border px-4 text-sm font-medium transition active:scale-95",
                value.programs.includes(p) ? "border-primary bg-primary/15 text-primary" : "border-border bg-secondary/40"
              )}
            >
              {p === "Other" ? "Other state program" : p}
            </button>
          ))}
        </div>
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {limit === null && (
        <p className="text-xs text-muted-foreground">
          No income limits entered yet. An Admin can add your state&apos;s figures in Settings.
        </p>
      )}
    </div>
  );
}
