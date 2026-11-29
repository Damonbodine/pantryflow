"use client";

import { useMemo, useState } from "react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LoadingSkeleton } from "@/components/shared/LoadingSkeleton";
import { Download, Printer } from "lucide-react";

function currentMonthValue(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(value: string): { monthStart: number; monthEnd: number; tzOffsetMinutes: number } {
  const [y, m] = value.split("-").map(Number);
  const start = new Date(y, (m || 1) - 1, 1);
  const end = new Date(y, m || 1, 1);
  return { monthStart: start.getTime(), monthEnd: end.getTime(), tzOffsetMinutes: -start.getTimezoneOffset() };
}

function csvCell(value: string | number): string {
  const s = String(value);
  // Quote everything and neutralize spreadsheet formulas.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

const selectClass = "h-10 rounded-lg border border-input bg-background px-3 text-sm";

/**
 * Monthly TEFAP-style report: unduplicated and duplicated households,
 * individuals by age bracket, new vs returning, TEFAP-eligible visits and
 * pounds. Aggregates only; printable and exportable to CSV.
 */
export function MonthlyTefapReport() {
  const [month, setMonth] = useState(currentMonthValue);
  const [locationId, setLocationId] = useState<string>("");
  const me = useAuthedQuery(api.users.getCurrentUser);
  const locations = useAuthedQuery(api.locations.list, {});
  const range = useMemo(() => monthRange(month), [month]);
  const report = useAuthedQuery(api.reports.monthly, {
    ...range,
    ...(locationId ? { locationId: locationId as Id<"locations"> } : {}),
  });

  const visibleLocations = useMemo(() => {
    if (!locations || !me) return [];
    if (me.role === "Admin") return locations;
    const assigned = new Set((me.assignedLocationIds ?? []).map((id) => id as string));
    return locations.filter((l) => assigned.has(l._id));
  }, [locations, me]);

  const monthLabel = new Date(range.monthStart).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const rows: [string, string, string | number][] = report
    ? [
        ["Report", "Organization", report.organizationName],
        ["Report", "Location", report.locationName],
        ["Report", "Month", monthLabel],
        ["Households", "Unduplicated households", report.households.unduplicated],
        ["Households", "Duplicated households (visits)", report.households.duplicated],
        ["Households", "New households", report.households.new],
        ["Households", "Returning households", report.households.returning],
        ["Individuals (unduplicated)", "Ages 0-17", report.individuals.agesUnduplicated.children],
        ["Individuals (unduplicated)", "Ages 18-59", report.individuals.agesUnduplicated.adults],
        ["Individuals (unduplicated)", "Ages 60+", report.individuals.agesUnduplicated.seniors],
        ["Individuals (unduplicated)", "Age not recorded", report.individuals.agesUnduplicated.unknown],
        ["Individuals (unduplicated)", "Total", report.individuals.unduplicated],
        ["Individuals (duplicated)", "Ages 0-17", report.individuals.agesDuplicated.children],
        ["Individuals (duplicated)", "Ages 18-59", report.individuals.agesDuplicated.adults],
        ["Individuals (duplicated)", "Ages 60+", report.individuals.agesDuplicated.seniors],
        ["Individuals (duplicated)", "Age not recorded", report.individuals.agesDuplicated.unknown],
        ["Individuals (duplicated)", "Total", report.individuals.duplicated],
        ["TEFAP", "TEFAP-eligible visits", report.tefap.eligibleVisits],
        ["TEFAP", "TEFAP-eligible households (unduplicated)", report.tefap.eligibleHouseholds],
        ["TEFAP", "Individuals in TEFAP-eligible visits", report.tefap.eligibleIndividuals],
        ["TEFAP", "Visits recorded before TEFAP tracking", report.tefap.unknownVisits],
        ["Pounds", "Pounds distributed", report.pounds.distributed],
        ["Pounds", "Visits with a weight", report.pounds.visitsWithPounds],
        ["Pounds", "Pounds received (donations)", report.pounds.received],
        ["Data quality", "Visits with a staff override", report.quality.overrides],
        ["Data quality", "Offline visits needing review", report.quality.needsReview],
        ["Data quality", "Visits recorded offline", report.quality.offline],
        ...report.byDay.map(
          (d) => ["Daily", d.date, `${d.households} households / ${d.individuals} people / ${d.pounds} lbs`] as [string, string, string]
        ),
      ]
    : [];

  const downloadCsv = () => {
    if (!report) return;
    const lines = [["Section", "Metric", "Value"], ...rows].map((r) => r.map(csvCell).join(","));
    const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const place = report.locationName.replace(/[^\w-]+/g, "-").toLowerCase();
    a.download = `tefap-report-${month}-${place}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="print-plain space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Monthly TEFAP Report</h1>
          <p className="text-sm text-muted-foreground">
            {report ? `${report.organizationName} · ${report.locationName} · ${monthLabel}` : monthLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2 print:hidden">
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Month</span>
            <input
              type="month"
              value={month}
              max={currentMonthValue()}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className={selectClass}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">Location</span>
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className={selectClass}>
              <option value="">{me?.role === "Admin" ? "All locations" : "All my locations"}</option>
              {visibleLocations.map((l) => (
                <option key={l._id} value={l._id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline" size="lg" onClick={() => window.print()} disabled={!report}>
            <Printer className="mr-1 h-4 w-4" /> Print
          </Button>
          <Button size="lg" onClick={downloadCsv} disabled={!report}>
            <Download className="mr-1 h-4 w-4" /> CSV
          </Button>
        </div>
      </div>

      {!report ? (
        <LoadingSkeleton variant="dashboard" />
      ) : (
        <>
          {report.truncated && (
            <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
              This month has more visits than the report reads at once. Pick a single location for complete numbers.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Unduplicated households" value={report.households.unduplicated} />
            <Tile label="Visits (duplicated households)" value={report.households.duplicated} />
            <Tile label="Unduplicated individuals" value={report.individuals.unduplicated} />
            <Tile label="Pounds distributed" value={report.pounds.distributed} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="shadow-warm">
              <CardHeader>
                <CardTitle>Households</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    <Row label="Unduplicated households" value={report.households.unduplicated} />
                    <Row label="Duplicated households (visits)" value={report.households.duplicated} />
                    <Row label="New households (first visit ever)" value={report.households.new} />
                    <Row label="Returning households" value={report.households.returning} />
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card className="shadow-warm">
              <CardHeader>
                <CardTitle>TEFAP</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    <Row label="TEFAP-eligible visits" value={report.tefap.eligibleVisits} />
                    <Row label="TEFAP-eligible households (unduplicated)" value={report.tefap.eligibleHouseholds} />
                    <Row label="Individuals in TEFAP-eligible visits" value={report.tefap.eligibleIndividuals} />
                    <Row label="Visits recorded before TEFAP tracking" value={report.tefap.unknownVisits} muted />
                  </TableBody>
                </Table>
                {report.thresholdNote && <p className="mt-3 text-xs text-muted-foreground">{report.thresholdNote}</p>}
              </CardContent>
            </Card>
          </div>

          <Card className="shadow-warm">
            <CardHeader>
              <CardTitle>Individuals by age</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Age</TableHead>
                    <TableHead className="text-right">Unduplicated</TableHead>
                    <TableHead className="text-right">Duplicated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(
                    [
                      ["0-17", "children"],
                      ["18-59", "adults"],
                      ["60+", "seniors"],
                      ["Not recorded", "unknown"],
                    ] as const
                  ).map(([label, key]) => (
                    <TableRow key={key}>
                      <TableCell>{label}</TableCell>
                      <TableCell className="text-right tabular-nums">{report.individuals.agesUnduplicated[key].toLocaleString()}</TableCell>
                      <TableCell className="text-right tabular-nums">{report.individuals.agesDuplicated[key].toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="font-semibold">Total</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{report.individuals.unduplicated.toLocaleString()}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{report.individuals.duplicated.toLocaleString()}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              <p className="mt-3 text-xs text-muted-foreground">
                Unduplicated counts each household once, using its most recent visit this month.
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="shadow-warm">
              <CardHeader>
                <CardTitle>Pounds</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    <Row label="Pounds distributed" value={report.pounds.distributed} />
                    <Row label="Visits with a weight recorded" value={`${report.pounds.visitsWithPounds} of ${report.households.duplicated}`} />
                    <Row label="Pounds received (donations)" value={report.pounds.received} />
                    <Row label="Donation batches" value={report.pounds.donationBatches} muted />
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card className="shadow-warm">
              <CardHeader>
                <CardTitle>Data quality</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    <Row label="Visits with a staff override" value={report.quality.overrides} />
                    <Row label="Offline visits needing review" value={report.quality.needsReview} />
                    <Row label="Visits recorded offline" value={report.quality.offline} muted />
                    <Row label="Distribution sessions" value={report.distributions} muted />
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          {report.byDay.length > 0 && (
            <Card className="shadow-warm">
              <CardHeader>
                <CardTitle>By day</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Households</TableHead>
                      <TableHead className="text-right">People</TableHead>
                      <TableHead className="text-right">Pounds</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.byDay.map((d) => (
                      <TableRow key={d.date}>
                        <TableCell>
                          {new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{d.households}</TableCell>
                        <TableCell className="text-right tabular-nums">{d.individuals}</TableCell>
                        <TableCell className="text-right tabular-nums">{d.pounds.toLocaleString()}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          <p className="text-xs text-muted-foreground">
            Generated {new Date(report.generatedAt).toLocaleString()}. Check figures and definitions against your state
            agency&apos;s TEFAP reporting form before submitting.
          </p>
        </>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <Card className="shadow-warm">
      <CardContent className="pt-2">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-3xl font-bold tabular-nums">{value.toLocaleString()}</p>
      </CardContent>
    </Card>
  );
}

function Row({ label, value, muted = false }: { label: string; value: number | string; muted?: boolean }) {
  return (
    <TableRow>
      <TableCell className={muted ? "text-muted-foreground" : undefined}>{label}</TableCell>
      <TableCell className="text-right font-medium tabular-nums">
        {typeof value === "number" ? value.toLocaleString() : value}
      </TableCell>
    </TableRow>
  );
}
