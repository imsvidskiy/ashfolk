import { clamp, saturate, smoothstep } from "../shared/math.ts";
import { MinHeap } from "../shared/min-heap.ts";
import { isOnIsland } from "../world/coast.ts";
import {
  hasWater,
  isRiverWater,
  NO_WATER,
  type River,
  type RiverPoint,
  riverChannelHalfWidth,
  riverCodeOfStrength,
  type Spring,
} from "../world/water.ts";
import { NEIGHBOR_OFFSETS, type WorldGrid } from "../world/world-grid.ts";
import { NO_CELL } from "./drainage.ts";
import { carvePond } from "./ponds.ts";
import { riverStrengthFor } from "./river-chains.ts";
import { interpolatePoint } from "./river-paths.ts";

export const BANK_FREEBOARD = 0.2;
export const LIFT_ALLOWANCE = 0.3;

const SHALLOWEST_EDGE_DEPTH = 0.12;
const MINIMUM_BANK_WIDTH = 6;
const BANK_HEIGHT = 1.6;
const DEEPEST_BANK_CUT = 2;
const DEEPEST_BANK_LOWERING = 10;
const DEEPEST_SUNKEN_BANK_LOWERING = 22;
const BANK_LOWERING_FADE = 0.14;
const BANK_BOWL_SLOPE = 0.08;
const SHALLOWEST_CHANNEL = 0.6;
const DESCENT_PASSES = 8;
const GENTLE_BANK_SLOPE = 0.14;
const WIDEST_SIDE_CUT = 70;
const PINCH_PASSES = 2;
const PINCHED_DEPTH = 0.6;
const BANK_SMOOTHING_PASSES = 6;
const BANK_SMOOTHING_WEIGHT = 0.5;
const BANK_SMOOTHING_COLLAR = 2;
const CARVED_BANK_THRESHOLD = 0.05;
const OPPOSITE_SIDES = [
  [0, 1],
  [1, 0],
] as const;

export interface ChannelTargets {
  coastDistance: Float32Array;
  grid: WorldGrid;
  heights: Float32Array;
  lakeIds: Int32Array;
  riverStrength: Uint8Array;
  sideCuts: Float32Array;
  threshold: number;
  uncarvedHeights: Float32Array;
  waterSurface: Float32Array;
}

interface ChannelSamples {
  readonly alongs: Float64Array;
  readonly cells: number[];
  readonly distances: Float64Array;
  readonly segments: Int32Array;
}

interface PinchedBank {
  readonly cell: number;
  readonly level: number;
  readonly strength: number;
}

interface BankLowering {
  readonly cuts: Float32Array;
  readonly distances: Float32Array;
  readonly floors: Float32Array;
  readonly heap: MinHeap;
  readonly isBesideWater: Uint8Array;
  readonly origins: Float32Array;
}

export function bankWidthOf(point: RiverPoint): number {
  return Math.max(MINIMUM_BANK_WIDTH, point.width);
}

function channelBed(distanceFromCenter: number, point: RiverPoint, halfWidth: number, uncarvedHeight: number): number {
  if (distanceFromCenter <= halfWidth) {
    const across = distanceFromCenter / halfWidth;
    const bedDepth = Math.max(SHALLOWEST_EDGE_DEPTH, point.depth * (1 - across * across * across));

    return point.surface - bedDepth;
  }

  const bank = smoothstep(0, 1, (distanceFromCenter - halfWidth) / bankWidthOf(point));

  const shapedBank = point.surface - SHALLOWEST_EDGE_DEPTH + (SHALLOWEST_EDGE_DEPTH + BANK_HEIGHT) * bank;
  const lowestBank = uncarvedHeight - (SHALLOWEST_EDGE_DEPTH + DEEPEST_BANK_CUT) * (1 - bank);

  return Math.max(shapedBank, lowestBank);
}

function sideCut(distanceFromCenter: number, point: RiverPoint, halfWidth: number, uncarvedHeight: number): number {
  const brink = point.surface + BANK_HEIGHT;
  const rise = uncarvedHeight - brink;

  if (rise <= 0) {
    return uncarvedHeight;
  }

  const cutWidth = clamp(rise / GENTLE_BANK_SLOPE, MINIMUM_BANK_WIDTH, WIDEST_SIDE_CUT);
  const blend = smoothstep(0, 1, (distanceFromCenter - halfWidth) / cutWidth);

  return uncarvedHeight - Math.min(rise, DEEPEST_BANK_LOWERING) * (1 - blend);
}

function createChannelSamples(cellCount: number): ChannelSamples {
  return {
    alongs: new Float64Array(cellCount),
    cells: [],
    distances: new Float64Array(cellCount).fill(Number.POSITIVE_INFINITY),
    segments: new Int32Array(cellCount),
  };
}

function sampleSegment(grid: WorldGrid, points: readonly RiverPoint[], segment: number, samples: ChannelSamples): void {
  const { alongs, cells, distances, segments } = samples;

  const start = points[segment];
  const end = points[segment + 1];

  const segmentX = end.x - start.x;
  const segmentZ = end.z - start.z;

  const widestHalf = Math.max(
    riverChannelHalfWidth(start.width, grid.cellSize),
    riverChannelHalfWidth(end.width, grid.cellSize)
  );
  const reach = widestHalf + Math.max(WIDEST_SIDE_CUT, bankWidthOf(start), bankWidthOf(end)) + grid.cellSize;
  const lengthSquared = Math.max(1e-6, segmentX * segmentX + segmentZ * segmentZ);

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
      const cell = grid.index(column, row);

      if (distance >= distances[cell]) {
        continue;
      }

      if (distances[cell] === Number.POSITIVE_INFINITY) {
        cells.push(cell);
      }

      alongs[cell] = along;
      distances[cell] = distance;
      segments[cell] = segment;
    }
  }
}

function carveCell(
  targets: ChannelTargets,
  cell: number,
  distanceFromCenter: number,
  point: RiverPoint,
  isPastCoast: boolean
): void {
  const halfWidth = riverChannelHalfWidth(point.width, targets.grid.cellSize);
  const channelReach = halfWidth + bankWidthOf(point);

  if (distanceFromCenter > Math.max(halfWidth + WIDEST_SIDE_CUT, channelReach)) {
    return;
  }

  if (!(isPastCoast || isOnIsland(targets.coastDistance, cell))) {
    return;
  }

  const uncarvedHeight = targets.uncarvedHeights[cell];
  const cut = sideCut(distanceFromCenter, point, halfWidth, uncarvedHeight);

  if (distanceFromCenter > channelReach) {
    targets.sideCuts[cell] = Math.min(targets.sideCuts[cell], cut);

    return;
  }

  if (distanceFromCenter > halfWidth) {
    const bed = Math.min(channelBed(distanceFromCenter, point, halfWidth, uncarvedHeight), cut);

    targets.heights[cell] = Math.min(targets.heights[cell], Math.max(bed, point.surface));

    return;
  }

  const level = isPastCoast ? point.surface : Math.min(point.surface, uncarvedHeight + LIFT_ALLOWANCE);
  const bed = channelBed(distanceFromCenter, { ...point, surface: level }, halfWidth, uncarvedHeight);

  targets.heights[cell] = Math.min(targets.heights[cell], bed);

  if (targets.lakeIds[cell] !== NO_CELL) {
    return;
  }

  const surface = targets.waterSurface[cell];

  targets.waterSurface[cell] = surface === NO_WATER ? level : Math.min(surface, level);

  const strength = riverCodeOfStrength(riverStrengthFor(point.flow, targets.threshold));

  targets.riverStrength[cell] = Math.max(targets.riverStrength[cell], strength);
}

function pastCoastSegment(targets: ChannelTargets, river: River): number {
  const mouth = river.points.at(-1);

  if (mouth === undefined || isOnIsland(targets.coastDistance, targets.grid.cellAt(mouth.x, mouth.z))) {
    return NO_CELL;
  }

  return river.points.length - 2;
}

function carveChannel(
  targets: ChannelTargets,
  samples: ChannelSamples,
  points: readonly RiverPoint[],
  coastSegment = NO_CELL
): void {
  const { alongs, cells, distances, segments } = samples;

  for (let segment = 0; segment < points.length - 1; segment += 1) {
    sampleSegment(targets.grid, points, segment, samples);
  }

  for (const cell of cells) {
    const segment = segments[cell];
    const point = interpolatePoint(points[segment], points[segment + 1], alongs[cell]);

    carveCell(targets, cell, distances[cell], point, segment === coastSegment);
    distances[cell] = Number.POSITIVE_INFINITY;
  }

  cells.length = 0;
}

function matchStrengthUnderPoints(targets: ChannelTargets, points: readonly RiverPoint[]): void {
  const { grid, riverStrength, threshold } = targets;

  for (const point of points) {
    const cell = grid.cellAt(point.x, point.z);

    if (riverStrength[cell] > 0) {
      riverStrength[cell] = Math.max(riverStrength[cell], riverCodeOfStrength(riverStrengthFor(point.flow, threshold)));
    }
  }
}

function carveRivers(targets: ChannelTargets, samples: ChannelSamples, rivers: readonly River[]): void {
  for (const river of rivers) {
    carveChannel(targets, samples, river.points, pastCoastSegment(targets, river));
    matchStrengthUnderPoints(targets, river.points);
  }
}

function riverPathCells(grid: WorldGrid, river: River): number[] {
  const cells: number[] = [];

  for (let pointIndex = 1; pointIndex < river.points.length; pointIndex += 1) {
    const start = river.points[pointIndex - 1];
    const end = river.points[pointIndex];

    for (const cell of grid.cellsAlong(start.x, start.z, end.x, end.z)) {
      if (cell !== cells.at(-1)) {
        cells.push(cell);
      }
    }
  }

  return cells;
}

function lowerAlongPath(targets: ChannelTargets, path: readonly number[]): boolean {
  const { heights, lakeIds, riverStrength, waterSurface } = targets;

  let level = Number.POSITIVE_INFINITY;
  let hasLowered = false;

  for (const cell of path) {
    if (lakeIds[cell] !== NO_CELL || waterSurface[cell] === NO_WATER) {
      continue;
    }

    if (riverStrength[cell] === 0) {
      level = Math.min(level, waterSurface[cell]);

      continue;
    }

    if (waterSurface[cell] > level) {
      waterSurface[cell] = level;
      heights[cell] = Math.min(heights[cell], level - SHALLOWEST_CHANNEL);
      hasLowered = true;
    }

    level = waterSurface[cell];
  }

  return hasLowered;
}

function keepRiversDescending(targets: ChannelTargets, rivers: readonly River[]): void {
  const paths = rivers.map((river) => {
    return riverPathCells(targets.grid, river);
  });

  for (let pass = 0; pass < DESCENT_PASSES; pass += 1) {
    let hasLowered = false;

    for (const path of paths) {
      hasLowered = lowerAlongPath(targets, path) || hasLowered;
    }

    if (!hasLowered) {
      return;
    }
  }
}

function isRiverWaterAt(targets: ChannelTargets, column: number, row: number): boolean {
  const { grid, heights, riverStrength, waterSurface } = targets;

  if (!grid.contains(column, row)) {
    return false;
  }

  const cell = grid.index(column, row);

  return isRiverWater(waterSurface[cell], heights[cell], riverStrength[cell]);
}

function pinchedBank(targets: ChannelTargets, cell: number): PinchedBank | null {
  const { grid, riverStrength, waterSurface } = targets;

  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);

  for (const [columnStep, rowStep] of OPPOSITE_SIDES) {
    const isBetween =
      isRiverWaterAt(targets, column - columnStep, row - rowStep) &&
      isRiverWaterAt(targets, column + columnStep, row + rowStep);

    if (!isBetween) {
      continue;
    }

    const before = grid.index(column - columnStep, row - rowStep);
    const after = grid.index(column + columnStep, row + rowStep);

    return {
      cell,
      level: (waterSurface[before] + waterSurface[after]) / 2,
      strength: Math.max(riverStrength[before], riverStrength[after]),
    };
  }

  return null;
}

function fillPinchedBanks(targets: ChannelTargets): void {
  const { grid, heights, lakeIds, riverStrength, waterSurface } = targets;

  for (let pass = 0; pass < PINCH_PASSES; pass += 1) {
    const pinched: PinchedBank[] = [];

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      const isDryBank = lakeIds[cell] === NO_CELL && isDryLand(targets, cell);

      const bank = isDryBank ? pinchedBank(targets, cell) : null;

      if (bank !== null) {
        pinched.push(bank);
      }
    }

    for (const { cell, level, strength } of pinched) {
      waterSurface[cell] = level;
      heights[cell] = Math.min(heights[cell], level - PINCHED_DEPTH);
      riverStrength[cell] = Math.max(riverStrength[cell], strength);
    }
  }
}

function highestWaterBeside(targets: ChannelTargets, cell: number, isStandingOnly: boolean): number {
  const { grid, heights, riverStrength, waterSurface } = targets;

  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);

  let highest = Number.NEGATIVE_INFINITY;

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor < 0 || (isStandingOnly && riverStrength[neighbor] > 0)) {
      continue;
    }

    if (hasWater(waterSurface[neighbor], heights[neighbor])) {
      highest = Math.max(highest, waterSurface[neighbor]);
    }
  }

  return highest;
}

function applySideCuts(targets: ChannelTargets): void {
  const { heights, sideCuts, waterSurface } = targets;

  for (let cell = 0; cell < sideCuts.length; cell += 1) {
    const cut = sideCuts[cell];

    if (cut === Number.POSITIVE_INFINITY || hasWater(waterSurface[cell], heights[cell])) {
      continue;
    }

    heights[cell] = Math.min(heights[cell], Math.max(cut, highestWaterBeside(targets, cell, false)));
  }
}

function isDryLand(targets: ChannelTargets, cell: number): boolean {
  return isOnIsland(targets.coastDistance, cell) && !hasWater(targets.waterSurface[cell], targets.heights[cell]);
}

function waterLevelBeside(targets: ChannelTargets, cell: number): number {
  const { grid, heights, riverStrength, waterSurface } = targets;

  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);

  let total = 0;
  let count = 0;
  let isBesideRiver = false;

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor < 0) {
      continue;
    }

    if (!hasWater(waterSurface[neighbor], heights[neighbor])) {
      continue;
    }

    total += waterSurface[neighbor];
    count += 1;

    if (riverStrength[neighbor] > 0) {
      isBesideRiver = true;
    }
  }

  return isBesideRiver ? total / count : NO_WATER;
}

function deepestRiverSinkBeside(targets: ChannelTargets, cell: number): number {
  const { grid, heights, riverStrength, uncarvedHeights, waterSurface } = targets;

  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);
  let deepest = 0;

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor < 0 || riverStrength[neighbor] === 0) {
      continue;
    }

    if (hasWater(waterSurface[neighbor], heights[neighbor])) {
      deepest = Math.max(deepest, uncarvedHeights[neighbor] - waterSurface[neighbor]);
    }
  }

  return deepest;
}

function startBankLowering(targets: ChannelTargets): BankLowering {
  const { grid, uncarvedHeights } = targets;

  const lowering: BankLowering = {
    cuts: new Float32Array(grid.cellCount),
    distances: new Float32Array(grid.cellCount),
    floors: new Float32Array(grid.cellCount).fill(Number.NEGATIVE_INFINITY),
    heap: new MinHeap(grid.cellsPerSide * 16),
    isBesideWater: new Uint8Array(grid.cellCount),
    origins: new Float32Array(grid.cellCount),
  };

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (!isDryLand(targets, cell)) {
      continue;
    }

    const water = waterLevelBeside(targets, cell);

    if (water === NO_WATER) {
      continue;
    }

    const floor = water + BANK_FREEBOARD;
    const limit = clamp(
      Math.max(DEEPEST_BANK_LOWERING, deepestRiverSinkBeside(targets, cell)),
      DEEPEST_BANK_LOWERING,
      DEEPEST_SUNKEN_BANK_LOWERING
    );
    const cut = clamp(uncarvedHeights[cell] - floor, 0, limit);

    lowering.floors[cell] = floor;
    lowering.isBesideWater[cell] = 1;

    if (cut > 0) {
      lowering.cuts[cell] = cut;
      lowering.origins[cell] = cut;
      lowering.heap.push(cell, -cut);
    }
  }

  return lowering;
}

function easedLoweringCut(origin: number, distance: number): number {
  const reach = origin / BANK_LOWERING_FADE;

  if (distance >= reach) {
    return 0;
  }

  return origin * smoothstep(0, 1, 1 - distance / reach);
}

function spreadBankLowering(targets: ChannelTargets, lowering: BankLowering): void {
  const { cuts, distances, floors, heap, isBesideWater, origins } = lowering;
  const { grid } = targets;

  const settled = new Uint8Array(grid.cellCount);

  while (heap.size > 0) {
    const cell = heap.pop();

    if (settled[cell] === 1) {
      continue;
    }

    settled[cell] = 1;

    const column = grid.columnOf(cell);
    const row = grid.rowOf(cell);
    const origin = origins[cell];

    for (const offset of NEIGHBOR_OFFSETS) {
      const neighbor = grid.neighborIndex(column, row, offset);

      if (neighbor < 0) {
        continue;
      }

      const distance = distances[cell] + offset.distance * grid.cellSize;
      const cut = easedLoweringCut(origin, distance);

      if (cut <= cuts[neighbor] || settled[neighbor] === 1 || !isDryLand(targets, neighbor)) {
        continue;
      }

      cuts[neighbor] = cut;
      distances[neighbor] = distance;
      origins[neighbor] = origin;
      heap.push(neighbor, -cut);

      if (isBesideWater[neighbor] === 0) {
        floors[neighbor] = Math.max(floors[neighbor], floors[cell]);
      }
    }
  }
}

interface BankFloorSearch {
  readonly bankDistance: Float32Array;
  readonly heap: MinHeap;
  readonly maxReach: number;
  readonly nearest: Float32Array;
  readonly settled: Uint8Array;
}

function relaxBankFloorNeighbors(targets: ChannelTargets, search: BankFloorSearch, cell: number): void {
  const { grid } = targets;
  const { bankDistance, heap, maxReach, nearest, settled } = search;
  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor < 0 || settled[neighbor] === 1 || !isDryLand(targets, neighbor)) {
      continue;
    }

    const distance = bankDistance[cell] + offset.distance * grid.cellSize;

    if (distance > maxReach || distance > bankDistance[neighbor] + 1e-4) {
      continue;
    }

    if (distance < bankDistance[neighbor] - 1e-4) {
      bankDistance[neighbor] = distance;
      nearest[neighbor] = nearest[cell];
      heap.push(neighbor, distance);
    } else {
      nearest[neighbor] = Math.max(nearest[neighbor], nearest[cell]);
    }
  }
}

function nearestBankFloors(targets: ChannelTargets, lowering: BankLowering): Float32Array {
  const { grid } = targets;
  const search: BankFloorSearch = {
    bankDistance: new Float32Array(grid.cellCount).fill(Number.POSITIVE_INFINITY),
    heap: new MinHeap(grid.cellsPerSide * 16),
    maxReach: DEEPEST_SUNKEN_BANK_LOWERING / BANK_LOWERING_FADE,
    nearest: Float32Array.from(lowering.floors),
    settled: new Uint8Array(grid.cellCount),
  };

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (lowering.isBesideWater[cell] === 1) {
      search.bankDistance[cell] = 0;
      search.heap.push(cell, 0);
    }
  }

  while (search.heap.size > 0) {
    const cell = search.heap.pop();

    if (search.settled[cell] === 1) {
      continue;
    }

    search.settled[cell] = 1;
    relaxBankFloorNeighbors(targets, search, cell);
  }

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    const distance = search.bankDistance[cell];

    if (distance > 0 && Number.isFinite(distance)) {
      search.nearest[cell] += distance * BANK_BOWL_SLOPE;
    }
  }

  return search.nearest;
}

function lowerBanks(targets: ChannelTargets): void {
  const { heights, uncarvedHeights } = targets;

  const lowering = startBankLowering(targets);
  const bankFloors = nearestBankFloors(targets, lowering);

  spreadBankLowering(targets, lowering);

  for (let cell = 0; cell < lowering.cuts.length; cell += 1) {
    const cut = lowering.cuts[cell];

    if (cut <= 0) {
      continue;
    }

    const floor = Math.max(lowering.floors[cell], bankFloors[cell], highestWaterBeside(targets, cell, true));

    heights[cell] = Math.min(heights[cell], Math.max(uncarvedHeights[cell] - cut, floor));
  }
}

function dropShallowWater(heights: Float32Array, waterSurface: Float32Array, riverStrength: Uint8Array): void {
  for (let cell = 0; cell < waterSurface.length; cell += 1) {
    if (waterSurface[cell] !== NO_WATER && !hasWater(waterSurface[cell], heights[cell])) {
      waterSurface[cell] = NO_WATER;
      riverStrength[cell] = 0;
    }
  }
}

function isUphillOfCarved(targets: ChannelTargets, isCarved: Uint8Array, cell: number): boolean {
  const { grid, heights } = targets;

  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor >= 0 && isCarved[neighbor] === 1 && heights[cell] > heights[neighbor]) {
      return true;
    }
  }

  return false;
}

function smoothedNeighborHeight(heights: Float32Array, size: number, column: number, row: number): number {
  const above = (row - 1) * size;
  const center = row * size;
  const below = (row + 1) * size;

  return (
    (4 * heights[center + column] +
      2 *
        (heights[center + column - 1] +
          heights[center + column + 1] +
          heights[above + column] +
          heights[below + column]) +
      heights[above + column - 1] +
      heights[above + column + 1] +
      heights[below + column - 1] +
      heights[below + column + 1]) /
    16
  );
}

function markUphillCollar(targets: ChannelTargets, isCarved: Uint8Array): Uint8Array {
  const current = Uint8Array.from(isCarved);

  for (let ring = 0; ring < BANK_SMOOTHING_COLLAR; ring += 1) {
    const added: number[] = [];

    for (let cell = 0; cell < targets.grid.cellCount; cell += 1) {
      if (current[cell] === 0 && isDryLand(targets, cell) && isUphillOfCarved(targets, current, cell)) {
        added.push(cell);
      }
    }

    for (const cell of added) {
      current[cell] = 1;
    }
  }

  return current;
}

function smoothCarvedBanks(targets: ChannelTargets): void {
  const { grid, heights, uncarvedHeights } = targets;
  const size = grid.cellsPerSide;

  const isCarved = new Uint8Array(grid.cellCount);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (isDryLand(targets, cell) && uncarvedHeights[cell] - heights[cell] > CARVED_BANK_THRESHOLD) {
      isCarved[cell] = 1;
    }
  }

  const band = markUphillCollar(targets, isCarved);
  const cells: number[] = [];
  const ceilings = new Float32Array(grid.cellCount);
  const floors = new Float32Array(grid.cellCount);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (!isDryLand(targets, cell) || grid.isOnEdge(cell) || band[cell] === 0) {
      continue;
    }

    if (highestWaterBeside(targets, cell, false) !== Number.NEGATIVE_INFINITY) {
      continue;
    }

    const cut = uncarvedHeights[cell] - heights[cell];

    cells.push(cell);
    ceilings[cell] = uncarvedHeights[cell];
    floors[cell] = uncarvedHeights[cell] - Math.max(cut, DEEPEST_BANK_LOWERING);
  }

  if (cells.length === 0) {
    return;
  }

  const next = new Float32Array(cells.length);

  for (let pass = 0; pass < BANK_SMOOTHING_PASSES; pass += 1) {
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index];
      const average = smoothedNeighborHeight(heights, size, grid.columnOf(cell), grid.rowOf(cell));
      const blended = heights[cell] + (average - heights[cell]) * BANK_SMOOTHING_WEIGHT;

      next[index] = clamp(blended, floors[cell], ceilings[cell]);
    }

    for (let index = 0; index < cells.length; index += 1) {
      heights[cells[index]] = next[index];
    }
  }
}

export function carveWaterways(
  targets: ChannelTargets,
  rivers: readonly River[],
  channels: readonly (readonly RiverPoint[])[],
  springs: readonly Spring[]
): void {
  const samples = createChannelSamples(targets.grid.cellCount);

  carveRivers(targets, samples, rivers);

  for (const channel of channels) {
    carveChannel(targets, samples, channel);
  }

  for (const spring of springs) {
    if (spring.kind === "pond") {
      carvePond(targets, spring);
    }
  }

  applySideCuts(targets);
  keepRiversDescending(targets, rivers);
  dropShallowWater(targets.heights, targets.waterSurface, targets.riverStrength);
  fillPinchedBanks(targets);
  lowerBanks(targets);
  smoothCarvedBanks(targets);
}
