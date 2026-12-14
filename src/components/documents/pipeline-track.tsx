import Link from "next/link";
import { es } from "@/i18n/es";
import type { DocumentStatus } from "@/lib/domain/document";
import {
  countGroup,
  GROUP_TONE,
  MAIN_LINE,
  SIDINGS,
  STATUS_GROUP_SLUGS,
  type StatusGroup,
  type Tone,
} from "@/lib/documents/status-groups";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const DOT: Record<Tone, string> = {
  go: "border-go",
  caution: "border-caution",
  stop: "border-stop",
  run: "border-run",
  idle: "border-idle",
};
const DOT_ACTIVE: Record<Tone, string> = {
  go: "bg-go",
  caution: "bg-caution",
  stop: "bg-stop",
  run: "bg-run",
  idle: "bg-idle",
};

function Station({
  group,
  count,
  active,
  line,
}: {
  group: StatusGroup;
  count: number;
  active: boolean;
  /** How this station connects to the next one: the main line, a siding, or nothing (end of the line). */
  line: "main" | "siding" | "none";
}) {
  const tone = GROUP_TONE[group];
  return (
    <li className="min-w-0 flex-1">
      <Link
        href={active ? "/inicio" : `/inicio?estado=${STATUS_GROUP_SLUGS[group]}`}
        aria-current={active ? "true" : undefined}
        className="group block rounded-sm pr-3"
      >
        <span className={cn("block text-3xl leading-none font-semibold tracking-tight", count === 0 && "text-muted-foreground/60")}>
          {formatNumber(count, 0)}
        </span>
        <span className="relative mt-3 flex h-4 items-center" aria-hidden>
          {line !== "none" && (
            <span
              className={cn(
                "absolute top-1/2 right-0 left-2 -translate-y-1/2",
                line === "main" ? "h-0.5 bg-foreground/80" : "border-t-2 border-dashed border-foreground/35",
              )}
            />
          )}
          <span
            className={cn(
              "relative size-4 rounded-full border-[3px] bg-background transition-transform group-hover:scale-110",
              DOT[tone],
              active && DOT_ACTIVE[tone],
            )}
          />
        </span>
        <span className={cn("mt-2 block truncate text-sm", active ? "font-semibold" : "text-muted-foreground group-hover:text-foreground")}>
          {es.statusGroup[group]}
        </span>
      </Link>
    </li>
  );
}

/**
 * The pipeline drawn as a railway line: each station is a group of statuses
 * with the number of documents waiting there. Illegible and failed documents
 * sit on a siding, off the main line. Clicking a station filters the list.
 */
export function PipelineTrack({ byStatus, active }: { byStatus: Partial<Record<DocumentStatus, number>>; active?: StatusGroup }) {
  return (
    <nav aria-label={es.home.trackLabel} className="flex items-start gap-10">
      <ol className="flex min-w-0 flex-[2] items-start">
        {MAIN_LINE.map((group, index) => (
          <Station
            key={group}
            group={group}
            count={countGroup(byStatus, group)}
            active={active === group}
            line={index < MAIN_LINE.length - 1 ? "main" : "none"}
          />
        ))}
      </ol>
      <ol className="flex min-w-0 flex-1 items-start">
        {SIDINGS.map((group, index) => (
          <Station
            key={group}
            group={group}
            count={countGroup(byStatus, group)}
            active={active === group}
            line={index < SIDINGS.length - 1 ? "siding" : "none"}
          />
        ))}
      </ol>
    </nav>
  );
}
