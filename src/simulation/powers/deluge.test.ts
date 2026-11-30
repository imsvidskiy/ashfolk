import { describe, expect, it } from "vitest";
import { brush, createPowerSimulation, settle } from "../testing/test-powers.ts";
import { centerCell } from "../testing/test-world.ts";

describe("deluge power", () => {
  it("scours a basin, douses wildfire, soaks ground and pools water once settled", () => {
    const simulation = createPowerSimulation();
    const center = centerCell(simulation.world);
    const initialHeight = simulation.world.terrain.height[center];

    simulation.usePower("tribe", 120, 0, {});
    simulation.usePower("fire", 0, 0, { radius: 45 });
    expect(simulation.fire.burningCount).toBeGreaterThan(0);

    brush(simulation, "deluge", 2.5);
    settle(simulation, 8);

    const [tribe] = simulation.society.tribes();

    expect(simulation.fire.burningCount).toBe(0);
    expect(simulation.world.terrain.height[center]).toBeLessThan(initialHeight - 1);
    expect(simulation.world.fields.wetness[center]).toBeGreaterThan(0.8);
    expect(tribe?.beliefAffinities?.sky).toBeGreaterThan(0);
  });

  it("refuses to pour a deluge outside the island", () => {
    const simulation = createPowerSimulation();
    const outside = simulation.world.grid.halfSize + 100;

    simulation.execute({ parameters: {}, powerId: "deluge", type: "usePower", x: outside, z: outside });

    expect(simulation.advance(0).notices).toEqual(["A deluge must fall on the island."]);
  });
});
