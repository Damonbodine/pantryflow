"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAuth, UserButton } from "@clerk/nextjs";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  CloudOff,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Undo2,
  UserPlus,
  Wifi,
  X,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AccessGate } from "@/components/auth/AccessGate";
import { cn } from "@/lib/utils";
import {
  CHANGE_EVENT,
  LOOKUP_TTL_MS,
  isLookupEnabled,
  loadLookup,
  loadSession,
  newVisitKey,
  removeQueued,
  saveLookup,
  saveSession,
  setLookupEnabled,
  type LookupCache,
  type OverrideRule,
  type QueuedVisit,
  type SavedSession,
} from "@/lib/checkin/device";
import {
  errorMessage,
  formatCode,
  fromLookup,
  looksLikeCode,
  normalizeCode,
  searchLookup,
  shortName,
  daysAgo,
  warningsFor,
  type StationClient,
  type TefapStatus,
  type Warning,
} from "@/lib/checkin/rules";
import { useConnectivity } from "./useConnectivity";
import { useVisitQueue } from "./useVisitQueue";
import { VisitPanel, type PanelRules, type VisitInput } from "./VisitPanel";
import { TefapBadge } from "./TefapBadge";

const CHECK_IN_ROLES = ["Admin", "PantryManager", "VolunteerLead", "Volunteer"];
const IDLE_CLEAR_MS = 90 * 1000;
const LOOKUP_REFRESH_MS = 30 * 60 * 1000;

const RULE_TITLES: Record<OverrideRule, string> = {
  VisitFrequency: "Visited too recently",
  AlreadyCheckedIn: "Already checked in this session",
  Ineligible: "Marked ineligible",
};

type Panel =
  | { kind: "visit"; client: StationClient; serverRules?: OverrideRule[]; retryKey?: string }
  | { kind: "new"; query: string; retryKey?: string; serverRules?: OverrideRule[] }
  | null;

type Flash = {
  id: string;
  tone: "success" | "queued" | "review";
  title: string;
  detail: string;
  recordId?: string;
  queueKey?: string;
  clientId?: string;
  clientCode?: string | null;
};

function FullScreenMessage({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <p className="text-xl font-semibold">{title}</p>
        {body && <p className="text-muted-foreground">{body}</p>}
        {action}
      </div>
    </div>
  );
}

/**
 * The check-in screen for one session. Signed in, it runs fully; if the
 * device is offline before sign-in can be confirmed, it opens in offline
 * mode for the last session used here, saving visits to the device queue.
 */
export function CheckInStation({ distributionId }: { distributionId: string }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { online } = useConnectivity();
  const [saved, setSaved] = useState<SavedSession | null>(null);
  const [waitedForAuth, setWaitedForAuth] = useState(false);

  useEffect(() => {
    // Reads the device-saved session after mount (localStorage is not available during SSR).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaved(loadSession());
    const timer = window.setTimeout(() => setWaitedForAuth(true), 5000);
    return () => window.clearTimeout(timer);
  }, []);

  if (isAuthenticated) {
    return (
      <AccessGate>
        <RoleCheck distributionId={distributionId} />
      </AccessGate>
    );
  }

  const offlineReady = saved && saved.distributionId === distributionId;
  if ((!online || (isLoading && waitedForAuth)) && offlineReady) {
    return <Station distributionId={distributionId} signedIn={false} saved={saved} />;
  }
  if (!online && !isLoading) {
    return (
      <FullScreenMessage
        title="You're offline"
        body="Open this check-in screen once while online and signed in, and it will keep working here when the wifi drops."
      />
    );
  }
  if (isLoading) return <FullScreenMessage title="Opening check-in..." />;
  return <AccessGate>{null}</AccessGate>;
}

function RoleCheck({ distributionId }: { distributionId: string }) {
  const me = useQuery(api.users.getCurrentUser, {});
  const [saved, setSaved] = useState<SavedSession | null>(null);
  // Reads the device-saved session after mount (localStorage is not available during SSR).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setSaved(loadSession()), []);
  if (!me) return <FullScreenMessage title="Opening check-in..." />;
  if (!CHECK_IN_ROLES.includes(me.role)) {
    return (
      <FullScreenMessage
        title="Check-in is for distribution staff"
        body="Your role doesn't run check-in. Ask an Admin if you need access."
        action={
          <Link href="/dashboard" className="text-primary underline">
            Back to the dashboard
          </Link>
        }
      />
    );
  }
  return <Station distributionId={distributionId} signedIn saved={saved} />;
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

function Station({
  distributionId,
  signedIn,
  saved,
}: {
  distributionId: string;
  signedIn: boolean;
  saved: SavedSession | null;
}) {
  const convex = useConvex();
  const { userId } = useAuth();
  const { online } = useConnectivity();
  const live = signedIn && online;
  const clock = useClock();

  const ctx = useQuery(api.checkIn.context, signedIn ? { distributionId: distributionId as Id<"distributions"> } : "skip");
  const undoVisit = useMutation(api.checkIn.undoVisit);
  const { queue, syncing, submit, retry, discard, resolveOverride, flush } = useVisitQueue(signedIn);

  // ── Remember this session so the screen can reopen offline ──
  useEffect(() => {
    if (!ctx || !userId) return;
    saveSession({
      ownerId: userId,
      distributionId,
      name: ctx.distribution.name,
      locationName: ctx.location.name,
      visitFrequencyDays: ctx.rules.visitFrequencyDays,
      canQuickAdd: ctx.rules.canQuickAdd,
      defaultPoundsPerHousehold: ctx.rules.defaultPoundsPerHousehold,
      households: ctx.totals.households,
      individuals: ctx.totals.individuals,
      savedAt: Date.now(),
    });
  }, [ctx, userId, distributionId]);

  const session = ctx
    ? {
        name: ctx.distribution.name,
        locationName: ctx.location.name,
        status: ctx.distribution.status as string,
        canQuickAdd: ctx.rules.canQuickAdd,
      }
    : saved
      ? { name: saved.name, locationName: saved.locationName, status: "Active", canQuickAdd: saved.canQuickAdd }
      : null;

  const panelRules: PanelRules = {
    defaultPoundsPerHousehold: ctx?.rules.defaultPoundsPerHousehold ?? saved?.defaultPoundsPerHousehold ?? null,
    tefapIncomeLimits: ctx?.rules.tefapIncomeLimits ?? [],
    tefapIncomeLimitPerAdditionalMember: ctx?.rules.tefapIncomeLimitPerAdditionalMember ?? null,
    tefapThresholdNote: ctx?.rules.tefapThresholdNote ?? null,
  };

  // ── Opt-in offline lookup list ──
  const [lookupOn, setLookupOn] = useState(false);
  const [lookup, setLookup] = useState<LookupCache | null>(null);
  useEffect(() => {
    const refresh = () => {
      setLookupOn(isLookupEnabled());
      setLookup(loadLookup(distributionId));
    };
    refresh();
    window.addEventListener(CHANGE_EVENT, refresh);
    return () => window.removeEventListener(CHANGE_EVENT, refresh);
  }, [distributionId]);

  const refreshLookup = useCallback(async () => {
    if (!live || !userId) return;
    try {
      const data = await convex.query(api.checkIn.lookupSet, { distributionId: distributionId as Id<"distributions"> });
      saveLookup({
        ownerId: userId,
        distributionId,
        locationId: data.locationId,
        savedAt: Date.now(),
        clients: data.clients,
      });
    } catch {
      // Keep whatever list the device already has.
    }
  }, [convex, distributionId, live, userId]);

  useEffect(() => {
    if (!lookupOn || !live) return;
    const stale = !lookup || Date.now() - lookup.savedAt > LOOKUP_REFRESH_MS;
    if (stale) void refreshLookup();
    const t = window.setInterval(() => void refreshLookup(), LOOKUP_REFRESH_MS);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupOn, live, refreshLookup]);

  // ── Search ──
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 120);
  const searchTerm = debounced.trim();
  const serverResults = useQuery(
    api.checkIn.search,
    live && searchTerm.length >= 2 ? { query: searchTerm } : "skip"
  );
  const [serverShown, setServerShown] = useState<StationClient[]>([]);
  useEffect(() => {
    if (query.trim().length < 2) {
      setServerShown([]);
      return;
    }
    // Keep the previous results on screen until the next ones arrive.
    if (serverResults === undefined) return;
    setServerShown(
      serverResults.map((c) => ({
        key: c._id,
        clientId: c._id,
        clientCode: c.clientCode,
        firstName: c.firstName,
        lastName: c.lastName,
        phoneLast4: c.phoneLast4,
        children: c.children,
        adults: c.adults,
        seniors: c.seniors,
        lastVisitAt: c.lastVisitAt,
        visitFrequencyDays: c.visitFrequencyDays,
        eligibilityStatus: c.eligibilityStatus,
        tefapStatus: c.tefapStatus as TefapStatus,
        dietaryRestrictions: c.dietaryRestrictions,
        preferredLanguage: c.preferredLanguage,
        source: "server" as const,
      }))
    );
  }, [serverResults, query]);

  const localResults: StationClient[] = useMemo(() => {
    if (live || query.trim().length < 2) return [];
    const local = lookup ? searchLookup(lookup.clients, query).map(fromLookup) : [];
    if (looksLikeCode(query) && !local.some((c) => c.clientCode === normalizeCode(query))) {
      const code = normalizeCode(query);
      local.unshift({
        key: `code:${code}`,
        clientId: null,
        clientCode: code,
        firstName: "Card",
        lastName: formatCode(code),
        phoneLast4: null,
        children: 0,
        adults: 1,
        seniors: 0,
        lastVisitAt: null,
        visitFrequencyDays: 0,
        eligibilityStatus: null,
        tefapStatus: null,
        dietaryRestrictions: [],
        preferredLanguage: null,
        source: "code",
      });
    }
    return local;
  }, [query, live, lookup]);

  const results: StationClient[] = live ? (query.trim().length >= 2 ? serverShown : []) : localResults;

  const searching = live && query.trim().length >= 2 && (serverResults === undefined || searchTerm !== query.trim());

  // Households already here: on the server, plus visits waiting on this device.
  const alreadyHere = useMemo(() => {
    const ids = new Set<string>((ctx?.checkedInClientIds ?? []).map((id) => id as string));
    for (const q of queue) {
      if (q.distributionId !== distributionId) continue;
      if (q.payload.clientId) ids.add(q.payload.clientId);
      if (q.payload.clientCode) ids.add(`code:${q.payload.clientCode}`);
    }
    return ids;
  }, [ctx?.checkedInClientIds, queue, distributionId]);

  // ── Panel, keyboard and idle clear ──
  const [panel, setPanel] = useState<Panel>(null);
  const [highlight, setHighlight] = useState(0);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const lastActivity = useRef(Date.now());

  useEffect(() => setHighlight(0), [debounced]);

  const resetToSearch = useCallback(() => {
    setPanel(null);
    setQuery("");
    window.setTimeout(() => searchRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    const touch = () => {
      lastActivity.current = Date.now();
    };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    const t = window.setInterval(() => {
      if (Date.now() - lastActivity.current > IDLE_CLEAR_MS && !busy) {
        setPanel(null);
        setQuery("");
      }
    }, 10000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      window.clearInterval(t);
    };
  }, [busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        setPanel(null);
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 9000);
    return () => window.clearTimeout(t);
  }, [flash]);

  const sessionClosed = !!ctx && ctx.distribution.status !== "Active";
  const disabledReason = sessionClosed && live ? `This session is ${ctx?.distribution.status.toLowerCase()}. Check-ins are closed.` : null;

  const openClient = (client: StationClient) => {
    setPanel({ kind: "visit", client });
  };

  const openNew = () => {
    if (!session?.canQuickAdd) return;
    setPanel({ kind: "new", query });
  };

  const canQuickCheckIn = (client: StationClient, warnings: Warning[]) =>
    warnings.length === 0 && client.source !== "code" && !disabledReason;

  // ── Submitting ──
  const runSubmit = async (target: StationClient | null, input: VisitInput, retryKey?: string) => {
    const key = retryKey ?? newVisitKey();
    const label = input.newClient
      ? `New: ${shortName(input.newClient.firstName, input.newClient.lastName)}`
      : target?.source === "code"
        ? `Card ${formatCode(target.clientCode)}`
        : target
          ? shortName(target.firstName, target.lastName)
          : "Visit";
    const item: QueuedVisit = {
      key,
      distributionId,
      visitedAt: Date.now(),
      label,
      payload: {
        ...input,
        clientId: input.newClient ? undefined : target?.clientId ?? undefined,
        clientCode: input.newClient || target?.clientId ? undefined : target?.clientCode ?? undefined,
      },
      offline: !live,
      state: "pending",
      attempts: 0,
    };
    const people = input.children + input.adults + input.seniors;
    setBusy(true);
    try {
      const outcome = await submit(item, live);
      if (outcome.kind === "recorded" || outcome.kind === "duplicate") {
        const createdCode = outcome.kind === "recorded" ? outcome.clientCode : null;
        setFlash({
          id: key,
          tone: outcome.kind === "recorded" && outcome.needsReview ? "review" : "success",
          title: `${label.replace(/^New: /, "")} checked in`,
          detail:
            outcome.kind === "recorded" && outcome.createdClient && createdCode
              ? `New client. Card code ${formatCode(createdCode)}. Household of ${people}.`
              : `Household of ${people}.`,
          recordId: outcome.recordId,
          clientId: outcome.clientId,
          clientCode: outcome.kind === "recorded" && outcome.createdClient ? createdCode : null,
        });
        resetToSearch();
      } else if (outcome.kind === "queued") {
        setFlash({
          id: key,
          tone: "queued",
          title: `${label.replace(/^New: /, "")} saved on this device`,
          detail: `Household of ${people}. It syncs automatically when the connection is back.`,
          queueKey: key,
        });
        resetToSearch();
      } else if (outcome.kind === "needs_override") {
        // The server knew something the screen didn't (e.g. another tablet
        // just checked them in). Ask for a reason and resend with the same key.
        if (target && !input.newClient) setPanel({ kind: "visit", client: target, serverRules: outcome.rules, retryKey: key });
        else if (panel?.kind === "new") setPanel({ ...panel, serverRules: outcome.rules, retryKey: key });
      } else {
        removeQueued(key);
        setFlash({ id: key, tone: "review", title: "Couldn't check in", detail: outcome.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async (f: Flash) => {
    try {
      if (f.queueKey) {
        discard(f.queueKey);
      } else if (f.recordId) {
        await undoVisit({ recordId: f.recordId as Id<"distributionRecords"> });
      }
      setFlash(null);
    } catch (err) {
      setFlash({ ...f, tone: "review", title: "Couldn't undo", detail: errorMessage(err) });
    }
  };

  // ── Derived totals ──
  const queuedHere = queue.filter((q) => q.distributionId === distributionId && q.state !== "failed");
  const queuedPeople = queuedHere.reduce((n, q) => n + q.payload.children + q.payload.adults + q.payload.seniors, 0);
  const pendingCount = queue.filter((q) => q.state === "pending").length;
  const attentionCount = queue.filter((q) => q.state !== "pending").length;
  const totals = ctx?.totals;
  const households = (totals?.households ?? saved?.households ?? 0) + queuedHere.length;
  const individuals = (totals?.individuals ?? saved?.individuals ?? 0) + queuedPeople;

  if (!session) {
    return <FullScreenMessage title="Opening check-in..." />;
  }

  const panelWarnings = (() => {
    if (!panel) return [];
    if (panel.kind === "visit") {
      const local = warningsFor(panel.client, alreadyHere);
      for (const rule of panel.serverRules ?? []) {
        if (!local.some((w) => w.rule === rule)) {
          local.push({ rule, title: RULE_TITLES[rule], detail: "The server reported this when saving. Add a reason to continue." });
        }
      }
      return local;
    }
    return (panel.serverRules ?? []).map((rule) => ({
      rule,
      title: RULE_TITLES[rule],
      detail: "The server reported this when saving. Add a reason to continue.",
    }));
  })();

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {/* Top bar */}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-background/95 px-3 py-2 backdrop-blur sm:px-5">
        <Link
          href="/check-in"
          aria-label="All check-in sessions"
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary active:scale-95"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold sm:text-lg">{session.name}</p>
          <p className="truncate text-xs text-muted-foreground sm:text-sm">
            {session.locationName} ·{" "}
            {clock.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}{" "}
            {clock.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
          </p>
        </div>
        <StatusPill live={live} signedIn={signedIn} syncing={syncing} pending={pendingCount} />
        {signedIn && <UserButton />}
      </header>

      {/* Offline / sync banner */}
      {(!live || pendingCount > 0 || attentionCount > 0) && (
        <div
          role="status"
          className={cn(
            "flex flex-wrap items-center gap-2 px-4 py-2 text-sm font-medium sm:px-6",
            !live ? "bg-warning/15 text-warning" : attentionCount > 0 ? "bg-destructive/15 text-destructive" : "bg-info/15 text-info"
          )}
        >
          {!live ? <CloudOff className="size-4" /> : <RefreshCw className={cn("size-4", syncing && "animate-spin")} />}
          {!live
            ? `Offline${pendingCount ? `, ${pendingCount} visit${pendingCount === 1 ? "" : "s"} queued` : ""}. Keep checking families in; visits sync when the connection is back.${!signedIn ? " Sign-in is confirmed once you're online." : ""}`
            : pendingCount > 0
              ? `Syncing ${pendingCount} visit${pendingCount === 1 ? "" : "s"} saved on this device...`
              : ""}
          {attentionCount > 0 && <span>{attentionCount} saved visit{attentionCount === 1 ? "" : "s"} need attention below.</span>}
        </div>
      )}

      {/* Totals */}
      <section aria-label="Today's totals" className="grid grid-cols-2 gap-2 px-3 pt-3 sm:grid-cols-4 sm:px-5">
        <Stat label="Households" value={households} />
        <Stat label="People" value={individuals} />
        <Stat
          label="Kids · Adults · Seniors"
          value={totals ? `${totals.children} · ${totals.adults} · ${totals.seniors}` : "-"}
          small
        />
        <Stat label="Pounds" value={totals ? Math.round(totals.pounds).toLocaleString() : "-"} small />
      </section>

      <main className="grid flex-1 gap-4 p-3 sm:p-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3">
          {flash && <FlashCard flash={flash} live={live} onUndo={handleUndo} onDismiss={() => setFlash(null)} />}

          {panel ? (
            <VisitPanel
              key={panel.kind === "visit" ? `${panel.client.key}-${panel.retryKey ?? ""}` : `new-${panel.retryKey ?? ""}`}
              mode={panel.kind === "visit" ? "existing" : "new"}
              client={panel.kind === "visit" ? panel.client : undefined}
              initialQuery={panel.kind === "new" ? panel.query : ""}
              warnings={panelWarnings}
              rules={panelRules}
              offline={!live}
              busy={busy}
              disabledReason={disabledReason}
              possibleMatches={panel.kind === "new" ? results.filter((r) => r.source !== "code") : []}
              onPickMatch={(c) => setPanel({ kind: "visit", client: c })}
              onCancel={() => {
                setPanel(null);
                window.setTimeout(() => searchRef.current?.focus(), 0);
              }}
              onSubmit={(input) =>
                void runSubmit(panel.kind === "visit" ? panel.client : null, input, panel.retryKey)
              }
            />
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-4 top-1/2 size-7 -translate-y-1/2 text-muted-foreground" />
                <input
                  ref={searchRef}
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value.slice(0, 64))}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setHighlight((h) => Math.min(h + 1, Math.max(0, results.length - 1)));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setHighlight((h) => Math.max(0, h - 1));
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const pick = results[highlight];
                      if (pick) openClient(pick);
                      else if (query.trim().length >= 2 && !searching && session.canQuickAdd) openNew();
                    } else if (e.key === "Escape") {
                      setQuery("");
                    }
                  }}
                  type="search"
                  inputMode="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="Name, phone, or card code"
                  aria-label="Search clients by name, phone, or card code"
                  className="h-16 w-full rounded-2xl border border-input bg-card pl-14 pr-14 text-2xl outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 sm:h-20 sm:text-3xl"
                />
                {searching ? (
                  <Loader2 className="absolute right-4 top-1/2 size-6 -translate-y-1/2 animate-spin text-muted-foreground" />
                ) : query ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                    className="absolute right-3 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-secondary"
                  >
                    <X className="size-5" />
                  </button>
                ) : null}
              </div>

              {!live && !lookup && (
                <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
                  Offline. Search by the 6-character code on the client&apos;s card
                  {session.canQuickAdd ? ", or add the family as new" : ""}. Names can be searched offline only if
                  offline lookup was turned on for this device.
                </p>
              )}

              <ul className="space-y-2" role="listbox" aria-label="Matching clients">
                {results.map((client, i) => {
                  const warnings = warningsFor(client, alreadyHere);
                  const size = client.children + client.adults + client.seniors;
                  return (
                    <li
                      key={client.key}
                      role="option"
                      aria-selected={i === highlight}
                      className={cn(
                        "flex items-stretch gap-2 rounded-2xl border bg-card transition",
                        i === highlight ? "border-primary/70 ring-2 ring-primary/30" : "border-border"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => openClient(client)}
                        onMouseEnter={() => setHighlight(i)}
                        className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left sm:p-4"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xl font-semibold sm:text-2xl">
                            {client.firstName} {client.lastName}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                            {client.clientCode && client.source !== "code" && (
                              <span className="font-mono text-foreground/80">{formatCode(client.clientCode)}</span>
                            )}
                            {client.phoneLast4 && <span>Phone ...{client.phoneLast4}</span>}
                            {client.source !== "code" && <span>Household of {size}</span>}
                            {client.lastVisitAt && <span>Last visit {daysAgo(client.lastVisitAt)}</span>}
                            {client.tefapStatus && <TefapBadge status={client.tefapStatus} />}
                            {client.source === "device" && <span className="text-xs">(from this device)</span>}
                            {client.source === "code" && <span>Not on this device. Record by card code.</span>}
                          </div>
                          {warnings.length > 0 && (
                            <p className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-warning">
                              <AlertTriangle className="size-4" /> {warnings.map((w) => w.title).join(" · ")}
                            </p>
                          )}
                        </div>
                        <ChevronRight className="size-6 shrink-0 text-muted-foreground" />
                      </button>
                      {canQuickCheckIn(client, warnings) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runSubmit(client, {
                              children: client.children,
                              adults: client.adults,
                              seniors: client.seniors,
                              weightLbs: panelRules.defaultPoundsPerHousehold || undefined,
                            })
                          }
                          className="m-2 flex w-28 shrink-0 flex-col items-center justify-center rounded-xl bg-primary px-2 text-primary-foreground transition active:scale-95 disabled:opacity-50 sm:w-36"
                        >
                          <CheckCircle2 className="size-6" />
                          <span className="text-base font-bold">Check in</span>
                          <span className="text-xs opacity-80">{size} {size === 1 ? "person" : "people"}</span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>

              {query.trim().length >= 2 && !searching && results.length === 0 && (
                <div className="rounded-2xl border border-dashed border-border p-6 text-center">
                  <p className="text-lg">
                    {live && looksLikeCode(query) ? `No client has card ${formatCode(normalizeCode(query))}.` : `No match for "${query.trim()}".`}
                  </p>
                  {!session.canQuickAdd && (
                    <p className="mt-1 text-sm text-muted-foreground">Ask a Pantry Manager to register new families.</p>
                  )}
                </div>
              )}

              {session.canQuickAdd && (
                <button
                  type="button"
                  onClick={openNew}
                  disabled={!!disabledReason}
                  className="flex h-16 w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-primary/50 text-lg font-semibold text-primary transition active:scale-[0.99] disabled:opacity-40"
                >
                  <UserPlus className="size-6" />
                  {query.trim().length >= 2 && results.length === 0 && !searching ? `Add "${query.trim()}" as a new client` : "New client"}
                </button>
              )}

              {query.trim().length === 0 && (
                <p className="px-1 text-sm text-muted-foreground">
                  Type 2+ letters of a name, part of a phone number, or a card code. Enter opens the top match. Press / to
                  come back here.
                </p>
              )}
            </>
          )}
        </div>

        {/* Side column */}
        <aside className="space-y-4">
          {disabledReason && (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
              {disabledReason}
            </div>
          )}
          <QueuePanel
            queue={queue}
            live={live}
            onRetry={retry}
            onDiscard={discard}
            onFlush={() => void flush()}
            onResolve={async (item, reason) => {
              const outcome = await resolveOverride(item.key, reason, item.rules ?? [], live);
              if (outcome.kind === "failed") setFlash({ id: item.key, tone: "review", title: "Couldn't save", detail: outcome.message });
            }}
          />
          {ctx && ctx.recent.length > 0 && (
            <section className="rounded-2xl border border-border bg-card p-4">
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Just checked in</h2>
              <ul className="space-y-1.5">
                {ctx.recent.map((r) => (
                  <li key={r.recordId} className="flex items-center gap-2 text-sm">
                    <span className="w-16 shrink-0 tabular-nums text-muted-foreground">
                      {new Date(r.checkedInAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {r.name} <span className="text-muted-foreground">· {r.householdSize}</span>
                      {r.overridden && <span className="ml-1 text-warning">override</span>}
                      {r.recordedOffline && <span className="ml-1 text-info">offline</span>}
                    </span>
                    {r.canUndo && live && (
                      <button
                        type="button"
                        onClick={() =>
                          void undoVisit({ recordId: r.recordId }).catch((err) =>
                            setFlash({ id: r.recordId, tone: "review", title: "Couldn't undo", detail: errorMessage(err) })
                          )
                        }
                        className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
                      >
                        Undo
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <DeviceSettings
            enabled={lookupOn}
            lookup={lookup}
            live={live}
            onToggle={(on) => {
              setLookupEnabled(on);
              if (on) void refreshLookup();
            }}
          />
          {signedIn && ctx && (
            <div className="flex flex-wrap gap-2 text-sm">
              <Link href={`/distributions/${distributionId}`} className="rounded-lg border border-border px-3 py-2 hover:bg-muted">
                Session details
              </Link>
              {ctx.totals.truncated && <span className="text-muted-foreground">Totals show the latest 2,000 visits.</span>}
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}

function Stat({ label, value, small = false }: { label: string; value: number | string; small?: boolean }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("font-bold tabular-nums", small ? "text-2xl" : "text-4xl")}>{value}</p>
    </div>
  );
}

function StatusPill({ live, signedIn, syncing, pending }: { live: boolean; signedIn: boolean; syncing: boolean; pending: number }) {
  if (!live) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-warning/15 px-3 py-1.5 text-sm font-medium text-warning">
        <CloudOff className="size-4" /> Offline{pending ? ` · ${pending}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-success/15 px-3 py-1.5 text-sm font-medium text-success">
      {syncing ? <RefreshCw className="size-4 animate-spin" /> : <Wifi className="size-4" />}
      {syncing ? "Syncing" : signedIn ? "Online" : "Connecting"}
    </span>
  );
}

function FlashCard({
  flash,
  live,
  onUndo,
  onDismiss,
}: {
  flash: Flash;
  live: boolean;
  onUndo: (f: Flash) => void;
  onDismiss: () => void;
}) {
  const tone =
    flash.tone === "success"
      ? "border-success/40 bg-success/15 text-success"
      : flash.tone === "queued"
        ? "border-info/40 bg-info/15 text-info"
        : "border-warning/40 bg-warning/15 text-warning";
  const canUndo = !!flash.queueKey || (!!flash.recordId && live);
  return (
    <div role="status" aria-live="polite" className={cn("flex items-center gap-3 rounded-2xl border p-4", tone)}>
      {flash.tone === "review" ? <AlertTriangle className="size-8 shrink-0" /> : <CheckCircle2 className="size-8 shrink-0" />}
      <div className="min-w-0 flex-1">
        <p className="text-lg font-bold">{flash.title}</p>
        <p className="text-sm text-foreground/80">{flash.detail}</p>
      </div>
      {flash.clientCode && flash.clientId && (
        <Link
          href={`/print/client-card/${flash.clientId}`}
          target="_blank"
          className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-background/70 px-3 text-sm font-medium text-foreground"
        >
          <Printer className="size-4" /> Card
        </Link>
      )}
      {canUndo && flash.tone !== "review" && (
        <button
          type="button"
          onClick={() => onUndo(flash)}
          className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-background/70 px-3 text-sm font-medium text-foreground"
        >
          <Undo2 className="size-4" /> Undo
        </button>
      )}
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="rounded-full p-2 text-foreground/70">
        <X className="size-5" />
      </button>
    </div>
  );
}

function QueuePanel({
  queue,
  live,
  onRetry,
  onDiscard,
  onFlush,
  onResolve,
}: {
  queue: QueuedVisit[];
  live: boolean;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  onFlush: () => void;
  onResolve: (item: QueuedVisit, reason: string) => Promise<void>;
}) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  if (queue.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Saved on this device ({queue.length})
        </h2>
        {live && (
          <button type="button" onClick={onFlush} className="rounded-md px-2 py-1 text-xs text-primary hover:bg-muted">
            Sync now
          </button>
        )}
      </div>
      <ul className="space-y-2">
        {queue.map((item) => (
          <li key={item.key} className="rounded-xl border border-border p-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {item.label} · {item.payload.children + item.payload.adults + item.payload.seniors}
                <span className="ml-1 text-muted-foreground">
                  {new Date(item.visitedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                </span>
              </span>
              {item.state === "pending" && <span className="text-xs text-info">waiting</span>}
              {item.state === "failed" && (
                <button type="button" onClick={() => onRetry(item.key)} className="rounded-md px-2 py-1 text-xs text-primary hover:bg-muted">
                  Retry
                </button>
              )}
              {item.state !== "pending" && (
                <button
                  type="button"
                  aria-label="Discard this saved visit"
                  onClick={() => {
                    if (window.confirm(`Discard the saved visit for ${item.label}? It won't be recorded.`)) onDiscard(item.key);
                  }}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
                >
                  <Trash2 className="size-4" />
                </button>
              )}
            </div>
            {item.state === "failed" && item.error && <p className="mt-1 text-xs text-destructive">{item.error}</p>}
            {item.state === "needs_override" && (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-warning">
                  {(item.rules ?? []).map((r) => RULE_TITLES[r]).join(" · ")}. Add a reason to save it.
                </p>
                <div className="flex gap-2">
                  <input
                    value={reasons[item.key] ?? ""}
                    onChange={(e) => setReasons((r) => ({ ...r, [item.key]: e.target.value.slice(0, 500) }))}
                    placeholder="Reason"
                    className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2"
                  />
                  <button
                    type="button"
                    disabled={!(reasons[item.key] ?? "").trim()}
                    onClick={() => void onResolve(item, (reasons[item.key] ?? "").trim())}
                    className="h-10 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-40"
                  >
                    Save
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function DeviceSettings({
  enabled,
  lookup,
  live,
  onToggle,
}: {
  enabled: boolean;
  lookup: LookupCache | null;
  live: boolean;
  onToggle: (on: boolean) => void;
}) {
  // Approximate age label for the cached lookup; re-evaluated on each render, which is fine here.
  // eslint-disable-next-line react-hooks/purity
  const age = lookup ? Math.round((Date.now() - lookup.savedAt) / 60000) : null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4 text-sm">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold">Offline name lookup on this device</p>
          <p className="text-muted-foreground">
            Keeps names, card codes and household counts of recent visitors to this location on this tablet so you can
            search them without wifi. It expires after {Math.round(LOOKUP_TTL_MS / 3600000)} hours and is wiped when
            anyone signs out. Leave it off on shared or personal devices.
          </p>
          {enabled && lookup && (
            <p className="text-xs text-muted-foreground">
              {lookup.clients.length} households saved {age === 0 ? "just now" : `${age} min ago`}.
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={!enabled && !live}
          onClick={() => onToggle(!enabled)}
          className={cn(
            "relative h-8 w-14 shrink-0 rounded-full transition disabled:opacity-40",
            enabled ? "bg-primary" : "bg-secondary"
          )}
        >
          <span
            className={cn(
              "absolute top-1 size-6 rounded-full bg-white transition-all",
              enabled ? "left-7" : "left-1"
            )}
          />
          <span className="sr-only">Offline name lookup</span>
        </button>
      </div>
    </section>
  );
}
