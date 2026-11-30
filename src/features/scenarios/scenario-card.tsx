import { Check, ChevronDown, Circle } from "lucide-react";
import { useId, useState } from "react";
import type { ScenarioGoalView, ScenarioView } from "../../content/scenarios.ts";
import { Badge } from "../../design/badge.tsx";
import { cn } from "../../design/cn.ts";
import { GameIcon } from "../../design/game-icon.tsx";
import { Island } from "../../design/island.tsx";
import { FOCUS_RING } from "../../design/styles.ts";
import { useInterfaceStore } from "../interface/interface-store.ts";
import { useWorldStore } from "../world/world-store.ts";
import { SCENARIO_ICONS } from "./scenario-icons.ts";

function initiallyExpanded(): boolean {
  return !window.matchMedia("(max-height: 32rem)").matches;
}

function outcomeBadge(scenario: ScenarioView) {
  if (scenario.outcome === "won") {
    return <Badge tone="meadow">Completed</Badge>;
  }

  if (scenario.outcome === "lost") {
    return <Badge tone="ember">Failed</Badge>;
  }

  if (scenario.timeLimitYears !== null) {
    return <Badge tone="dawn">{`By Year ${scenario.timeLimitYears}`}</Badge>;
  }

  return null;
}

function GoalItem({ goal }: { readonly goal: ScenarioGoalView }) {
  return (
    <li className="flex items-center gap-2 text-xs">
      {goal.isComplete ? (
        <Check aria-hidden="true" className="text-meadow shrink-0" size={14} />
      ) : (
        <Circle aria-hidden="true" className="text-ink-muted shrink-0" size={13} />
      )}

      <span className={cn("min-w-0 flex-1", goal.isComplete ? "text-ink-muted line-through" : "text-ink")}>
        {goal.label}
      </span>

      <span className="text-ink-muted shrink-0 tabular-nums">{`${goal.current}/${goal.target}`}</span>
    </li>
  );
}

function useScenarioCardState() {
  const [isExpanded, setExpanded] = useState(initiallyExpanded);
  const contentId = useId();

  function handleToggle(): void {
    setExpanded(!isExpanded);
  }

  return { contentId, handleToggle, isExpanded };
}

function ScenarioPanel({
  className,
  scenario,
}: {
  readonly className?: string | undefined;
  readonly scenario: ScenarioView;
}) {
  const { contentId, handleToggle, isExpanded } = useScenarioCardState();
  const completedCount = scenario.goals.filter((goal) => {
    return goal.isComplete;
  }).length;

  return (
    <Island className={cn("motion-safe:animate-notice-in shrink-0", className)}>
      <section aria-label="Scenario goals">
        <button
          aria-controls={contentId}
          aria-expanded={isExpanded}
          className={cn(
            "hover:bg-paper-hover rounded-island flex w-full items-center gap-3 px-3 py-2.5 text-left",
            FOCUS_RING
          )}
          onClick={handleToggle}
          type="button"
        >
          <span className="bg-dawn-soft grid size-10 shrink-0 place-items-center rounded-xl">
            <GameIcon name={SCENARIO_ICONS[scenario.id]} size={30} />
          </span>

          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-ink-muted text-2xs font-bold tracking-wider uppercase">
              {`Scenario · ${completedCount} of ${scenario.goals.length}`}
            </span>

            <span className="truncate text-base leading-tight font-bold">{scenario.name}</span>
          </span>

          <ChevronDown
            aria-hidden="true"
            className={cn("text-ink-muted shrink-0", { "rotate-180": isExpanded })}
            size={16}
          />
        </button>

        <div className="flex flex-col gap-2.5 px-3.5 pb-3" hidden={!isExpanded} id={contentId}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-ink-soft text-xs leading-snug">{scenario.summary}</p>

            {outcomeBadge(scenario)}
          </div>

          <ul aria-label="Objectives" className="flex flex-col gap-1.5">
            {scenario.goals.map((goal) => {
              return <GoalItem goal={goal} key={goal.label} />;
            })}
          </ul>
        </div>
      </section>
    </Island>
  );
}

export function ScenarioCard({ className }: { readonly className?: string | undefined }) {
  const scenario = useWorldStore((state) => {
    return state.snapshot === null ? null : state.snapshot.scenario;
  });
  const isSettingsOpen = useInterfaceStore((state) => {
    return state.isSettingsOpen;
  });

  if (scenario === null) {
    return null;
  }

  return <ScenarioPanel className={cn(className, { invisible: isSettingsOpen })} scenario={scenario} />;
}
