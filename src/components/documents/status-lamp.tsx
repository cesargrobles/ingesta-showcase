import { es } from "@/i18n/es";
import type { DocumentStatus } from "@/lib/domain/document";
import { STATUS_TONE, type Tone } from "@/lib/documents/status-groups";
import { formatConfidence } from "@/lib/format";
import { cn } from "@/lib/utils";

const FILLED: Record<Tone, string> = {
  go: "bg-go",
  caution: "bg-caution",
  stop: "bg-stop",
  run: "bg-run",
  idle: "bg-idle",
};

const RING: Record<Tone, string> = {
  go: "border-go",
  caution: "border-caution",
  stop: "border-stop",
  run: "border-run",
  idle: "border-idle",
};

/**
 * A signal lamp: the only place colour carries meaning. Filled when the state
 * is settled, a ring when it is a stop that is not a fault, pulsing while the
 * system is working.
 */
export function Lamp({ tone, hollow = false, working = false, className }: { tone: Tone; hollow?: boolean; working?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        hollow ? cn("border-2 bg-transparent", RING[tone]) : FILLED[tone],
        working && "motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

export function StatusLamp({ status, className }: { status: DocumentStatus; className?: string }) {
  const tone = STATUS_TONE[status];
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap", className)}>
      {/* Illegible is a stop for a person to resolve (re-scan), not a system fault. */}
      <Lamp tone={tone} hollow={status === "illegible" || status === "uploaded"} working={tone === "run"} />
      {es.status[status]}
    </span>
  );
}

export interface ConfidenceThresholds {
  high: number;
  medium: number;
}

export function confidenceTone(value: number, thresholds: ConfidenceThresholds): Tone {
  if (value >= thresholds.high) return "go";
  if (value >= thresholds.medium) return "caution";
  return "stop";
}

export function ConfidenceLamp({ value, thresholds }: { value: number | null; thresholds: ConfidenceThresholds }) {
  if (value === null) return <span className="text-muted-foreground">{es.common.noValue}</span>;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <Lamp tone={confidenceTone(value, thresholds)} />
      {formatConfidence(value)}
    </span>
  );
}
