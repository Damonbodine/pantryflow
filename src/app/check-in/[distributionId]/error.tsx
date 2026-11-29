"use client";

import Link from "next/link";

// Shown if the session can't be opened (wrong link, another organization's
// session, or no permission). The server's message is not shown verbatim.
export default function CheckInError({ reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <p className="text-xl font-semibold">This check-in session couldn&apos;t be opened</p>
        <p className="text-muted-foreground">
          It may have been closed, or your account may not have access to it. Pick a session from the check-in list.
        </p>
        <div className="flex gap-3">
          <Link href="/check-in" className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground">
            All sessions
          </Link>
          <button
            type="button"
            onClick={() => (reset ? reset() : window.location.reload())}
            className="rounded-xl border border-border px-5 py-3"
          >
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
