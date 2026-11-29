"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, ClipboardCheck, Languages, Loader2, UserPlus, Utensils } from "lucide-react";
import { cn } from "@/lib/utils";
import { HouseholdStepper, type Household } from "./HouseholdStepper";
import { TefapBadge } from "./TefapBadge";
import {
  TefapDeclarationFields,
  draftIsComplete,
  emptyTefapDraft,
  signedAtFromDraft,
  type TefapDraft,
} from "./TefapDeclarationFields";
import { OverrideFields } from "./OverrideFields";
import { daysAgo, formatCode, shortDate, type StationClient, type Warning } from "@/lib/checkin/rules";
import type { Language, OverrideRule, VisitPayload } from "@/lib/checkin/device";

export type PanelRules = {
  defaultPoundsPerHousehold: number | null;
  tefapIncomeLimits: { householdSize: number; annualIncome: number }[];
  tefapIncomeLimitPerAdditionalMember: number | null;
  tefapThresholdNote: string | null;
};

export type VisitInput = Omit<VisitPayload, "clientId" | "clientCode">;

const LANGUAGES: Language[] = ["English", "Spanish", "Mandarin", "Vietnamese", "Arabic", "French", "Other"];

function splitName(raw: string): { first: string; last: string } {
  const cleaned = raw.trim();
  if (!cleaned || /\d/.test(cleaned)) return { first: "", last: "" };
  const parts = cleaned.split(/\s+/);
  const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  return { first: cap(parts[0] ?? ""), last: cap(parts.slice(1).join(" ")) };
}

/**
 * Confirms one visit: household counts (prefilled), any rule warnings with an
 * override reason, an optional TEFAP declaration and pounds. For a new client
 * it also takes first name, last name, phone and language.
 */
export function VisitPanel({
  mode,
  client,
  initialQuery = "",
  warnings,
  rules,
  offline,
  busy,
  disabledReason,
  possibleMatches = [],
  onPickMatch,
  onCancel,
  onSubmit,
}: {
  mode: "existing" | "new";
  client?: StationClient;
  initialQuery?: string;
  warnings: Warning[];
  rules: PanelRules;
  offline: boolean;
  busy: boolean;
  disabledReason?: string | null;
  possibleMatches?: StationClient[];
  onPickMatch?: (client: StationClient) => void;
  onCancel: () => void;
  onSubmit: (input: VisitInput) => void;
}) {
  const initialName = useMemo(() => splitName(initialQuery), [initialQuery]);
  const [firstName, setFirstName] = useState(initialName.first);
  const [lastName, setLastName] = useState(initialName.last);
  const [phone, setPhone] = useState(/^[\d\s()+\-.]{7,}$/.test(initialQuery.trim()) ? initialQuery.trim() : "");
  const [language, setLanguage] = useState<Language>("English");
  const [household, setHousehold] = useState<Household>(
    client ? { children: client.children, adults: client.adults, seniors: client.seniors } : { children: 0, adults: 1, seniors: 0 }
  );
  const [pounds, setPounds] = useState<string>(
    rules.defaultPoundsPerHousehold ? String(rules.defaultPoundsPerHousehold) : ""
  );
  const [reason, setReason] = useState("");
  const [showTefap, setShowTefap] = useState(mode === "new");
  const [tefap, setTefap] = useState<TefapDraft>(emptyTefapDraft);
  const [updateHousehold, setUpdateHousehold] = useState(true);

  const submitRef = useRef<HTMLButtonElement>(null);
  const firstNameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "new") firstNameRef.current?.focus();
    else submitRef.current?.focus();
  }, [mode]);

  const total = household.children + household.adults + household.seniors;
  const householdChanged =
    !!client &&
    (client.children !== household.children || client.adults !== household.adults || client.seniors !== household.seniors);
  const needsReason = warnings.length > 0;
  const poundsValue = pounds.trim() === "" ? undefined : Number(pounds);
  const poundsInvalid = poundsValue !== undefined && (!Number.isFinite(poundsValue) || poundsValue < 0 || poundsValue > 2000);
  const nameMissing = mode === "new" && (!firstName.trim() || !lastName.trim());
  const blocked =
    busy || total === 0 || (needsReason && !reason.trim()) || poundsInvalid || nameMissing || !!disabledReason;

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (blocked) return;
    const declaration =
      showTefap && draftIsComplete(tefap)
        ? {
            signedAt: signedAtFromDraft(tefap),
            incomeAtOrBelowThreshold: tefap.incomeAtOrBelowThreshold === true,
            programs: tefap.programs,
          }
        : undefined;
    onSubmit({
      newClient:
        mode === "new"
          ? {
              firstName: firstName.trim(),
              lastName: lastName.trim(),
              phone: phone.trim() || undefined,
              preferredLanguage: language,
            }
          : undefined,
      children: household.children,
      adults: household.adults,
      seniors: household.seniors,
      weightLbs: poundsValue,
      overrideRules: needsReason ? (warnings.map((w) => w.rule) as OverrideRule[]) : undefined,
      overrideReason: needsReason ? reason.trim() : undefined,
      tefap: declaration,
      updateHousehold: householdChanged ? updateHousehold : undefined,
    });
  };

  const tefapPrompt =
    client?.tefapStatus === "not_declared" || client?.tefapStatus === "needs_renewal" || client?.tefapStatus === "renew_soon";

  return (
    <form
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      className="space-y-5 rounded-2xl border border-border bg-card p-4 shadow-warm-md sm:p-6"
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={onCancel}
          aria-label="Back to search"
          className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground active:scale-95"
        >
          <ArrowLeft className="size-6" />
        </button>
        <div className="min-w-0 flex-1">
          {mode === "new" ? (
            <h2 className="flex items-center gap-2 text-2xl font-bold sm:text-3xl">
              <UserPlus className="size-7 text-primary" /> New client
            </h2>
          ) : (
            <>
              <h2 className="truncate text-2xl font-bold sm:text-3xl">
                {client?.firstName} {client?.lastName}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                {client?.clientCode && (
                  <span className="rounded-md border border-border px-2 py-0.5 font-mono text-foreground">
                    {formatCode(client.clientCode)}
                  </span>
                )}
                {client?.tefapStatus && <TefapBadge status={client.tefapStatus} />}
                {client?.lastVisitAt ? (
                  <span>
                    Last visit {daysAgo(client.lastVisitAt)} ({shortDate(client.lastVisitAt)})
                  </span>
                ) : client?.source !== "code" ? (
                  <span>First visit</span>
                ) : null}
                {client?.preferredLanguage && client.preferredLanguage !== "English" && (
                  <span className="inline-flex items-center gap-1">
                    <Languages className="size-4" /> {client.preferredLanguage}
                  </span>
                )}
              </div>
              {client && client.dietaryRestrictions.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {client.dietaryRestrictions.map((d) => (
                    <span key={d} className="inline-flex items-center gap-1 rounded-full bg-info/15 px-2.5 py-0.5 text-xs text-info">
                      <Utensils className="size-3" /> {d}
                    </span>
                  ))}
                </div>
              )}
              {client?.source === "code" && (
                <p className="mt-2 text-sm text-muted-foreground">
                  This card isn&apos;t on this device. The visit is saved and matched to the card when the connection is back.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {mode === "new" && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-sm font-medium">First name</span>
              <input
                ref={firstNameRef}
                value={firstName}
                onChange={(e) => setFirstName(e.target.value.slice(0, 60))}
                autoComplete="off"
                className="h-14 w-full rounded-xl border border-input bg-transparent px-4 text-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            <label className="space-y-1">
              <span className="text-sm font-medium">Last name</span>
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value.slice(0, 60))}
                autoComplete="off"
                className="h-14 w-full rounded-xl border border-input bg-transparent px-4 text-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            <label className="space-y-1">
              <span className="text-sm font-medium">
                Phone <span className="font-normal text-muted-foreground">(optional)</span>
              </span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value.slice(0, 30))}
                inputMode="tel"
                autoComplete="off"
                className="h-14 w-full rounded-xl border border-input bg-transparent px-4 text-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            <label className="space-y-1">
              <span className="text-sm font-medium">Language</span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as Language)}
                className="h-14 w-full rounded-xl border border-input bg-background px-4 text-lg"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {possibleMatches.length > 0 && onPickMatch && (
            <div className="rounded-xl border border-info/40 bg-info/10 p-3">
              <p className="text-sm font-medium text-info">Already registered? Tap to use the existing record.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {possibleMatches.slice(0, 4).map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => onPickMatch(m)}
                    className="h-10 rounded-full border border-border bg-background/70 px-3 text-sm active:scale-95"
                  >
                    {m.firstName} {m.lastName}
                    {m.phoneLast4 ? ` · ...${m.phoneLast4}` : ""}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <OverrideFields warnings={warnings} reason={reason} onReasonChange={setReason} />

      <section className="space-y-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Household today</h3>
        <HouseholdStepper value={household} onChange={setHousehold} />
        {householdChanged && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={updateHousehold}
              onChange={(e) => setUpdateHousehold(e.target.checked)}
              className="size-5 accent-[var(--color-primary)]"
            />
            Save these counts on the client record for next time
          </label>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">TEFAP</h3>
          {mode === "existing" && (
            <button
              type="button"
              onClick={() => setShowTefap((s) => !s)}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-full border px-3 text-sm font-medium active:scale-95",
                tefapPrompt && !showTefap ? "border-warning/50 bg-warning/15 text-warning" : "border-border bg-secondary/40"
              )}
            >
              <ClipboardCheck className="size-4" />
              {showTefap ? "Skip declaration" : tefapPrompt ? "Take TEFAP declaration" : "Record new declaration"}
            </button>
          )}
        </div>
        {!showTefap && client && !client.tefapStatus && (
          <p className="text-sm text-muted-foreground">TEFAP status shows when the connection is back.</p>
        )}
        {showTefap && (
          <TefapDeclarationFields
            value={tefap}
            onChange={setTefap}
            householdSize={Math.max(1, total)}
            limits={rules.tefapIncomeLimits}
            perAdditional={rules.tefapIncomeLimitPerAdditionalMember}
            note={rules.tefapThresholdNote}
          />
        )}
        {mode === "new" && showTefap && !draftIsComplete(tefap) && (
          <p className="text-xs text-muted-foreground">Leave blank to skip. It can be recorded at the next visit.</p>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Pounds given <span className="font-normal normal-case">(optional)</span>
        </h3>
        <div className="flex items-center gap-2">
          <input
            value={pounds}
            onChange={(e) => setPounds(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))}
            inputMode="decimal"
            placeholder="lbs"
            className={cn(
              "h-14 w-36 rounded-xl border bg-transparent px-4 text-xl tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              poundsInvalid ? "border-destructive" : "border-input"
            )}
          />
          {[-5, 5, 10].map((delta) => (
            <button
              key={delta}
              type="button"
              onClick={() => setPounds(String(Math.max(0, (Number(pounds) || 0) + delta)))}
              className="h-14 rounded-xl bg-secondary px-4 text-base font-medium active:scale-95"
            >
              {delta > 0 ? `+${delta}` : delta}
            </button>
          ))}
        </div>
      </section>

      {disabledReason && <p className="text-sm text-destructive">{disabledReason}</p>}

      <button
        ref={submitRef}
        type="submit"
        disabled={blocked}
        className="flex h-16 w-full items-center justify-center gap-3 rounded-2xl bg-primary text-xl font-bold text-primary-foreground shadow-warm-lg transition active:scale-[0.99] disabled:opacity-40"
      >
        {busy ? <Loader2 className="size-6 animate-spin" /> : <CheckCircle2 className="size-6" />}
        {mode === "new" ? "Add and check in" : "Check in"}
        {total > 0 && <span className="font-normal opacity-80">· {total} {total === 1 ? "person" : "people"}</span>}
      </button>
      {offline && (
        <p className="text-center text-sm text-warning">Offline: this visit is saved on this device and syncs when you&apos;re back online.</p>
      )}
    </form>
  );
}
