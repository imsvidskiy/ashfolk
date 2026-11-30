import { describe, expect, it } from "vitest";
import { addStructure, MORNING, SocietyHarness, settle, teach } from "../testing/test-society.ts";
import {
  addBeliefAffinity,
  beliefBraveryBonus,
  beliefBuildMultiplier,
  beliefCropMultiplier,
  beliefHealingMultiplier,
  beliefLearningMultiplier,
  beliefOf,
  beliefTravelMultiplier,
  updateBeliefs,
} from "./beliefs.ts";

describe("tribe beliefs", () => {
  it("dedicates a completed totem to the strongest affinity and grants its blessings", () => {
    const harness = new SocietyHarness({ day: MORNING });
    const tribe = settle(harness, 5);

    teach(tribe, ["fire", "totem"]);

    const totem = addStructure(harness, tribe, { kind: "totem", x: tribe.campX + 6, z: tribe.campZ });

    tribe.buildings.totemId = totem.id;
    expect(beliefOf(tribe)).toBeNull();

    addBeliefAffinity(tribe, "earth", 4);
    updateBeliefs(tribe, 0.2, harness.context);

    expect(beliefOf(tribe)).toBe("earth");
    expect(beliefCropMultiplier(tribe)).toBeGreaterThan(1);
    expect(beliefHealingMultiplier(tribe)).toBeGreaterThan(1);
    expect(harness.chronicle.takeEntries()).toContainEqual(
      expect.objectContaining({ category: "era", text: expect.stringContaining("Cult of the Green Earth") })
    );
  });

  it("gives distinct bonuses to flame, sky and stone cults", () => {
    const harness = new SocietyHarness({ day: MORNING });
    const tribe = settle(harness, 4);

    tribe.belief = "flame";
    expect(beliefLearningMultiplier(tribe)).toBeGreaterThan(1);

    tribe.belief = "sky";
    expect(beliefTravelMultiplier(tribe)).toBeGreaterThan(1);

    tribe.belief = "stone";
    expect(beliefBuildMultiplier(tribe)).toBeGreaterThan(1);
    expect(beliefBraveryBonus(tribe)).toBeGreaterThan(0);
  });

  it("lifts faith when a sky cult endures a storm", () => {
    const harness = new SocietyHarness({ day: MORNING });
    const tribe = settle(harness, 4);

    tribe.belief = "sky";
    tribe.faith = 40;
    harness.weather.setKind("storm");
    harness.weather.state.precipitation = 0.85;
    harness.step();

    const before = tribe.faith;

    updateBeliefs(tribe, 1, harness.context);

    expect(tribe.faith).toBeGreaterThan(before);
  });
});
