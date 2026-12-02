import type { WorldGrid } from "../world/world-grid.ts";

function scanDistances(values: Float32Array, size: number, step: 1 | -1, cost: number): void {
  const diagonal = cost * Math.SQRT2;
  let cell = step === 1 ? 0 : values.length - 1;

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      let value = values[cell];

      if (column > 0) {
        value = Math.min(value, values[cell - step] + cost);
      }

      if (row > 0) {
        const previousRowCell = cell - step * size;

        value = Math.min(value, values[previousRowCell] + cost);

        if (column > 0) {
          value = Math.min(value, values[previousRowCell - step] + diagonal);
        }

        if (column + 1 < size) {
          value = Math.min(value, values[previousRowCell + step] + diagonal);
        }
      }

      values[cell] = value;
      cell += step;
    }
  }
}

export function applyDistanceTransform(values: Float32Array, size: number, stepCost: number): void {
  scanDistances(values, size, 1, stepCost);
  scanDistances(values, size, -1, stepCost);
}

export function distancesFromCells(grid: WorldGrid, isSource: (cell: number) => boolean): Float32Array {
  const distances = new Float32Array(grid.cellCount);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    distances[cell] = isSource(cell) ? 0 : Number.POSITIVE_INFINITY;
  }

  applyDistanceTransform(distances, grid.cellsPerSide, 1);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    distances[cell] *= grid.cellSize;
  }

  return distances;
}
