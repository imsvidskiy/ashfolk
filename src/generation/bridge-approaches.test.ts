import { describe, expect, it } from "vitest";
import type { Crossing } from "../world/crossings.ts";
import { touchesWaterCell } from "../world/terrain-sampling.ts";
import { createTerrainData } from "../world/testing/terrain-fixtures.ts";
import { NO_WATER } from "../world/water.ts";
import { WorldGrid } from "../world/world-grid.ts";
import { gradeBridgeApproaches } from "./bridge-approaches.ts";
import { BRIDGE_BANK_CLEARANCE } from "./generation-options.ts";

const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 32 });
const bridge: Crossing = {
  endDeck: 101,
  endExtension: 0,
  endX: 15,
  endZ: 5,
  id: 0,
  kind: "footbridge",
  seed: 0.7,
  spanDeck: 101.6,
  startDeck: 101,
  startExtension: 0,
  startX: -15,
  startZ: 5,
};

describe("grading bridge approaches", () => {
  it("rounds dry hummocks behind both landings while retaining the natural drainage heights", () => {
    const terrain = createTerrainData(grid);

    terrain.height.fill(100);
    terrain.waterSurface.fill(NO_WATER);

    const hummocks = [-45, 45].map((x) => {
      return grid.cellAt(x, 5);
    });
    const far = grid.cellAt(105, 5);
    const bank = grid.cellAt(-15, 5);
    const reserved = grid.cellAt(45, -5);

    for (const cell of [...hummocks, far, bank, reserved]) {
      terrain.height[cell] += 3;
    }
    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      if (Math.abs(grid.cellCenterX(cell)) < 10) {
        terrain.waterSurface[cell] = 101;
      }
    }

    const natural = terrain.height.slice();
    const water = terrain.waterSurface.slice();

    gradeBridgeApproaches(grid, terrain, [bridge], BRIDGE_BANK_CLEARANCE, (cell) => {
      return cell === reserved;
    });

    for (const cell of hummocks) {
      expect(terrain.height[cell]).toBeLessThan(natural[cell] - 0.5);
    }

    expect(terrain.height[reserved]).toBe(natural[reserved]);
    expect(terrain.height[far]).toBe(natural[far]);
    expect(terrain.height[bank]).toBe(natural[bank]);
    expect(terrain.waterSurface).toEqual(water);

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      expect(terrain.height[cell] + terrain.carving[cell]).toBe(natural[cell]);
    }
    const hasChangedShore = natural.some((height, cell) => {
      return touchesWaterCell(terrain, grid, cell) && terrain.height[cell] !== height;
    });
    expect(hasChangedShore).toBe(false);
  });
});
