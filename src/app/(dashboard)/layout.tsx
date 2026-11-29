"use client";

import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { AppHeader } from "@/components/layout/AppHeader";
import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { LoadingSkeleton } from "@/components/shared/LoadingSkeleton";
import { DemoMode } from "@/components/demo-mode";
import { AccessGate } from "@/components/auth/AccessGate";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full">
        <AuthLoading>
          <div className="flex-1 flex items-center justify-center min-h-screen">
            <LoadingSkeleton variant="dashboard" />
          </div>
        </AuthLoading>
        <Authenticated>
          <AccessGate>
            <AppSidebar />
            <div className="flex flex-1 flex-col">
              <div className="print:hidden">
                <AppHeader />
              </div>
              <main className="flex-1 p-6 bg-background print:p-0">{children}</main>
              <div className="print:hidden">
                <DemoMode />
              </div>
            </div>
          </AccessGate>
        </Authenticated>
        <Unauthenticated>
          <AccessGate>{null}</AccessGate>
        </Unauthenticated>
      </div>
    </SidebarProvider>
  );
}
