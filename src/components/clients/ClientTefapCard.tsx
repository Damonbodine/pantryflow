"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TefapBadge } from "@/components/checkin/TefapBadge";
import {
  TefapDeclarationFields,
  draftIsComplete,
  emptyTefapDraft,
  signedAtFromDraft,
  type TefapDraft,
} from "@/components/checkin/TefapDeclarationFields";
import { errorMessage, type TefapStatus } from "@/lib/checkin/rules";
import { toast } from "sonner";

/** TEFAP self-declaration on the client page: status, details, and a form to record a new one. */
export function ClientTefapCard({ clientId, householdSize }: { clientId: Id<"clients">; householdSize: number }) {
  const tefap = useAuthedQuery(api.checkIn.tefapForClient, { clientId });
  const record = useMutation(api.checkIn.recordTefapDeclaration);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TefapDraft>(emptyTefapDraft);
  const [saving, setSaving] = useState(false);

  if (!tefap) return null;

  const save = async () => {
    if (!draftIsComplete(draft)) return;
    setSaving(true);
    try {
      await record({
        clientId,
        signedAt: signedAtFromDraft(draft),
        householdSize: Math.max(1, householdSize),
        incomeAtOrBelowThreshold: draft.incomeAtOrBelowThreshold === true,
        programs: draft.programs,
      });
      toast.success("TEFAP declaration saved");
      setEditing(false);
      setDraft(emptyTefapDraft());
    } catch (err) {
      toast.error("Couldn't save", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="shadow-warm">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span>TEFAP</span>
          <TefapBadge status={tefap.status as TefapStatus} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {tefap.signedAt ? (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Signed</span>
              <span>{new Date(tefap.signedAt).toLocaleDateString()}</span>
            </div>
            {tefap.expiresAt && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Renew by</span>
                <span>{new Date(tefap.expiresAt).toLocaleDateString()}</span>
              </div>
            )}
            {tefap.details && (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Household on declaration</span>
                  <span>{tefap.details.householdSize ?? "-"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Income at or below threshold</span>
                  <span>{tefap.details.incomeAtOrBelowThreshold === null ? "-" : tefap.details.incomeAtOrBelowThreshold ? "Yes" : "No"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Programs</span>
                  <span>{tefap.details.programs.length ? tefap.details.programs.join(", ") : "None"}</span>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No self-declaration on file.</p>
        )}

        {editing ? (
          <div className="space-y-3">
            <TefapDeclarationFields
              value={draft}
              onChange={setDraft}
              householdSize={Math.max(1, householdSize)}
              limits={tefap.limits}
              perAdditional={null}
              note={null}
            />
            <div className="flex gap-2">
              <Button onClick={save} disabled={saving || !draftIsComplete(draft)}>
                Save declaration
              </Button>
              <Button variant="outline" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" onClick={() => setEditing(true)}>
            {tefap.signedAt ? "Record a new declaration" : "Record declaration"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
