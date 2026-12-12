import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { es } from "@/i18n/es";
import { USER_PHASES, type UserPhaseId } from "@/lib/pipeline/phases";

/**
 * The four phases of the flow. Phases that are not built yet stay visible but
 * disabled, marked "Próximamente".
 */
export function PhaseStepper({ current }: { current: UserPhaseId }) {
  const currentIndex = USER_PHASES.findIndex((phase) => phase.id === current);

  return (
    <ol aria-label={es.upload.stepperLabel} className="flex items-center gap-2">
      {USER_PHASES.map((phase, index) => {
        const done = phase.available && index < currentIndex;
        const active = index === currentIndex;
        return (
          <li key={phase.id} className="flex min-w-0 flex-1 items-center gap-2">
            <div
              aria-current={active ? "step" : undefined}
              aria-disabled={!phase.available || undefined}
              className={cn(
                "flex min-w-0 flex-1 items-center gap-2.5 rounded-md border px-3 py-2",
                active && "border-primary bg-primary/5",
                !phase.available && "border-dashed text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums",
                  active || done ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {done ? <CheckIcon className="size-3.5" aria-hidden /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block truncate text-sm", active && "font-medium")}>{es.phase[phase.id]}</span>
                {!phase.available && <span className="block text-xs">{es.common.comingSoon}</span>}
              </span>
            </div>
            {index < USER_PHASES.length - 1 && <span className="h-px w-3 shrink-0 bg-border" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
