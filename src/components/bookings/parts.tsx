import { Download, Info } from "lucide-react";

import { cn } from "@/lib/utils";

// Small parts shared by Booking statistics and NPS (plan 4.15 and 4.16): the
// change from the period before, the grey line for what is in development or
// fetched by hand, a bar made of parts, and the Download Excel button.

export type Change = { text: string; tone: "up" | "down" | "flat" } | null;

export function ChangeText({ change, className }: { change: Change; className?: string }) {
  if (!change) return null;
  return (
    <span
      className={cn(
        "text-paragraph-xs font-medium",
        change.tone === "up" && "text-delta-up",
        change.tone === "down" && "text-delta-down",
        change.tone === "flat" && "text-muted-foreground",
        className,
      )}
    >
      {change.text}
    </span>
  );
}

export function InfoLine({ label, text }: { label?: string; text: string }) {
  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-lg bg-oc-gray-100 px-3.5 py-2.5 text-paragraph-xs text-foreground-alt">
      <Info aria-hidden="true" className="mt-0.5 size-4 flex-none" />
      <span>
        {label ? <strong className="font-semibold text-foreground">{label} </strong> : null}
        {text}
      </span>
    </div>
  );
}

/** A bar made of parts side by side, as shares of `max` (the parts' sum when left out). */
export function PartsBar({
  parts,
  max,
  tall = false,
  label,
}: {
  parts: { value: number; className: string }[];
  max?: number;
  tall?: boolean;
  label?: string;
}) {
  const total = max ?? parts.reduce((sum, p) => sum + p.value, 0);
  let x = 0;
  return (
    <svg
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("block w-full overflow-hidden rounded-full bg-oc-gray-100", tall ? "h-4" : "h-2")}
    >
      {total > 0
        ? parts.map((p, i) => {
            const width = (100 * p.value) / total;
            const rect = <rect key={i} x={x} y={0} width={width} height={10} className={p.className} />;
            x += width;
            return rect;
          })
        : null}
    </svg>
  );
}

export function DownloadButton({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      download
      className="inline-flex h-10 flex-none items-center gap-2 rounded-lg bg-primary px-4 text-paragraph-small font-medium text-primary-foreground no-underline focus-ring hover:bg-primary-hover"
    >
      <Download aria-hidden="true" className="size-4" />
      {label}
    </a>
  );
}

/** A choice of a few buttons, one pressed, for the client components. */
export const SEGMENT = "inline-flex overflow-hidden rounded-lg border border-border";
export const SEGMENT_BUTTON =
  "px-3 py-1.5 text-paragraph-xs text-muted-foreground focus-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground";
