import { clamp, lerp, smoothstep } from "../shared/math.ts";
import { CellSet } from "../world/cell-set.ts";
import { slopeAt } from "../world/footing.ts";
import type { WorldGrid } from "../world/world-grid.ts";
import { boxBlur } from "./box-blur.ts";
import { applyDistanceTransform } from "./cell-distances.ts";

const SETTLED_EXCESS = 0.02;
const SMOOTHING = 0.2;
const SHOULDER_REACH = 60;
const MAXIMUM_SHOULDER_SHIFT = 6;
const POLISH_CELL_SIZE = 10;
const POLISH_WEIGHT = 0.6;
const POLISH_COAST_START = 20;
const POLISH_COAST_END = 40;
const POLISH_BANK_START = 20;
const POLISH_BANK_END = 45;
const POLISH_CLIFF_START = 0.85;
const POLISH_CLIFF_END = 1.25;

interface Neighborhood {
  columns: Int32Array;
  distances: Float32Array;
  offsets: Int32Array;
  rows: Int32Array;
}

interface SlopeRelaxation {
  readonly active: CellSet;
  readonly cellSize: number;
  readonly change: Float32Array;
  readonly changed: CellSet;
  readonly excesses: Float64Array;
  readonly heights: Float32Array;
  readonly neighborhood: Neighborhood;
  readonly size: number;
  readonly talus: Float32Array;
}

function createNeighborhood(size: number): Neighborhood {
  const columns = Int32Array.of(-1, 1, 0, 0, -1, 1, -1, 1);
  const rows = Int32Array.of(0, 0, -1, 1, -1, -1, 1, 1);

  return {
    columns,
    distances: Float32Array.of(1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2),
    offsets: columns.map((column, index) => {
      return rows[index] * size + column;
    }),
    rows,
  };
}

function hasNeighbor(neighborhood: Neighborhood, column: number, row: number, neighbor: number, size: number): boolean {
  const neighborColumn = column + neighborhood.columns[neighbor];
  const neighborRow = row + neighborhood.rows[neighbor];

  return neighborColumn >= 0 && neighborRow >= 0 && neighborColumn < size && neighborRow < size;
}

function shedExcess(relaxation: SlopeRelaxation, cell: number): void {
  const { change, changed, excesses, heights, neighborhood, size } = relaxation;

  const column = cell % size;
  const row = (cell - column) / size;
  const height = heights[cell];
  const allowedDrop = relaxation.talus[cell] * relaxation.cellSize;
  const isInside = column > 0 && row > 0 && column < size - 1 && row < size - 1;

  let total = 0;
  let largest = 0;

  for (let neighbor = 0; neighbor < neighborhood.offsets.length; neighbor += 1) {
    excesses[neighbor] = 0;

    if (!(isInside || hasNeighbor(neighborhood, column, row, neighbor, size))) {
      continue;
    }

    const excess =
      height - heights[cell + neighborhood.offsets[neighbor]] - allowedDrop * neighborhood.distances[neighbor];

    if (excess > 0) {
      excesses[neighbor] = excess;
      total += excess;
      largest = Math.max(largest, excess);
    }
  }

  if (largest <= SETTLED_EXCESS) {
    return;
  }

  const moved = 0.4 * largest;

  changed.add(cell);

  for (let neighbor = 0; neighbor < neighborhood.offsets.length; neighbor += 1) {
    const excess = excesses[neighbor];

    if (excess > 0) {
      const share = (moved * excess) / total;
      const target = cell + neighborhood.offsets[neighbor];

      change[target] += share;
      change[cell] -= share;
      changed.add(target);
    }
  }
}

function applyRelaxation(relaxation: SlopeRelaxation): void {
  const { active, change, changed, heights, neighborhood, size } = relaxation;

  changed.retain((cell) => {
    if (change[cell] === 0) {
      return false;
    }

    const column = cell % size;
    const row = (cell - column) / size;
    const isInside = column > 0 && row > 0 && column < size - 1 && row < size - 1;

    heights[cell] += change[cell];
    change[cell] = 0;
    active.add(cell);

    for (let neighbor = 0; neighbor < neighborhood.offsets.length; neighbor += 1) {
      if (isInside || hasNeighbor(neighborhood, column, row, neighbor, size)) {
        active.add(cell + neighborhood.offsets[neighbor]);
      }
    }

    return false;
  });
}

function shedActiveCells(relaxation: SlopeRelaxation): void {
  const { active } = relaxation;

  active.sort();
  active.retain((cell) => {
    shedExcess(relaxation, cell);

    return false;
  });
}

export function relaxSlopes(
  heights: Float32Array,
  size: number,
  cellSize: number,
  talus: Float32Array,
  maximumIterations: number
): number {
  const relaxation: SlopeRelaxation = {
    active: new CellSet(heights.length),
    cellSize,
    change: new Float32Array(heights.length),
    changed: new CellSet(heights.length),
    excesses: new Float64Array(8),
    heights,
    neighborhood: createNeighborhood(size),
    size,
    talus,
  };

  for (let iteration = 0; iteration < maximumIterations; iteration += 1) {
    if (iteration === 0) {
      for (let cell = 0; cell < heights.length; cell += 1) {
        shedExcess(relaxation, cell);
      }
    } else {
      shedActiveCells(relaxation);
    }

    if (relaxation.changed.size === 0) {
      return iteration;
    }

    applyRelaxation(relaxation);
  }

  return maximumIterations;
}

export function limitSlopes(heights: Float32Array, size: number, cellSize: number, steepestSlope: number): void {
  applyDistanceTransform(heights, size, steepestSlope * cellSize);
}

export function smoothHeights(heights: Float32Array, size: number): void {
  const smoothed = new Float32Array(heights.length);

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const index = row * size + column;
      const left = heights[row * size + Math.max(0, column - 1)];
      const right = heights[row * size + Math.min(size - 1, column + 1)];
      const up = heights[Math.max(0, row - 1) * size + column];
      const down = heights[Math.min(size - 1, row + 1) * size + column];

      smoothed[index] = lerp(heights[index], (left + right + up + down) * 0.25, SMOOTHING);
    }
  }

  heights.set(smoothed);
}

export function roundHillsides(
  heights: Float32Array,
  grid: WorldGrid,
  coastDistance: Float32Array,
  bankClearance: Float32Array,
  strength: number
): void {
  const halfReach = Math.max(1, Math.round(SHOULDER_REACH / (2 * grid.cellSize)));
  const shoulders = boxBlur(grid, boxBlur(grid, heights, halfReach), halfReach);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    const inland = smoothstep(
      SHOULDER_REACH * 2,
      SHOULDER_REACH * 3,
      Math.min(coastDistance[cell], bankClearance[cell])
    );

    if (inland === 0) {
      continue;
    }

    const grade = slopeAt(shoulders, grid, cell);
    const hillside = smoothstep(0.05, 0.25, grade) * (1 - smoothstep(0.85, 1.35, grade));
    const shift = clamp((shoulders[cell] - heights[cell]) * strength, -MAXIMUM_SHOULDER_SHIFT, MAXIMUM_SHOULDER_SHIFT);

    heights[cell] += shift * inland * hillside;
  }
}

export function polishSlopes(
  heights: Float32Array,
  grid: WorldGrid,
  coastDistance: Float32Array,
  bankClearance: Float32Array,
  passes: number
): void {
  const scaleWeight = POLISH_WEIGHT * clamp((POLISH_CELL_SIZE / grid.cellSize) ** 2, 0, 1);

  if (scaleWeight <= 0.05) {
    return;
  }

  const size = grid.cellsPerSide;
  const next = new Float32Array(heights.length);

  for (let pass = 0; pass < passes; pass += 1) {
    for (let row = 0; row < size; row += 1) {
      const above = Math.max(0, row - 1) * size;
      const center = row * size;
      const below = Math.min(size - 1, row + 1) * size;

      for (let column = 0; column < size; column += 1) {
        const cell = center + column;
        const inland =
          smoothstep(POLISH_COAST_START, POLISH_COAST_END, coastDistance[cell]) *
          smoothstep(POLISH_BANK_START, POLISH_BANK_END, bankClearance[cell]);

        if (inland === 0) {
          next[cell] = heights[cell];

          continue;
        }

        const cliffFade = 1 - smoothstep(POLISH_CLIFF_START, POLISH_CLIFF_END, slopeAt(heights, grid, cell));

        if (cliffFade === 0) {
          next[cell] = heights[cell];

          continue;
        }

        const left = Math.max(0, column - 1);
        const right = Math.min(size - 1, column + 1);
        const average =
          (4 * heights[cell] +
            2 * (heights[center + left] + heights[center + right] + heights[above + column] + heights[below + column]) +
            heights[above + left] +
            heights[above + right] +
            heights[below + left] +
            heights[below + right]) /
          16;

        next[cell] = lerp(heights[cell], average, scaleWeight * inland * cliffFade);
      }
    }

    heights.set(next);
  }
}
