import { describe, expect, it } from "vitest";
import { PlantSpecies } from "../../content/plants.ts";
import { firstMemberTick, runToCompletion, SocietyHarness, settle, teach } from "../testing/test-society.ts";
import { plantInCell } from "../testing/test-world.ts";
import { planConstruction } from "./construction.ts";
import { chooseWork } from "./work-planner.ts";

const TRIBE_SIZE = 6;

describe("work planning", () => {
  it("does not hunt before spears are known", () => {
    const harness = new SocietyHarness();

    const tribe = settle(harness, TRIBE_SIZE);

    const tick = firstMemberTick(harness, tribe);

    harness.fauna.spawnHerd("deer", tribe.campX + 100, tribe.campZ, 4, harness.random);

    for (let attempt = 0; attempt < 30; attempt += 1) {
      expect(chooseWork(tick)?.kind).not.toBe("hunt");
    }
  });

  it("collects the timber for a hut it plans but cannot afford yet", () => {
    const harness = new SocietyHarness({ day: 0.4 });

    const tribe = settle(harness, TRIBE_SIZE);

    const tick = firstMemberTick(harness, tribe);

    teach(tribe, ["shelter", "huts"]);
    tribe.stock.wood = 15;
    tribe.lastScarcity.berries = harness.context.environment.day;
    plantInCell(harness.world, harness.world.grid.cellAt(tribe.campX + 30, tribe.campZ), PlantSpecies.Oak);
    planConstruction(tribe, harness.context);

    expect(tribe.stall.kind).toBe("hut");
    expect(tribe.buildings.constructionSiteId).toBeNull();

    const job = chooseWork(tick);

    if (job?.kind !== "chop") {
      throw new Error("Expected a villager to gather wood");
    }

    expect(runToCompletion(job, tick, 120)).toBe(true);
    planConstruction(tribe, harness.context);

    expect(harness.buildings.find(tribe.buildings.constructionSiteId)?.kind).toBe("hut");
  });
});
