"use client";

import { ReactNode, useEffect } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { UserButton } from "@clerk/nextjs";
import { api } from "../../../convex/_generated/api";

/**
 * Makes sure the signed-in person has a PantryFlow user record, and holds them
 * on a "Waiting for access" screen until an Admin adds them to the organization.
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const currentUser = useQuery(api.users.getCurrentUser, isAuthenticated ? {} : "skip");
  const upsertCurrentUser = useMutation(api.users.upsertCurrentUser);

  useEffect(() => {
    if (isAuthenticated && currentUser === null) {
      upsertCurrentUser({}).catch(console.error);
    }
  }, [isAuthenticated, currentUser, upsertCurrentUser]);

  if (!isLoading && !isAuthenticated) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center p-6">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <p className="text-base font-semibold">Can&apos;t connect your account</p>
          <p className="text-sm text-muted-foreground">
            You&apos;re signed in, but the app couldn&apos;t verify your session. Try signing out and back in.
          </p>
          <UserButton />
        </div>
      </div>
    );
  }

  if (isLoading || currentUser === undefined || currentUser === null) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center text-muted-foreground">
        Loading...
      </div>
    );
  }

  if (!currentUser.isActive || !currentUser.organizationId) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center p-6">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <p className="text-base font-semibold">Waiting for access</p>
          <p className="text-sm text-muted-foreground">
            You&apos;re signed in as {currentUser.email || currentUser.name}. An Admin needs to add you to
            their organization before you can use PantryFlow.
          </p>
          <UserButton />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
