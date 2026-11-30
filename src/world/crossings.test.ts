import { describe, expect, it } from "vitest";
import {
  CrossingIndex,
  crossingCells,
  crossingLength,
  crossingPointOf,
  deckHeightAt,
  type Footbridge,
  fallenLog,
  footingOn,
  isOnCrossing,
  LOG_ROOT_BEHIND,
  LOG_TIP_BEYOND,
  type LogBridge,
  logRadiusAt,
} from "./crossings.ts";
import { WorldGrid } from "./world-grid.ts";

const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 32 });

const BRIDGE: Footbridge = {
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

const LOG: LogBridge = {
  endDeck: 102,
  endX: 0,
  endZ: 20,
  id: 1,
  kind: "log",
  seed: 0.2,
  startDeck: 101,
  startX: 0,
  startZ: -20,
};

describe("crossings", () => {
  it("measure points along and across their span", () => {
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
    expect(footingOn(BRIDGE, -28.5, 10, 100)).toBeCloseTo((BRIDGE.startDeck + BRIDGE.spanDeck) / 2);
    expect(footingOn(BRIDGE, 0, 12, 97)).toBeCloseTo(97);
  });

  it("set walkers on top of a log from end to end, stepping up onto it from beside it", () => {
    expect(deckHeightAt(LOG, 20)).toBeCloseTo(101.5);
    expect(footingOn(LOG, 0, 0, 96)).toBeCloseTo(101.5);
    expect(footingOn(LOG, 0, -20, 100.4)).toBeCloseTo(101);
    expect(footingOn(LOG, 0.85, -19, 100.4)).toBeGreaterThan(100.4);
    expect(footingOn(LOG, 0.85, -19, 100.4)).toBeLessThan(101);
    expect(footingOn(LOG, 1.5, -19, 100.4)).toBeCloseTo(100.4);
    expect(footingOn(LOG, 0, -21, 100.4)).toBeCloseTo(100.4);
  });

  it("lay a log from its root on one bank to its tip on the other, resting under its deck", () => {
    const log = fallenLog(LOG);

    expect(log.rootZ).toBeCloseTo(-20 - LOG_ROOT_BEHIND);
    expect(log.tipZ).toBeCloseTo(20 + LOG_TIP_BEYOND);
    expect(log.rootBottom + 2 * logRadiusAt(LOG, -LOG_ROOT_BEHIND)).toBeLessThan(LOG.startDeck);
    expect(log.rootBottom).toBeLessThan(log.tipBottom);
  });

  it("find the crossing under a point through the cells it covers", () => {
    const index = new CrossingIndex(grid, [BRIDGE, LOG]);

    expect(index.crossingAt(0, 10)).toBe(BRIDGE);
    expect(index.crossingAt(0, 15)).toBe(LOG);
    expect(index.crossingAt(-40, -40)).toBeNull();
    expect(crossingCells(grid, BRIDGE)).toContain(grid.cellAt(-25, 10));
    expect(crossingCells(grid, BRIDGE)).not.toContain(grid.cellAt(-25, 30));
  });
});
