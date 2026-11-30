import { describe, expect, it } from "vitest";
import { PLANT_SPECIES_NAMES, SAVE_VERSION, savedWorldStateSchema, summarizeWorld } from "../simulation/saved-world.ts";
import { createCalmSimulation, snapshotOf } from "../simulation/testing/test-simulation.ts";
import { evaluateScenario, SCENARIO_IDS, SCENARIOS, type ScenarioMetrics } from "./scenarios.ts";

function baseMetrics(overrides: Partial<ScenarioMetrics> = {}): ScenarioMetrics {
  return {
    alliances: 0,
    beliefs: 0,
    bridges: 0,
    day: 2,
    foodStored: 20,
    population: 18,
    tribesWithTechnology: () => {
      return 0;
    },
    year: 1,
    ...overrides,
  };
}

describe("playable scenarios", () => {
  it("defines valid rules and goals for every scenario", () => {
    for (const id of SCENARIO_IDS) {
      const scenario = SCENARIOS[id];

      expect(scenario.goals.length).toBeGreaterThan(0);
      expect(scenario.seed).toBeGreaterThanOrEqual(1);
    }
  });

  it("locks victory once all objectives are fulfilled and detects time-limit losses", () => {
    const initial = { completedDay: null, id: "first-iron" as const, outcome: "playing" as const };
    const won = evaluateScenario(
      initial,
      baseMetrics({
        day: 9.5,
        population: 26,
        tribesWithTechnology: (tech) => {
          return tech === "iron" ? 1 : 0;
        },
        year: 8,
      })
    );

    expect(won.nextState.outcome).toBe("won");
    expect(won.view.outcome).toBe("won");

    const afterFreeplay = evaluateScenario(won.nextState, baseMetrics({ day: 25, population: 10, year: 22 }));

    expect(afterFreeplay.nextState.outcome).toBe("won");
    expect(
      afterFreeplay.view.goals.every((goal) => {
        return goal.isComplete;
      })
    ).toBe(true);

    const expired = evaluateScenario(initial, baseMetrics({ day: 50, population: 20, year: 16 }));

    expect(expired.nextState.outcome).toBe("lost");
  });

  it("starts a scenario inside Simulation and persists its state across saves", () => {
    const simulation = createCalmSimulation();

    simulation.populate();
    simulation.startScenario("river-kingdoms");

    expect(simulation.scenario?.id).toBe("river-kingdoms");
    expect(simulation.scenario?.outcome).toBe("playing");

    const snapshot = snapshotOf(simulation);
    const parsed = savedWorldStateSchema.safeParse({
      generationFingerprint: simulation.world.generationFingerprint,
      plantSpecies: PLANT_SPECIES_NAMES,
      request: {
        options: {
          dimensions: { cellSize: 20, cellsPerSide: 128 },
          erosionStrength: 1,
          shape: "round",
        },
        scenarioId: "river-kingdoms",
        seed: 7,
      },
      simulation: snapshot,
      summary: summarizeWorld(simulation),
      version: SAVE_VERSION,
    });

    expect(parsed.success).toBe(true);

    const copy = createCalmSimulation();

    copy.restore(structuredClone(snapshot));
    expect(copy.scenario?.id).toBe("river-kingdoms");
    expect(copy.scenario?.goals).toHaveLength(2);
  });
});
