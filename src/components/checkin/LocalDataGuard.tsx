"use client";

import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";
import { clearCheckInDeviceData, clearIfOtherUser } from "@/lib/checkin/device";

/**
 * Wipes the check-in lookup list, saved session and cached check-in pages
 * when someone signs out, or when a different person signs in on the same
 * device. Unsynced visits stay queued so they still reach the server.
 */
export function LocalDataGuard() {
  const { isLoaded, isSignedIn, userId } = useAuth();

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      // Offline, Clerk can't confirm a session; don't treat that as a sign-out.
      if (typeof navigator !== "undefined" && navigator.onLine) void clearCheckInDeviceData();
      return;
    }
    if (userId) clearIfOtherUser(userId);
  }, [isLoaded, isSignedIn, userId]);

  return null;
}
