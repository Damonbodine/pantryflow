"use client";

export const dynamic = "force-dynamic";

import { RoleGuard } from "@/components/auth/RoleGuard";
import { MonthlyTefapReport } from "@/components/reports/MonthlyTefapReport";

export default function MonthlyTefapReportPage() {
  return (
    <RoleGuard allowedRoles={["Admin", "PantryManager"]}>
      <MonthlyTefapReport />
    </RoleGuard>
  );
}
