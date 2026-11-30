import type { IslandShapeKind } from "../world/island-shape.ts";
import type { IslandSizeKind } from "../world/island-size.ts";
import type { TechnologyId } from "./technologies.ts";
import { type WorldRules, worldRulesSchema } from "./world-rules.ts";

export const SCENARIO_IDS = ["first-iron", "river-kingdoms", "fire-mountain", "long-winter"] as const;

export type ScenarioId = (typeof SCENARIO_IDS)[number];

type ScenarioOutcome = "lost" | "playing" | "won";

type ScenarioGoalDefinition =
  | { readonly kind: "alliances"; readonly label: string; readonly target: number }
  | { readonly kind: "beliefs"; readonly label: string; readonly target: number }
  | { readonly kind: "bridges"; readonly label: string; readonly target: number }
  | { readonly kind: "foodStored"; readonly label: string; readonly target: number }
  | { readonly kind: "population"; readonly label: string; readonly target: number }
  | { readonly kind: "surviveYears"; readonly label: string; readonly target: number }
  | { readonly kind: "technology"; readonly label: string; readonly target: number; readonly technology: TechnologyId };

export interface ScenarioDefinition {
  readonly goals: readonly ScenarioGoalDefinition[];
  readonly id: ScenarioId;
  readonly name: string;
  readonly rules: WorldRules;
  readonly seed: number;
  readonly shape: IslandShapeKind;
  readonly size: IslandSizeKind;
  readonly startsInWinter: boolean;
  readonly startsWithVolcano: boolean;
  readonly summary: string;
  readonly temperatureOffset: number;
  readonly timeLimitYears: number | null;
}

export interface ScenarioState {
  readonly completedDay: number | null;
  readonly id: ScenarioId;
  readonly outcome: ScenarioOutcome;
}

export interface ScenarioGoalView {
  readonly current: number;
  readonly isComplete: boolean;
  readonly label: string;
  readonly target: number;
}

export interface ScenarioView {
  readonly completedDay: number | null;
  readonly goals: readonly ScenarioGoalView[];
  readonly id: ScenarioId;
  readonly name: string;
  readonly outcome: ScenarioOutcome;
  readonly summary: string;
  readonly timeLimitYears: number | null;
}

export interface ScenarioMetrics {
  readonly alliances: number;
  readonly beliefs: number;
  readonly bridges: number;
  readonly day: number;
  readonly foodStored: number;
  readonly population: number;
  readonly tribesWithTechnology: (technology: TechnologyId) => number;
  readonly year: number;
}

export const SCENARIOS: Readonly<Record<ScenarioId, ScenarioDefinition>> = {
  "fire-mountain": {
    goals: [
      { kind: "surviveYears", label: "Endure until Year 6", target: 6 },
      { kind: "beliefs", label: "Dedicate 2 tribe beliefs", target: 2 },
      { kind: "population", label: "Keep 18 islanders alive", target: 18 },
    ],
    id: "fire-mountain",
    name: "Shadow of the Fire Mountain",
    rules: worldRulesSchema.parse({
      fire: { spreadSpeed: 1.25 },
      life: { learningSpeed: 1.35 },
      storms: { lightningFrequency: 1.35 },
    }),
    seed: 19,
    shape: "round",
    size: "normal",
    startsInWinter: false,
    startsWithVolcano: true,
    summary:
      "An angry peak erupts above the island. Douse the ash fires, keep the clans alive and dedicate two totems.",
    temperatureOffset: 0,
    timeLimitYears: null,
  },
  "first-iron": {
    goals: [
      { kind: "technology", label: "Discover iron working", target: 1, technology: "iron" },
      { kind: "population", label: "Grow the island to 24 people", target: 24 },
    ],
    id: "first-iron",
    name: "The First Iron",
    rules: worldRulesSchema.parse({ life: { learningSpeed: 1.4 } }),
    seed: 14,
    shape: "round",
    size: "normal",
    startsInWinter: false,
    startsWithVolcano: false,
    summary: "Guide the fledgling camps from stone tools to the Iron Age before fifteen years pass.",
    temperatureOffset: 0,
    timeLimitYears: 15,
  },
  "long-winter": {
    goals: [
      { kind: "surviveYears", label: "Endure until Year 8", target: 8 },
      { kind: "population", label: "Keep 16 islanders warm and alive", target: 16 },
      { kind: "foodStored", label: "Store 60 food across the camps", target: 60 },
    ],
    id: "long-winter",
    name: "The Long Winter",
    rules: worldRulesSchema.parse({
      life: { sickness: 1.45 },
      water: { snowfall: 1.55, snowMelt: 0.7 },
    }),
    seed: 23,
    shape: "square",
    size: "normal",
    startsInWinter: true,
    startsWithVolcano: false,
    summary: "Bitter frost and camp sickness test the first clans. Keep hearths lit, tend the ill and fill the stores.",
    temperatureOffset: -6,
    timeLimitYears: null,
  },
  "river-kingdoms": {
    goals: [
      { kind: "bridges", label: "Build 2 timber bridges", target: 2 },
      { kind: "alliances", label: "Swear a defensive alliance", target: 1 },
    ],
    id: "river-kingdoms",
    name: "River Kingdoms",
    rules: worldRulesSchema.parse({ life: { learningSpeed: 1.5, rivalry: 0.7 } }),
    seed: 7,
    shape: "round",
    size: "normal",
    startsInWinter: false,
    startsWithVolcano: false,
    summary: "Span the island’s wide rivers with timber bridges and unite two neighboring clans in a sworn alliance.",
    temperatureOffset: 0,
    timeLimitYears: null,
  },
};

function goalProgress(goal: ScenarioGoalDefinition, metrics: ScenarioMetrics): number {
  switch (goal.kind) {
    case "alliances":
      return metrics.alliances;
    case "beliefs":
      return metrics.beliefs;
    case "bridges":
      return metrics.bridges;
    case "foodStored":
      return Math.floor(metrics.foodStored);
    case "population":
      return metrics.population;
    case "surviveYears":
      return metrics.year;
    case "technology":
      return metrics.tribesWithTechnology(goal.technology);
    default:
      return goal satisfies never;
  }
}

export function evaluateScenario(
  state: ScenarioState,
  metrics: ScenarioMetrics
): { readonly nextState: ScenarioState; readonly view: ScenarioView } {
  const definition = SCENARIOS[state.id];
  const goals: ScenarioGoalView[] = definition.goals.map((goal) => {
    const raw = goalProgress(goal, metrics);
    const isLockedWin = state.outcome === "won";
    const current = isLockedWin ? Math.max(raw, goal.target) : Math.min(raw, goal.target);

    return {
      current,
      isComplete: isLockedWin || raw >= goal.target,
      label: goal.label,
      target: goal.target,
    };
  });

  let nextState = state;

  if (state.outcome === "playing") {
    const allComplete = goals.every((goal) => {
      return goal.isComplete;
    });

    if (allComplete) {
      nextState = { completedDay: metrics.day, id: state.id, outcome: "won" };
    } else if (
      (metrics.population === 0 && metrics.day > 0.25) ||
      (definition.timeLimitYears !== null && metrics.year > definition.timeLimitYears)
    ) {
      nextState = { completedDay: metrics.day, id: state.id, outcome: "lost" };
    }
  }

  return {
    nextState,
    view: {
      completedDay: nextState.completedDay,
      goals,
      id: definition.id,
      name: definition.name,
      outcome: nextState.outcome,
      summary: definition.summary,
      timeLimitYears: definition.timeLimitYears,
    },
  };
}
