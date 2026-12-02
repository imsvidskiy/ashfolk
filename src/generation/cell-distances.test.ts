import { describe, expect, it } from "vitest";
import { WorldGrid } from "../world/world-grid.ts";
import { distancesFromCells } from "./cell-distances.ts";

describe("distances from source cells", () => {
  const grid = new WorldGrid({ cellSize: 5, cellsPerSide: 4 });

  it("measures from the nearest source across sides and diagonals in either direction", () => {
    const distances = distancesFromCells(grid, (cell) => {
      return cell === grid.index(0, 0) || cell === grid.index(3, 3);
    });

    expect(distances[grid.index(3, 3)]).toBe(0);
    expect(distances[grid.index(2, 3)]).toBe(5);
    expect(distances[grid.index(2, 1)]).toBeCloseTo(5 * (1 + Math.SQRT2));
    expect(distances[grid.index(3, 0)]).toBe(15);
  });

  it("keeps distances infinite on a map with no sources", () => {
    const distances = distancesFromCells(grid, () => {
      return false;
    });

    expect(distances).toEqual(new Float32Array(grid.cellCount).fill(Number.POSITIVE_INFINITY));
  });
});
