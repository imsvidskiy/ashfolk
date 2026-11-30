import { describe, expect, it } from "vitest";
import { Passage } from "../world/brooks.ts";
import type { Footbridge } from "../world/crossings.ts";
import { WorldGrid } from "../world/world-grid.ts";
import { BankRegions } from "./bank-regions.ts";

const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 16 });
const RIVER_COLUMN = 7;
const LEFT = grid.cellAt(-50, 0);
const RIGHT = grid.cellAt(50, 0);
const BRIDGE: Footbridge = {
  endDeck: 100.16,
  endExtension: 0,
  endX: 15,
  endZ: 0,
  id: 0,
  kind: "footbridge",
  seed: 0.5,
  spanDeck: 102.35,
  startDeck: 100.16,
  startExtension: 0,
  startX: -15,
  startZ: 0,
};

function passagesWithRiver(river: Passage): Passage[] {
  return Array.from({ length: grid.cellCount }, (_, cell) => {
    return grid.columnOf(cell) === RIVER_COLUMN ? river : Passage.Ground;
  });
}

describe("bank regions", () => {
  it("part the land a river cuts in two", () => {
    const regions = new BankRegions(grid, passagesWithRiver(Passage.Blocked), []);

    expect(regions.isGround(LEFT)).toBe(true);
    expect(regions.isGround(grid.cellAt(-5, 0))).toBe(false);
    expect(regions.isGround(-1)).toBe(false);
    expect(regions.separates(LEFT, RIGHT)).toBe(true);
    expect(regions.wouldJoin(BRIDGE)).toBe(true);
  });

  it("keeps land touching at a single corner separate until a side opens", () => {
    const passages = Array.from({ length: grid.cellCount }, (_, cell): Passage => {
      const isWest = grid.columnOf(cell) < 8;
      const isNorth = grid.rowOf(cell) < 8;

      return isWest === isNorth ? Passage.Ground : Passage.Blocked;
    });
    const north = grid.index(7, 7);
    const south = grid.index(8, 8);

    expect(new BankRegions(grid, passages, []).separates(north, south)).toBe(true);

    passages[grid.index(7, 8)] = Passage.Ground;

    expect(new BankRegions(grid, passages, []).separates(north, south)).toBe(false);
  });

  it("join the two banks across a crossing", () => {
    const regions = new BankRegions(grid, passagesWithRiver(Passage.Blocked), []);

    regions.join(BRIDGE);

    expect(regions.separates(LEFT, RIGHT)).toBe(false);
    expect(new BankRegions(grid, passagesWithRiver(Passage.Blocked), [BRIDGE]).wouldJoin(BRIDGE)).toBe(false);
  });

  it("join the two banks of a brook that can be hopped", () => {
    const regions = new BankRegions(grid, passagesWithRiver(Passage.Brook), []);

    expect(regions.separates(LEFT, RIGHT)).toBe(false);
  });
});
