"use client";

import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export type Household = { children: number; adults: number; seniors: number };

const ROWS: { key: keyof Household; label: string; hint: string }[] = [
  { key: "children", label: "Children", hint: "0-17" },
  { key: "adults", label: "Adults", hint: "18-59" },
  { key: "seniors", label: "Seniors", hint: "60+" },
];

const MAX = 30;

/** Three big plus/minus counters for the TEFAP age brackets. */
export function HouseholdStepper({
  value,
  onChange,
  compact = false,
}: {
  value: Household;
  onChange: (next: Household) => void;
  compact?: boolean;
}) {
  const total = value.children + value.adults + value.seniors;
  const set = (key: keyof Household, n: number) => {
    const next = { ...value, [key]: Math.max(0, Math.min(MAX, n)) };
    onChange(next);
  };
  return (
    <div className="space-y-2">
      <div className={cn("grid gap-2", compact ? "grid-cols-3" : "grid-cols-1 sm:grid-cols-3")}>
        {ROWS.map((row) => (
          <div
            key={row.key}
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 p-2"
          >
            <button
              type="button"
              aria-label={`One fewer ${row.label.toLowerCase()}`}
              onClick={() => set(row.key, value[row.key] - 1)}
              disabled={value[row.key] === 0}
              className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground transition active:scale-95 disabled:opacity-30"
            >
              <Minus className="size-5" />
            </button>
            <div className="min-w-0 text-center">
              <div className="text-3xl font-bold tabular-nums leading-none" aria-live="polite">
                {value[row.key]}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {row.label} <span className="opacity-70">{row.hint}</span>
              </div>
            </div>
            <button
              type="button"
              aria-label={`One more ${row.label.toLowerCase()}`}
              onClick={() => set(row.key, value[row.key] + 1)}
              disabled={value[row.key] >= MAX}
              className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground transition active:scale-95 disabled:opacity-30"
            >
              <Plus className="size-5" />
            </button>
          </div>
        ))}
      </div>
      <p className={cn("text-sm", total === 0 ? "text-destructive" : "text-muted-foreground")}>
        {total === 0 ? "Add at least one person." : `Household of ${total}`}
      </p>
    </div>
  );
}
