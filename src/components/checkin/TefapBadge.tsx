import { cn } from "@/lib/utils";
import { TEFAP_LABELS, type TefapStatus } from "@/lib/checkin/rules";

const TONE: Record<string, string> = {
  success: "badge-success",
  warning: "badge-warning",
  destructive: "badge-destructive",
  muted: "badge-muted",
};

export function TefapBadge({ status, className }: { status: TefapStatus; className?: string }) {
  const meta = TEFAP_LABELS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE[meta.tone],
        className
      )}
    >
      {meta.label}
    </span>
  );
}
