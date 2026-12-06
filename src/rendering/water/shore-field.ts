import { type CellRegion, grownRegion } from "../../world/change-tracking.ts";
import { bankDepthAt, DRY_DEPTH, isWet, type ShoreTerrain } from "../../world/shore-depth.ts";

export const ShoreChannel = {
  Depth: 0,
  FlowX: 1,
  FlowZ: 2,
  Reach: 3,
} as const;

export const BANK_STEP = 1.5;
export const MAXIMUM_REACH = 12;
export const SHORE_CHANNELS = 4;

export interface ShoreSource extends ShoreTerrain {
  readonly cellSize: number;
  readonly shapedDepths: Float32Array;
}

function flowAcross(before: number, after: number, cellSize: number): number {
  if (!(isWet(before) && isWet(after))) {
    return 0;
  }

  return (before - after) / (cellSize * 2);
}

function writeShore(source: ShoreSource, column: number, row: number, target: Float32Array): void {
  const { cellSize, heights, levels, size } = source;

  const cell = row * size + column;
  const offset = cell * SHORE_CHANNELS;
  const level = levels[cell];
  const ground = heights[cell];

  if (isWet(level)) {
    const west = levels[row * size + Math.max(0, column - 1)];
    const east = levels[row * size + Math.min(size - 1, column + 1)];
    const north = levels[Math.max(0, row - 1) * size + column];
    const south = levels[Math.min(size - 1, row + 1) * size + column];

    target[offset + ShoreChannel.Depth] = level - ground;
    target[offset + ShoreChannel.FlowX] = flowAcross(west, east, cellSize);
    target[offset + ShoreChannel.FlowZ] = flowAcross(north, south, cellSize);

    return;
  }

  target[offset + ShoreChannel.FlowX] = 0;
  target[offset + ShoreChannel.FlowZ] = 0;

  if (target[offset + ShoreChannel.Reach] > 1) {
    target[offset + ShoreChannel.Depth] = DRY_DEPTH;

    return;
  }

  target[offset + ShoreChannel.Depth] = bankDepthAt(source, column, row, source.shapedDepths[cell]);
}

function reachThrough(target: Float32Array, size: number, column: number, row: number): number {
  if (column < 0 || row < 0 || column >= size || row >= size) {
    return MAXIMUM_REACH;
  }

  return target[(row * size + column) * SHORE_CHANNELS + ShoreChannel.Reach] + 1;
}

function resetReach(source: ShoreSource, region: CellRegion, target: Float32Array): void {
  const { levels, size } = source;

  for (let row = region.firstRow; row <= region.lastRow; row += 1) {
    for (let column = region.firstColumn; column <= region.lastColumn; column += 1) {
      const cell = row * size + column;

      target[cell * SHORE_CHANNELS + ShoreChannel.Reach] = isWet(levels[cell]) ? 0 : MAXIMUM_REACH;
    }
  }
}

function sweepReach(target: Float32Array, size: number, region: CellRegion, direction: 1 | -1): void {
  const { firstColumn, firstRow, lastColumn, lastRow } = region;

  const startRow = direction === 1 ? firstRow : lastRow;
  const startColumn = direction === 1 ? firstColumn : lastColumn;

  for (let row = startRow; row >= firstRow && row <= lastRow; row += direction) {
    const previousRow = row - direction;

    for (let column = startColumn; column >= firstColumn && column <= lastColumn; column += direction) {
      const offset = (row * size + column) * SHORE_CHANNELS + ShoreChannel.Reach;
      const previousColumn = column - direction;
      const nextColumn = column + direction;

      target[offset] = Math.min(
        target[offset],
        reachThrough(target, size, previousColumn, row),
        reachThrough(target, size, previousColumn, previousRow),
        reachThrough(target, size, column, previousRow),
        reachThrough(target, size, nextColumn, previousRow)
      );
    }
  }
}

function writeShores(source: ShoreSource, region: CellRegion, target: Float32Array): void {
  for (let row = region.firstRow; row <= region.lastRow; row += 1) {
    for (let column = region.firstColumn; column <= region.lastColumn; column += 1) {
      writeShore(source, column, row, target);
    }
  }
}

function rebuildShores(source: ShoreSource, region: CellRegion, target: Float32Array): void {
  resetReach(source, region, target);
  sweepReach(target, source.size, region, 1);
  sweepReach(target, source.size, region, -1);
  writeShores(source, region, target);
}

export function buildShoreField(source: ShoreSource, target: Float32Array): void {
  const last = source.size - 1;

  rebuildShores(source, { firstColumn: 0, firstRow: 0, lastColumn: last, lastRow: last }, target);
}

export function updateShoreField(source: ShoreSource, region: CellRegion, target: Float32Array): void {
  rebuildShores(source, grownRegion(region, MAXIMUM_REACH, source.size), target);
}

export function updateShoreDepths(source: ShoreSource, region: CellRegion, target: Float32Array): void {
  writeShores(source, grownRegion(region, 1, source.size), target);
}
