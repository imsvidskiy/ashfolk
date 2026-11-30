import { clamp, lerp } from "../shared/math.ts";
import { lookUpCell } from "./terrain-sampling.ts";
import { NO_WATER } from "./water.ts";
import type { WorldGrid } from "./world-grid.ts";

export const BANK_SINK = 0.3;
export const DRY_DEPTH = -1;
export const NOT_POND = Number.POSITIVE_INFINITY;
export const PRESENT_LEVEL = NO_WATER / 2;

const CORNER_BRIDGE = 0.25;
const SOFT_SHORE_SINK = 0.05;

export interface ShoreTerrain {
  readonly heights: Float32Array;
  readonly levels: Float32Array;
  readonly size: number;
}

export function isWet(level: number): boolean {
  return level > PRESENT_LEVEL;
}

function bankLevel(source: ShoreTerrain, column: number, row: number): number {
  const { levels, size } = source;

  let highestBeside = NO_WATER;
  let highest = NO_WATER;

  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      const neighborColumn = clamp(column + columnOffset, 0, size - 1);
      const neighborRow = clamp(row + rowOffset, 0, size - 1);
      const level = levels[neighborRow * size + neighborColumn];

      if (!isWet(level)) {
        continue;
      }

      highest = Math.max(highest, level);

      if (Math.abs(rowOffset) + Math.abs(columnOffset) === 1) {
        highestBeside = Math.max(highestBeside, level);
      }
    }
  }

  return isWet(highestBeside) ? highestBeside : highest;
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

function deepestBeside(source: ShoreTerrain, column: number, row: number): number {
  let deepest = 0;

  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      deepest = Math.max(deepest, wetDepth(source, column + columnOffset, row + rowOffset));
    }
  }

  return deepest;
}

function cornerDepth(source: ShoreTerrain, column: number, row: number): number {
  const west = wetDepth(source, column - 1, row);
  const east = wetDepth(source, column + 1, row);
  const north = wetDepth(source, column, row - 1);
  const south = wetDepth(source, column, row + 1);

  return Math.max(Math.min(west, north), Math.min(north, east), Math.min(east, south), Math.min(south, west));
}

export function bankDepthAt(source: ShoreTerrain, column: number, row: number, pondDepth: number): number {
  const bank = bankLevel(source, column, row);
  if (!isWet(bank)) {
    return DRY_DEPTH;
  }
  const sink = pondDepth === NOT_POND ? Math.max(BANK_SINK, deepestBeside(source, column, row)) : SOFT_SHORE_SINK;
  const ground = source.heights[row * source.size + column];
  const bankDepth = Math.min(bank - ground, -sink, pondDepth);
  const corner = cornerDepth(source, column, row);

  return corner > 0 ? Math.max(bankDepth, -CORNER_BRIDGE * corner) : bankDepth;
}

export function sampleRiverShore(source: ShoreTerrain, grid: WorldGrid, x: number, z: number): number {
  const { amountX, amountZ, column, row } = lookUpCell(grid, x, z);

  function depthAt(sampleColumn: number, sampleRow: number): number {
    const cell = sampleRow * source.size + sampleColumn;
    const water = source.levels[cell];

    return isWet(water) ? water - source.heights[cell] : bankDepthAt(source, sampleColumn, sampleRow, NOT_POND);
  }

  return lerp(
    lerp(depthAt(column, row), depthAt(column + 1, row), amountX),
    lerp(depthAt(column, row + 1), depthAt(column + 1, row + 1), amountX),
    amountZ
  );
}
