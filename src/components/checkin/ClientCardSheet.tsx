"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Loader2, Printer } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { formatCode, errorMessage } from "@/lib/checkin/rules";

/**
 * A printable wallet-size card with the client's name and card code. Staff
 * type the code at check-in for an instant match.
 * A QR code would need a QR library (a new dependency); see the PR follow-ups.
 */
export function ClientCardSheet({ clientId }: { clientId: Id<"clients"> }) {
  const card = useQuery(api.checkIn.clientCard, { clientId });
  const ensureCode = useMutation(api.checkIn.ensureClientCode);
  const requested = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (card && !card.clientCode && !requested.current) {
      requested.current = true;
      ensureCode({ clientId }).catch((err) => setError(errorMessage(err)));
    }
  }, [card, clientId, ensureCode]);

  if (!card) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-6 p-6 print:p-0">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-bold">Client card</h1>
          <p className="text-sm text-muted-foreground">Print on card stock and cut along the outline.</p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={!card.clientCode}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50"
        >
          <Printer className="size-5" /> Print
        </button>
      </div>
      {error && <p className="text-destructive print:hidden">{error}</p>}

      <div
        className="mx-auto flex flex-col justify-between rounded-xl border-2 border-dashed border-neutral-400 bg-white p-[0.18in] text-neutral-900"
        style={{ width: "3.375in", height: "2.125in" }}
      >
        <div className="flex items-start justify-between gap-2">
          <p className="text-[9pt] font-semibold uppercase tracking-wide text-neutral-600">{card.organizationName}</p>
          <p className="text-[8pt] text-neutral-500">Client card</p>
        </div>
        <div>
          <p className="text-[8pt] uppercase tracking-wide text-neutral-500">Card code</p>
          <p className="font-mono text-[26pt] font-bold leading-none tracking-[0.12em]">
            {card.clientCode ? formatCode(card.clientCode) : "......"}
          </p>
        </div>
        <div className="flex items-end justify-between gap-2">
          <p className="truncate text-[11pt] font-semibold">
            {card.firstName} {card.lastName}
          </p>
          {card.organizationPhone && <p className="shrink-0 text-[8pt] text-neutral-600">{card.organizationPhone}</p>}
        </div>
      </div>
      <p className="text-center text-sm text-muted-foreground print:hidden">
        Show this card at check-in. Codes skip look-alike characters (no 0/O or 1/I/L), so they&apos;re easy to read
        aloud.
      </p>
    </div>
  );
}
