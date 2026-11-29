"use client";

import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { AccessGate } from "@/components/auth/AccessGate";

// Bare layout for printable pages: no sidebar or header, still signed in.
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background print:bg-white">
      <AuthLoading>
        <div className="flex min-h-dvh items-center justify-center text-muted-foreground">Loading...</div>
      </AuthLoading>
      <Authenticated>
        <AccessGate>{children}</AccessGate>
      </Authenticated>
      <Unauthenticated>
        <AccessGate>{null}</AccessGate>
      </Unauthenticated>
    </div>
  );
}
