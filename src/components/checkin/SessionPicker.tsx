"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { UserButton } from "@clerk/nextjs";
import { CloudOff, Loader2, MapPin, Play, ScanLine, Truck } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AccessGate } from "@/components/auth/AccessGate";
import { loadSession, type SavedSession } from "@/lib/checkin/device";
import { errorMessage } from "@/lib/checkin/rules";
import { useConnectivity } from "./useConnectivity";

const CHECK_IN_ROLES = ["Admin", "PantryManager", "VolunteerLead", "Volunteer"];

/** The check-in landing page: pick today's session, or open a walk-in one. */
export function SessionPicker() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { online } = useConnectivity();
  const [saved, setSaved] = useState<SavedSession | null>(null);
  // Reads the device-saved session after mount (localStorage is not available during SSR).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setSaved(loadSession()), []);

  if (!isAuthenticated && (!online || isLoading)) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-4 text-center">
          {online ? <Loader2 className="size-8 animate-spin text-muted-foreground" /> : <CloudOff className="size-8 text-warning" />}
          <p className="text-xl font-semibold">{online ? "Opening check-in..." : "You're offline"}</p>
          {saved && (
            <Link
              href={`/check-in/${saved.distributionId}`}
              className="rounded-2xl bg-primary px-6 py-4 text-lg font-semibold text-primary-foreground"
            >
              Continue {saved.name} at {saved.locationName}
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <AccessGate>
      <Picker />
    </AccessGate>
  );
}

function Picker() {
  const router = useRouter();
  const me = useQuery(api.users.getCurrentUser, {});
  const allowed = !!me && CHECK_IN_ROLES.includes(me.role);
  const data = useQuery(api.checkIn.sessions, allowed ? {} : "skip");
  const startWalkIn = useMutation(api.checkIn.startWalkInSession);
  const activate = useMutation(api.distributions.updateStatus);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (me && !allowed) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-center">
        <div className="space-y-3">
          <p className="text-xl font-semibold">Check-in is for distribution staff</p>
          <Link href="/dashboard" className="text-primary underline">
            Back to the dashboard
          </Link>
        </div>
      </div>
    );
  }

  const run = async (id: string, action: () => Promise<string>) => {
    setBusy(id);
    setError(null);
    try {
      const distributionId = await action();
      router.push(`/check-in/${distributionId}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <div className="min-h-dvh bg-background">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 sm:px-6">
        <ScanLine className="size-7 text-primary" />
        <div className="flex-1">
          <h1 className="text-xl font-bold">Check-in</h1>
          <p className="text-sm text-muted-foreground">Pick today&apos;s session to start checking families in.</p>
        </div>
        <Link href="/dashboard" className="hidden rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted sm:inline-block">
          Dashboard
        </Link>
        <UserButton />
      </header>

      <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
        {error && <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-destructive">{error}</p>}

        {!data ? (
          <div className="flex justify-center py-12">
            <Loader2 className="size-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Today</h2>
              {data.sessions.length === 0 && (
                <p className="rounded-2xl border border-dashed border-border p-6 text-center text-muted-foreground">
                  No active sessions right now.
                  {data.canStartSession ? " Open a walk-in session below." : " Ask a lead to open one."}
                </p>
              )}
              {data.sessions.map((s) =>
                s.status === "Active" ? (
                  <Link
                    key={s._id}
                    href={`/check-in/${s._id}`}
                    className="flex items-center gap-4 rounded-2xl border border-primary/40 bg-card p-5 shadow-warm transition active:scale-[0.99]"
                  >
                    <Truck className="size-8 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xl font-semibold">{s.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {s.locationName} · started {new Date(s.scheduledDate).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                      </p>
                    </div>
                    <span className="rounded-full bg-success/15 px-3 py-1 text-sm font-medium text-success">Open</span>
                  </Link>
                ) : (
                  <div key={s._id} className="flex items-center gap-4 rounded-2xl border border-border bg-card p-5">
                    <Truck className="size-8 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xl font-semibold">{s.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {s.locationName} · scheduled{" "}
                        {new Date(s.scheduledDate).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
                      </p>
                    </div>
                    {s.canActivate ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          void run(s._id, async () => {
                            await activate({ id: s._id, status: "Active" });
                            return s._id;
                          })
                        }
                        className="inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50"
                      >
                        {busy === s._id ? <Loader2 className="size-5 animate-spin" /> : <Play className="size-5" />} Start
                      </button>
                    ) : (
                      <span className="text-sm text-muted-foreground">Not started</span>
                    )}
                  </div>
                )
              )}
            </section>

            {data.canStartSession && data.locations.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Open a walk-in session</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {data.locations.map((l) => (
                    <button
                      key={l._id}
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(l._id, () => startWalkIn({ locationId: l._id as Id<"locations"> }))
                      }
                      className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 text-left transition active:scale-[0.99] disabled:opacity-50"
                    >
                      <MapPin className="size-6 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-semibold">{l.name}</span>
                        <span className="text-sm text-muted-foreground">{l.type}</span>
                      </span>
                      {busy === l._id && <Loader2 className="size-5 animate-spin" />}
                    </button>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">
                  Reuses today&apos;s walk-in session at that location if one is already open.
                </p>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
