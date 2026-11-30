import { ArrowRight } from "lucide-react";
import { useLaunchStore } from "../../app/launch-store.ts";
import { SCENARIO_IDS, SCENARIOS, type ScenarioDefinition } from "../../content/scenarios.ts";
import { Badge } from "../../design/badge.tsx";
import { GameIcon } from "../../design/game-icon.tsx";
import { RowButton } from "../../design/row-button.tsx";
import { SCENARIO_ICONS } from "./scenario-icons.ts";

function useScenarioItem(scenario: ScenarioDefinition) {
  const createWorld = useLaunchStore((state) => {
    return state.createWorld;
  });

  function handleStart(): void {
    createWorld({
      name: scenario.name,
      scenario: scenario.id,
      seed: scenario.seed,
      shape: scenario.shape,
      size: scenario.size,
    });
  }

  return { handleStart };
}

function ScenarioItem({ scenario }: { readonly scenario: ScenarioDefinition }) {
  const { handleStart } = useScenarioItem(scenario);

  return (
    <RowButton
      leading={
        <span className="bg-dawn-soft grid size-10 shrink-0 place-items-center rounded-xl">
          <GameIcon name={SCENARIO_ICONS[scenario.id]} size={30} />
        </span>
      }
      onClick={handleStart}
      trailing={<ArrowRight aria-hidden="true" className="text-ink-muted shrink-0" size={16} />}
    >
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="text-ink text-sm font-bold">{scenario.name}</span>

        {scenario.timeLimitYears === null ? null : <Badge tone="dawn">{`${scenario.timeLimitYears} yr`}</Badge>}
      </span>

      <span className="text-ink-soft text-xs leading-snug">{scenario.summary}</span>
    </RowButton>
  );
}

export function ScenarioList() {
  return (
    <ul aria-label="Scenarios" className="flex flex-col gap-1">
      {SCENARIO_IDS.map((id) => {
        return <ScenarioItem key={id} scenario={SCENARIOS[id]} />;
      })}
    </ul>
  );
}
