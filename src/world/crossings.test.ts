import { describe, expect, it } from "vitest";
import {
  type Crossing,
  CrossingIndex,
  crossingCells,
  crossingLength,
  crossingPointOf,
  footingOn,
  isOnCrossing,
} from "./crossings.ts";
import { WorldGrid } from "./world-grid.ts";

const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 32 });

const BRIDGE: Crossing = {
  endDeck: 100.16,
  endExtension: 0,
  endX: 30,
  endZ: 10,
  id: 0,
  kind: "footbridge",
  seed: 0.3,
  spanDeck: 102.35,
  startDeck: 100.16,
  startExtension: 0,
  startX: -30,
  startZ: 10,
};

describe("crossings", () => {
  it("measures points along and across the deck", () => {
    expect(crossingLength(BRIDGE)).toBeCloseTo(60);
    expect(crossingPointOf(BRIDGE, 0, 12)).toEqual({ across: 2, along: 30 });
    expect(isOnCrossing(BRIDGE, 0, 10.5)).toBe(true);
    expect(isOnCrossing(BRIDGE, 0, 12)).toBe(false);
    expect(isOnCrossing(BRIDGE, 31, 10)).toBe(false);
    expect(isOnCrossing(BRIDGE, 31, 10, 1.5)).toBe(true);
  });

  it("carries walkers above the water and meets the ground on both banks", () => {
    expect(footingOn(BRIDGE, 0, 10, 97)).toBeCloseTo(BRIDGE.spanDeck);
    expect(footingOn(BRIDGE, -30, 10, 100)).toBeCloseTo(BRIDGE.startDeck);
    expect(footingOn(BRIDGE, 30, 10, 100)).toBeCloseTo(BRIDGE.endDeck);
    const quarter = footingOn(BRIDGE, -15, 10, 100);

    expect(quarter).toBeCloseTo(BRIDGE.startDeck + (BRIDGE.spanDeck - BRIDGE.startDeck) * 0.75);
    expect(footingOn(BRIDGE, 15, 10, 100)).toBeCloseTo(quarter);
    expect(footingOn(BRIDGE, 0, 12, 97)).toBeCloseTo(97);
  });

  it("finds the deck and its extended landing through the cells they cover", () => {
    const other = { ...BRIDGE, endX: 0, endZ: 20, id: 1, startExtension: 6, startX: 0, startZ: -20 };
    const index = new CrossingIndex(grid, [BRIDGE, other]);

    expect(index.crossingAt(0, 10)).toBe(BRIDGE);
    expect(index.crossingAt(0, -25)).toBe(other);
    expect(index.crossingAt(-40, -40)).toBeNull();
    expect(crossingCells(grid, BRIDGE)).toContain(grid.cellAt(-25, 10));
    expect(crossingCells(grid, BRIDGE)).not.toContain(grid.cellAt(-25, 30));
  });
});
