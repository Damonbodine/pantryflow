"use client";

import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../convex/_generated/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/shared/LoadingSkeleton";
import { toast } from "sonner";
import { errorMessage } from "@/lib/checkin/rules";

const inputClass = "h-10 w-full rounded-lg border border-input bg-transparent px-3 text-base";
const HOUSEHOLD_SIZES = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * Admin settings for check-in and TEFAP.
 *
 * TEFAP income limits are NOT built in. Each state agency publishes its own
 * figures (often a percentage of the federal poverty guidelines) and updates
 * them yearly. Admins enter them here; confirm every number with your state
 * agency or partner food bank before relying on it.
 */
export function OrganizationSettings() {
  const org = useAuthedQuery(api.organizations.get);
  const update = useMutation(api.organizations.update);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  const [frequency, setFrequency] = useState("14");
  const [quickAdd, setQuickAdd] = useState(false);
  const [pounds, setPounds] = useState("");
  const [renewal, setRenewal] = useState("12");
  const [limits, setLimits] = useState<Record<number, string>>({});
  const [perAdditional, setPerAdditional] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!org || loaded) return;
    setFrequency(String(org.defaultVisitFrequencyDays));
    setQuickAdd(org.allowVolunteerQuickAdd === true);
    setPounds(org.defaultPoundsPerHousehold ? String(org.defaultPoundsPerHousehold) : "");
    setRenewal(String(org.tefapRenewalMonths ?? 12));
    const map: Record<number, string> = {};
    for (const row of org.tefapIncomeLimits ?? []) map[row.householdSize] = String(row.annualIncome);
    setLimits(map);
    setPerAdditional(org.tefapIncomeLimitPerAdditionalMember ? String(org.tefapIncomeLimitPerAdditionalMember) : "");
    setNote(org.tefapThresholdNote ?? "");
    setLoaded(true);
  }, [org, loaded]);

  if (!org) return <LoadingSkeleton variant="form" />;

  const save = async () => {
    setSaving(true);
    try {
      const incomeRows = HOUSEHOLD_SIZES.filter((size) => (limits[size] ?? "").trim() !== "").map((size) => ({
        householdSize: size,
        annualIncome: Number(limits[size]),
      }));
      if (incomeRows.some((r) => !Number.isFinite(r.annualIncome) || r.annualIncome < 0)) {
        throw new Error("INVALID_SETTING: Income limits must be numbers.");
      }
      await update({
        id: org._id,
        defaultVisitFrequencyDays: Math.round(Number(frequency)),
        allowVolunteerQuickAdd: quickAdd,
        defaultPoundsPerHousehold: pounds.trim() === "" ? 0 : Number(pounds),
        tefapRenewalMonths: Math.round(Number(renewal)),
        tefapIncomeLimits: incomeRows,
        ...(perAdditional.trim() !== "" ? { tefapIncomeLimitPerAdditionalMember: Number(perAdditional) } : {}),
        tefapThresholdNote: note.trim(),
      });
      toast.success("Settings saved");
    } catch (err) {
      toast.error("Couldn't save", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-muted-foreground">Check-in rules and TEFAP settings for {org.name}.</p>
      </div>

      <Card className="shadow-warm">
        <CardHeader>
          <CardTitle>Check-in</CardTitle>
          <CardDescription>Applies to every location in your organization.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <label className="block space-y-1">
            <span className="text-sm font-medium">One visit every how many days?</span>
            <input
              type="number"
              min={0}
              max={365}
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
              className={`${inputClass} max-w-40`}
            />
            <span className="block text-xs text-muted-foreground">
              Check-in warns and asks staff for a reason when a household comes back sooner. 0 turns the rule off. A
              client&apos;s own override (on their record) wins.
            </span>
          </label>

          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={quickAdd}
              onChange={(e) => setQuickAdd(e.target.checked)}
              className="mt-1 size-5 accent-[var(--color-primary)]"
            />
            <span>
              <span className="block text-sm font-medium">Let Volunteer Leads and Volunteers add new clients at check-in</span>
              <span className="block text-xs text-muted-foreground">
                Admins and Pantry Managers can always. New clients start as Pending for Client Services to complete.
              </span>
            </span>
          </label>

          <label className="block space-y-1">
            <span className="text-sm font-medium">Default pounds per household (optional)</span>
            <input
              inputMode="decimal"
              value={pounds}
              onChange={(e) => setPounds(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="e.g. 30"
              className={`${inputClass} max-w-40`}
            />
            <span className="block text-xs text-muted-foreground">
              Prefills the pounds field at check-in if you hand out standard boxes. Leave blank to enter weights by hand.
            </span>
          </label>
        </CardContent>
      </Card>

      <Card className="shadow-warm">
        <CardHeader>
          <CardTitle>TEFAP</CardTitle>
          <CardDescription>
            Enter your state&apos;s current income limits. PantryFlow doesn&apos;t ship these figures: confirm them with
            your state agency or partner food bank, and update them when they change (usually each July).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <label className="block space-y-1">
            <span className="text-sm font-medium">Self-declaration renews every (months)</span>
            <input
              type="number"
              min={1}
              max={36}
              value={renewal}
              onChange={(e) => setRenewal(e.target.value)}
              className={`${inputClass} max-w-40`}
            />
          </label>

          <div className="space-y-2">
            <p className="text-sm font-medium">Annual income limit by household size</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {HOUSEHOLD_SIZES.map((size) => (
                <label key={size} className="space-y-1">
                  <span className="text-xs text-muted-foreground">Household of {size}</span>
                  <input
                    inputMode="decimal"
                    value={limits[size] ?? ""}
                    onChange={(e) => setLimits((l) => ({ ...l, [size]: e.target.value.replace(/[^\d.]/g, "") }))}
                    placeholder="$ per year"
                    className={inputClass}
                  />
                </label>
              ))}
            </div>
            <label className="block max-w-xs space-y-1">
              <span className="text-xs text-muted-foreground">Each additional person</span>
              <input
                inputMode="decimal"
                value={perAdditional}
                onChange={(e) => setPerAdditional(e.target.value.replace(/[^\d.]/g, ""))}
                placeholder="$ per year"
                className={inputClass}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-sm font-medium">Source note</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 500))}
              rows={2}
              placeholder="e.g. State TEFAP limits effective July 1, confirmed with our food bank on ..."
              className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base"
            />
            <span className="block text-xs text-muted-foreground">Shown to staff at check-in and on the monthly report.</span>
          </label>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button size="lg" onClick={save} disabled={saving}>
          {saving ? "Saving..." : "Save settings"}
        </Button>
      </div>
    </div>
  );
}
