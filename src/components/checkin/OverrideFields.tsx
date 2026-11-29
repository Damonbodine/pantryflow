"use client";

import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Warning } from "@/lib/checkin/rules";

const QUICK_REASONS = ["Emergency need", "Lead approved", "Household changed", "Missed last visit's food", "Data entry error"];

/** Shows the rules a visit breaks and asks for the staff reason to go ahead. */
export function OverrideFields({
  warnings,
  reason,
  onReasonChange,
}: {
  warnings: Warning[];
  reason: string;
  onReasonChange: (reason: string) => void;
}) {
  if (warnings.length === 0) return null;
  return (
    <div className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
      {warnings.map((w) => (
        <div key={w.rule} className="flex gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold text-warning">{w.title}</p>
            <p className="text-sm text-foreground/80">{w.detail}</p>
          </div>
        </div>
      ))}
      <div className="space-y-2">
        <p className="text-sm font-medium">Reason to check in anyway (required)</p>
        <div className="flex flex-wrap gap-2">
          {QUICK_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onReasonChange(r)}
              className={cn(
                "h-10 rounded-full border px-3 text-sm transition active:scale-95",
                reason === r ? "border-warning bg-warning/20 text-warning" : "border-border bg-background/60"
              )}
            >
              {r}
            </button>
          ))}
        </div>
        <textarea
          value={reason}
          onChange={(e) => onReasonChange(e.target.value.slice(0, 500))}
          rows={2}
          placeholder="Or type a reason"
          className="w-full rounded-lg border border-input bg-background/60 px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </div>
    </div>
  );
}
