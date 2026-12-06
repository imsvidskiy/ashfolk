import { describe, expect, it } from "vitest";
import { Passage } from "../world/brooks.ts";
import type { CrossingSpan } from "../world/crossings.ts";
import { WorldGrid } from "../world/world-grid.ts";
import { BankRegions } from "./bank-regions.ts";

const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 16 });
const RIVER_COLUMN = 7;
const LEFT = grid.cellAt(-50, 0);
const RIGHT = grid.cellAt(50, 0);
const BRIDGE: CrossingSpan = {
  endX: 15,
  endZ: 0,
  id: 0,
  seed: 0.5,
  startX: -15,
  startZ: 0,
};

function passagesWithRiver(river: Passage): Uint8Array {
  const passages = new Uint8Array(grid.cellCount);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    passages[cell] = grid.columnOf(cell) === RIVER_COLUMN ? river : Passage.Ground;
  }

  return passages;
}

describe("bank regions", () => {
  it("part the land a river cuts in two", () => {
    const regions = new BankRegions(grid, passagesWithRiver(Passage.Blocked));

    expect(regions.isGround(LEFT)).toBe(true);
    expect(regions.isGround(grid.cellAt(-5, 0))).toBe(false);
    expect(regions.isGround(-1)).toBe(false);
    expect(regions.separates(LEFT, RIGHT)).toBe(true);
    expect(regions.wouldJoin(BRIDGE)).toBe(true);
  });

  it("keeps land touching at a single corner separate until a side opens", () => {
    const passages = new Uint8Array(grid.cellCount);

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      const isWest = grid.columnOf(cell) < 8;
      const isNorth = grid.rowOf(cell) < 8;

      passages[cell] = isWest === isNorth ? Passage.Ground : Passage.Blocked;
    }
    const north = grid.index(7, 7);
    const south = grid.index(8, 8);

    expect(new BankRegions(grid, passages).separates(north, south)).toBe(true);

    passages[grid.index(7, 8)] = Passage.Ground;

    expect(new BankRegions(grid, passages).separates(north, south)).toBe(false);
  });

  it("join the two banks across a crossing", () => {
    const regions = new BankRegions(grid, passagesWithRiver(Passage.Blocked));

    regions.join(BRIDGE);

    expect(regions.separates(LEFT, RIGHT)).toBe(false);
    expect(regions.wouldJoin(BRIDGE)).toBe(false);
  });

  it("join the two banks of a brook that can be hopped", () => {
    const regions = new BankRegions(grid, passagesWithRiver(Passage.Brook));

    expect(regions.separates(LEFT, RIGHT)).toBe(false);
  });
});
