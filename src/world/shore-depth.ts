import { clamp, lerp, saturate } from "../shared/math.ts";
import { lookUpCell } from "./terrain-sampling.ts";
import {
  NO_WATER,
  POND_SHORE_SLOPE,
  pondEdgeReach,
  pondOutlineExtent,
  type RiverPoint,
  riverChannelHalfWidth,
  type WaterFeatures,
} from "./water.ts";
import type { WorldGrid } from "./world-grid.ts";

export const BANK_SINK = 0.3;
export const DRY_DEPTH = -1;
export const NO_SHAPED_SHORE = Number.NEGATIVE_INFINITY;
export const PRESENT_LEVEL = NO_WATER / 2;

const CORNER_BRIDGE = 0.25;
const SOFT_SHORE_SINK = 0.05;
const SHORE_MARGIN_CELLS = 2;
const RIVER_SHORE_SLOPE_MIN = 0.16;
const RIVER_SHORE_SLOPE_MAX = 0.45;

export interface ShoreTerrain {
  readonly heights: Float32Array;
  readonly levels: Float32Array;
  readonly shapedDepths?: Float32Array;
  readonly size: number;
}

export function isWet(level: number): boolean {
  return level > PRESENT_LEVEL;
}

function measureRiverSegmentShore(
  grid: WorldGrid,
  start: RiverPoint,
  end: RiverPoint,
  margin: number,
  target: Float32Array
): void {
  const segmentX = end.x - start.x;
  const segmentZ = end.z - start.z;
  const lengthSquared = Math.max(1e-6, segmentX * segmentX + segmentZ * segmentZ);
  const reach =
    Math.max(riverChannelHalfWidth(start.width, grid.cellSize), riverChannelHalfWidth(end.width, grid.cellSize)) +
    margin;

  const firstColumn = Math.max(0, grid.columnAt(Math.min(start.x, end.x) - reach));
  const lastColumn = Math.min(grid.cellsPerSide - 1, grid.columnAt(Math.max(start.x, end.x) + reach));
  const firstRow = Math.max(0, grid.rowAt(Math.min(start.z, end.z) - reach));
  const lastRow = Math.min(grid.cellsPerSide - 1, grid.rowAt(Math.max(start.z, end.z) + reach));

  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const x = grid.centerX(column);
      const z = grid.centerZ(row);
      const along = saturate(((x - start.x) * segmentX + (z - start.z) * segmentZ) / lengthSquared);
      const distance = Math.hypot(x - (start.x + segmentX * along), z - (start.z + segmentZ * along));
      const halfWidth = riverChannelHalfWidth(lerp(start.width, end.width, along), grid.cellSize);
      const edgeReach = halfWidth - distance;

      if (edgeReach <= -margin) {
        continue;
      }

      const depth = lerp(start.depth, end.depth, along);
      const edgeSlope = clamp((2.5 * depth) / halfWidth, RIVER_SHORE_SLOPE_MIN, RIVER_SHORE_SLOPE_MAX);
      const cell = grid.index(column, row);

      target[cell] = Math.max(target[cell], edgeReach * edgeSlope);
    }
  }
}

export function measureWaterShores(
  grid: WorldGrid,
  water: Pick<WaterFeatures, "rivers" | "springs">,
  target: Float32Array
): void {
  const margin = grid.cellSize * SHORE_MARGIN_CELLS;

  target.fill(NO_SHAPED_SHORE);

  for (const spring of water.springs) {
    if (spring.kind !== "pond") {
      continue;
    }

    for (const cell of grid.cellsInRadius(spring.x, spring.z, pondOutlineExtent(spring) + margin)) {
      const reach = pondEdgeReach(spring, grid.cellCenterX(cell), grid.cellCenterZ(cell));

      if (reach > -margin) {
        target[cell] = Math.max(target[cell], reach * POND_SHORE_SLOPE);
      }
    }
  }

  for (const river of water.rivers) {
    for (let segment = 0; segment < river.points.length - 1; segment += 1) {
      measureRiverSegmentShore(grid, river.points[segment], river.points[segment + 1], margin, target);
    }
  }
}

function waterBeside(source: ShoreTerrain, column: number, row: number) {
  const { heights, levels, shapedDepths, size } = source;

  let highestBeside = NO_WATER;
  let highest = NO_WATER;
  let lowest = Number.POSITIVE_INFINITY;
  let deepest = 0;
  let unshapedLevel = NO_WATER;

  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      const neighborColumn = clamp(column + columnOffset, 0, size - 1);
      const neighborRow = clamp(row + rowOffset, 0, size - 1);
      const cell = neighborRow * size + neighborColumn;
      const level = levels[cell];

      if (!isWet(level)) {
        continue;
      }

      highest = Math.max(highest, level);
      lowest = Math.min(lowest, level);
      deepest = Math.max(deepest, level - heights[cell]);

      if (Math.abs(rowOffset) + Math.abs(columnOffset) === 1) {
        highestBeside = Math.max(highestBeside, level);
      }

      if (shapedDepths !== undefined && shapedDepths[cell] < 0) {
        unshapedLevel = Math.max(unshapedLevel, level);
      }
    }
  }

  return {
    level: isWet(highestBeside) ? highestBeside : highest,
    sink: highest > lowest ? Math.max(BANK_SINK, deepest) : BANK_SINK,
    unshapedLevel,
  };
}

function wetDepth(source: ShoreTerrain, column: number, row: number): number {
  const { heights, levels, size } = source;

  if (column < 0 || row < 0 || column >= size || row >= size) {
    return 0;
  }

  const cell = row * size + column;

  if (!isWet(levels[cell])) {
    return 0;
  }

  return Math.max(0, levels[cell] - heights[cell]);
}

function cornerDepth(source: ShoreTerrain, column: number, row: number): number {
  const west = wetDepth(source, column - 1, row);
  const east = wetDepth(source, column + 1, row);
  const north = wetDepth(source, column, row - 1);
  const south = wetDepth(source, column, row + 1);

  return Math.max(Math.min(west, north), Math.min(north, east), Math.min(east, south), Math.min(south, west));
}

export function bankDepthAt(source: ShoreTerrain, column: number, row: number, shapedDepth: number): number {
  const bank = waterBeside(source, column, row);

  if (!isWet(bank.level)) {
    return DRY_DEPTH;
  }

  const ground = source.heights[row * source.size + column];

  if (shapedDepth > NO_SHAPED_SHORE) {
    const shapedBank = Math.min(bank.level - ground, -SOFT_SHORE_SINK, shapedDepth);

    if (isWet(bank.unshapedLevel)) {
      const lakeBank = Math.min(bank.unshapedLevel - ground, -BANK_SINK);
      const corner = cornerDepth(source, column, row);
      const joined = Math.max(lakeBank, shapedBank);

      return corner > 0 ? Math.max(joined, -CORNER_BRIDGE * corner) : joined;
    }

    return shapedBank;
  }

  const bankDepth = Math.min(bank.level - ground, -bank.sink);
  const corner = cornerDepth(source, column, row);

  return corner > 0 ? Math.max(bankDepth, -CORNER_BRIDGE * corner) : bankDepth;
}

export function sampleRiverShore(source: ShoreTerrain, grid: WorldGrid, x: number, z: number): number {
  const { amountX, amountZ, column, row } = lookUpCell(grid, x, z);

  function depthAt(sampleColumn: number, sampleRow: number): number {
    const cell = sampleRow * source.size + sampleColumn;
    const water = source.levels[cell];

    if (isWet(water)) {
      return water - source.heights[cell];
    }

    const shapedDepth = source.shapedDepths === undefined ? NO_SHAPED_SHORE : source.shapedDepths[cell];

    return bankDepthAt(source, sampleColumn, sampleRow, shapedDepth);
  }

  return lerp(
    lerp(depthAt(column, row), depthAt(column + 1, row), amountX),
    lerp(depthAt(column, row + 1), depthAt(column + 1, row + 1), amountX),
    amountZ
  );
}
