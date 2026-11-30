import { describe, expect, it } from "vitest";
import { landEverywhere } from "../world/testing/terrain-fixtures.ts";
import { WorldGrid } from "../world/world-grid.ts";
import type { ClimateProfile } from "./island-layout.ts";
import { measureRainShadow } from "./rain-shadow.ts";

const GRID = new WorldGrid({ cellSize: 10, cellsPerSide: 64 });
const RIDGE_COLUMN = 28;
const RIDGE_HEIGHT = 920;
const PLAIN_HEIGHT = 240;
const RIDGE_WIDTH_CELLS = 7;

const WARM_EAST: ClimateProfile = {
  desert: null,
  moistureOffset: 0,
  temperatureOffset: 0,
  warmthX: 5,
  warmthZ: 0,
  wetlandShare: 0.03,
};

function ridgeHeights(): Float32Array {
  const heights = new Float32Array(GRID.cellCount).fill(PLAIN_HEIGHT);

  for (let row = 0; row < GRID.cellsPerSide; row += 1) {
    for (let column = 0; column < GRID.cellsPerSide; column += 1) {
      const distance = Math.abs(column - RIDGE_COLUMN) / RIDGE_WIDTH_CELLS;

      if (distance < 1) {
        heights[GRID.index(column, row)] = PLAIN_HEIGHT + (RIDGE_HEIGHT - PLAIN_HEIGHT) * (1 - distance * distance);
      }
    }
  }

  return heights;
}

describe("rain shadow", () => {
  it("lifts moisture on the windward slope and dries the leeward valley behind a ridge", () => {
    const heights = ridgeHeights();
    const effect = measureRainShadow(GRID, heights, landEverywhere(GRID.cellCount), WARM_EAST);

    const middleRow = 32;
    const windward = effect[GRID.index(RIDGE_COLUMN - 4, middleRow)];
    const leeward = effect[GRID.index(RIDGE_COLUMN + 10, middleRow)];

    expect(windward).toBeGreaterThan(0.03);
    expect(leeward).toBeLessThan(-0.1);
  });

  it("leaves off-island cells and calm profiles untouched", () => {
    const heights = ridgeHeights();
    const calm: ClimateProfile = { ...WARM_EAST, warmthX: 0, warmthZ: 0 };

    expect(measureRainShadow(GRID, heights, new Float32Array(GRID.cellCount).fill(-10), WARM_EAST)).toEqual(
      new Float32Array(GRID.cellCount)
    );
    expect(measureRainShadow(GRID, heights, landEverywhere(GRID.cellCount), calm)).toEqual(
      new Float32Array(GRID.cellCount)
    );
  });
});
