"use client";

export const dynamic = "force-dynamic";

import { RoleGuard } from "@/components/auth/RoleGuard";
import { OrganizationSettings } from "@/components/settings/OrganizationSettings";

export default function SettingsPage() {
  return (
    <RoleGuard allowedRoles={["Admin"]}>
      <OrganizationSettings />
    </RoleGuard>
  );
}
