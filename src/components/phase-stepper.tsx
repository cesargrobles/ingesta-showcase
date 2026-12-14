import { es } from "@/i18n/es";
import { USER_PHASES, type UserPhaseId } from "@/lib/pipeline/phases";
import { cn } from "@/lib/utils";

/**
 * The four phases of the flow, drawn as the same line as the dashboard's
 * track. Phases that are not built yet stay visible on a dashed stretch,
 * marked "Próximamente".
 */
export function PhaseStepper({ current }: { current: UserPhaseId }) {
  const currentIndex = USER_PHASES.findIndex((phase) => phase.id === current);

  return (
    <ol aria-label={es.upload.stepperLabel} className="flex items-start">
      {USER_PHASES.map((phase, index) => {
        const active = index === currentIndex;
        const done = phase.available && index < currentIndex;
        const next = USER_PHASES[index + 1];
        return (
          <li
            key={phase.id}
            aria-current={active ? "step" : undefined}
            className={cn("min-w-0", index < USER_PHASES.length - 1 ? "flex-1" : "flex-none")}
          >
            <span className="relative flex h-4 items-center" aria-hidden>
              {next && (
                <span
                  className={cn(
                    "absolute top-1/2 right-0 left-2 -translate-y-1/2",
                    next.available ? "h-0.5 bg-foreground/80" : "border-t-2 border-dashed border-foreground/30",
                  )}
                />
              )}
              <span
                className={cn(
                  "relative size-4 rounded-full border-[3px] bg-background",
                  !phase.available && "border-dashed border-foreground/30",
                  phase.available && (active || done ? "border-primary" : "border-foreground/80"),
                  active && "bg-primary",
                )}
              />
            </span>
            <span className={cn("mt-2 block pr-4 text-sm", active && "font-semibold", !phase.available && "text-muted-foreground")}>
              {es.phase[phase.id]}
            </span>
            {!phase.available && <span className="block text-xs text-muted-foreground">{es.common.comingSoon}</span>}
          </li>
        );
      })}
    </ol>
  );
}
