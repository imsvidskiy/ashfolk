import type { WorldGrid } from "../world/world-grid.ts";

const DIAGONAL = Math.SQRT2;

export function distancesFromCells(grid: WorldGrid, isSource: (cell: number) => boolean): Float32Array {
  const size = grid.cellsPerSide;
  const distances = new Float32Array(grid.cellCount).fill(Number.POSITIVE_INFINITY);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (isSource(cell)) {
      distances[cell] = 0;
    }
  }

  function relax(cell: number, column: number, row: number, cost: number): void {
    if (!grid.contains(column, row)) {
      return;
    }

    distances[cell] = Math.min(distances[cell], distances[grid.index(column, row)] + cost);
  }

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const cell = grid.index(column, row);

      relax(cell, column - 1, row, 1);
      relax(cell, column, row - 1, 1);
      relax(cell, column - 1, row - 1, DIAGONAL);
      relax(cell, column + 1, row - 1, DIAGONAL);
    }
  }

  for (let row = size - 1; row >= 0; row -= 1) {
    for (let column = size - 1; column >= 0; column -= 1) {
      const cell = grid.index(column, row);

      relax(cell, column + 1, row, 1);
      relax(cell, column, row + 1, 1);
      relax(cell, column + 1, row + 1, DIAGONAL);
      relax(cell, column - 1, row + 1, DIAGONAL);
    }
  }

  return distances.map((distance) => {
    return distance * grid.cellSize;
  });
}
