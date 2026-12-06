import { float, texture } from "three/tsl";
import { type DataTexture, type Node, RedFormat } from "three/webgpu";
import type { WorldMirror } from "../../game/world-mirror.ts";
import { clamp, lerp, saturate } from "../../shared/math.ts";
import type { CellRegion } from "../../world/change-tracking.ts";
import { type Crossing, crossingLength, crossingMiddle } from "../../world/crossings.ts";
import { isWet } from "../../world/shore-depth.ts";
import {
  NO_WATER,
  pondEdgeReach,
  pondOutlineExtent,
  type River,
  type RiverPoint,
  type Spring,
} from "../../world/water.ts";
import { NEIGHBOR_OFFSETS, type WorldGrid } from "../../world/world-grid.ts";
import { byteTexture, floatDataTexture } from "../data-textures.ts";
import { mapCoordinatesNode } from "../terrain/height-sampling.ts";
import { SHORE_CHANNELS, ShoreChannel } from "./shore-field.ts";

export const CONTOUR_SUBCELLS = 4;
export const CONTOUR_RANGE = 10;
export const EDGE_CLEARANCE = 0.05;

const ZERO_BYTE = 128;
const POSITIVE_BYTE_SPAN = 127;
const FULL_BYTE = 255;
const MINIMUM_HALF_WIDTH_CELLS = 0.54;
const JUNCTION_FILLET = 6;
const SMOOTHING_PASSES = 12;
const SMOOTHING_WEIGHT = 0.5;
const MAX_CENTERLINE_SHIFT = 2.5;
const CAVE_PIN_DISTANCE = 18;
const BRIDGE_PIN_MARGIN = 14;
const SURFACE_MARGIN_CELLS = 1.8;
const LAKE_BORDER_CUTOFF_CELLS = 0.6;
const MAX_BANK_CLIMB = 0.55;
const MAX_BANK_FLOAT = 0.15;
const MINIMUM_CROSSING_FRACTION = 0.05;
const MINIMUM_RIVER_SLOPE = 0.008;
const MAXIMUM_RIVER_SLOPE = 0.35;
const POND_CELL_MARGIN = 2;

interface ContourPoint {
  surface: number;
  width: number;
  x: number;
  z: number;
}

interface ContourSource {
  readonly crossings: readonly Crossing[];
  readonly heights: Float32Array;
  readonly levels: Float32Array;
  readonly riverStrength: Uint8Array;
  readonly rivers: readonly River[];
  readonly springs: readonly Spring[];
}

interface CellScratch {
  readonly bestRiverReach: Float32Array;
  readonly flow: Float32Array;
  readonly pondCells: Uint8Array;
  readonly rawReach: Float32Array;
  readonly rawSurface: Float32Array;
}

interface RiverBox {
  readonly firstX: number;
  readonly firstZ: number;
  readonly height: number;
  readonly reach: Float32Array;
  readonly width: number;
}

export function contourHalfWidth(width: number, cellSize: number): number {
  return Math.max(width / 2, cellSize * MINIMUM_HALF_WIDTH_CELLS);
}

function encodeReach(reach: number): number {
  if (reach <= -CONTOUR_RANGE) {
    return 0;
  }

  return Math.round(clamp(ZERO_BYTE + (reach * POSITIVE_BYTE_SPAN) / CONTOUR_RANGE, 0, FULL_BYTE));
}

function decodeReach(byte: number): number {
  return ((byte - ZERO_BYTE) * CONTOUR_RANGE) / POSITIVE_BYTE_SPAN;
}

function smoothMax(first: number, second: number, radius: number): number {
  if (first === Number.NEGATIVE_INFINITY) {
    return second;
  }

  if (second === Number.NEGATIVE_INFINITY) {
    return first;
  }

  const overlap = Math.max(radius - Math.abs(first - second), 0) / radius;

  return Math.max(first, second) + overlap * overlap * radius * 0.25;
}

function blendContourByte(target: Uint8Array, index: number, reach: number): void {
  const existing = target[index];

  if (existing === 0) {
    target[index] = encodeReach(reach);

    return;
  }

  target[index] = encodeReach(smoothMax(decodeReach(existing), reach, JUNCTION_FILLET));
}

function isPinnedNearBridge(point: RiverPoint, crossings: readonly Crossing[]): boolean {
  for (const crossing of crossings) {
    const middle = crossingMiddle(crossing);
    const reach = crossingLength(crossing) / 2 + BRIDGE_PIN_MARGIN;

    if (Math.hypot(point.x - middle.x, point.z - middle.z) <= reach) {
      return true;
    }
  }

  return false;
}

function caveStartFor(river: River, springs: readonly Spring[]): Spring | null {
  for (const spring of springs) {
    if (spring.kind === "cave" && spring.river === river.id) {
      return spring;
    }
  }

  return null;
}

function buildPinMask(river: River, source: ContourSource): Uint8Array {
  const { points } = river;
  const pinned = new Uint8Array(points.length);

  if (points.length === 0) {
    return pinned;
  }

  pinned[0] = 1;
  pinned[points.length - 1] = 1;

  const cave = caveStartFor(river, source.springs);

  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index];

    if (cave !== null && Math.hypot(point.x - cave.x, point.z - cave.z) <= CAVE_PIN_DISTANCE) {
      pinned[index] = 1;

      continue;
    }

    if (isPinnedNearBridge(point, source.crossings)) {
      pinned[index] = 1;
    }
  }

  return pinned;
}

function clampShift(origin: RiverPoint, x: number, z: number): readonly [number, number] {
  const shiftX = x - origin.x;
  const shiftZ = z - origin.z;
  const shift = Math.hypot(shiftX, shiftZ);

  if (shift <= MAX_CENTERLINE_SHIFT) {
    return [x, z];
  }

  const scale = MAX_CENTERLINE_SHIFT / shift;

  return [origin.x + shiftX * scale, origin.z + shiftZ * scale];
}

function liveSurfaceForPoint(grid: WorldGrid, levels: Float32Array, point: RiverPoint): number {
  if (levels.length !== grid.cellCount) {
    return point.surface;
  }

  const cell = grid.cellAt(point.x, point.z);

  if (cell >= 0 && isWet(levels[cell])) {
    return Math.min(point.surface, levels[cell]);
  }

  const column = grid.columnAt(point.x);
  const row = grid.rowAt(point.z);
  let total = 0;
  let count = 0;

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor >= 0 && isWet(levels[neighbor])) {
      total += levels[neighbor];
      count += 1;
    }
  }

  return count > 0 ? Math.min(point.surface, total / count) : point.surface;
}

function anchorContourSurfaces(grid: WorldGrid, levels: Float32Array, points: readonly ContourPoint[]): void {
  if (levels.length !== grid.cellCount) {
    return;
  }

  for (const point of points) {
    const cell = grid.cellAt(point.x, point.z);

    if (cell >= 0 && isWet(levels[cell])) {
      point.surface = Math.min(point.surface, levels[cell]);
    }
  }
}

export function smoothRiverContour(river: River, source: ContourSource, grid?: WorldGrid): ContourPoint[] {
  const { points } = river;
  const count = points.length;
  const smoothed: ContourPoint[] = points.map((point) => {
    const surface = grid === undefined ? point.surface : liveSurfaceForPoint(grid, source.levels, point);

    return { surface, width: point.width, x: point.x, z: point.z };
  });

  if (count < 3) {
    return smoothed;
  }

  const pinned = buildPinMask(river, source);
  const nextX = new Float64Array(count);
  const nextZ = new Float64Array(count);
  const nextWidth = new Float64Array(count);
  const nextSurface = new Float64Array(count);

  for (let pass = 0; pass < SMOOTHING_PASSES; pass += 1) {
    for (let index = 1; index < count - 1; index += 1) {
      const current = smoothed[index];

      if (pinned[index] === 1) {
        nextX[index] = current.x;
        nextZ[index] = current.z;
        nextWidth[index] = current.width;
        nextSurface[index] = current.surface;

        continue;
      }

      const previous = smoothed[index - 1];
      const following = smoothed[index + 1];
      const [x, z] = clampShift(
        points[index],
        lerp(current.x, (previous.x + following.x) * 0.5, SMOOTHING_WEIGHT),
        lerp(current.z, (previous.z + following.z) * 0.5, SMOOTHING_WEIGHT)
      );

      nextX[index] = x;
      nextZ[index] = z;
      nextWidth[index] = lerp(current.width, (previous.width + following.width) * 0.5, SMOOTHING_WEIGHT);
      nextSurface[index] = lerp(current.surface, (previous.surface + following.surface) * 0.5, SMOOTHING_WEIGHT);
    }

    for (let index = 1; index < count - 1; index += 1) {
      const current = smoothed[index];

      current.x = nextX[index];
      current.z = nextZ[index];
      current.width = nextWidth[index];
      current.surface = nextSurface[index];
    }
  }

  if (grid !== undefined) {
    anchorContourSurfaces(grid, source.levels, smoothed);
  }

  return smoothed;
}

function hasLiveWaterNear(grid: WorldGrid, levels: Float32Array, x: number, z: number): boolean {
  const cell = grid.cellAt(x, z);

  if (cell >= 0 && isWet(levels[cell])) {
    return true;
  }

  const column = grid.columnAt(x);
  const row = grid.rowAt(z);

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor >= 0 && isWet(levels[neighbor])) {
      return true;
    }
  }

  return false;
}

function isLiveSegment(grid: WorldGrid, levels: Float32Array, start: ContourPoint, end: ContourPoint): boolean {
  return (
    hasLiveWaterNear(grid, levels, start.x, start.z) ||
    hasLiveWaterNear(grid, levels, end.x, end.z) ||
    hasLiveWaterNear(grid, levels, (start.x + end.x) * 0.5, (start.z + end.z) * 0.5)
  );
}

function createRiverBox(grid: WorldGrid, points: readonly ContourPoint[], contourSize: number): RiverBox | null {
  const texelSize = grid.cellSize / CONTOUR_SUBCELLS;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let widest = 0;

  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
    widest = Math.max(widest, contourHalfWidth(point.width, grid.cellSize));
  }

  const margin = widest + CONTOUR_RANGE;
  const firstX = Math.max(0, Math.floor((minX - margin + grid.halfSize) / texelSize));
  const lastX = Math.min(contourSize - 1, Math.floor((maxX + margin + grid.halfSize) / texelSize));
  const firstZ = Math.max(0, Math.floor((minZ - margin + grid.halfSize) / texelSize));
  const lastZ = Math.min(contourSize - 1, Math.floor((maxZ + margin + grid.halfSize) / texelSize));

  if (lastX < firstX || lastZ < firstZ) {
    return null;
  }

  const width = lastX - firstX + 1;
  const height = lastZ - firstZ + 1;

  return {
    firstX,
    firstZ,
    height,
    reach: new Float32Array(width * height).fill(Number.NEGATIVE_INFINITY),
    width,
  };
}

function rasterizePond(
  grid: WorldGrid,
  pond: Spring,
  contourSize: number,
  contourData: Uint8Array,
  scratch: CellScratch
): void {
  const texelSize = grid.cellSize / CONTOUR_SUBCELLS;
  const extent = pondOutlineExtent(pond);
  const contourExtent = extent + CONTOUR_RANGE;

  const firstTexelX = Math.max(0, Math.floor((pond.x - contourExtent + grid.halfSize) / texelSize));
  const lastTexelX = Math.min(contourSize - 1, Math.floor((pond.x + contourExtent + grid.halfSize) / texelSize));
  const firstTexelZ = Math.max(0, Math.floor((pond.z - contourExtent + grid.halfSize) / texelSize));
  const lastTexelZ = Math.min(contourSize - 1, Math.floor((pond.z + contourExtent + grid.halfSize) / texelSize));

  for (let texelZ = firstTexelZ; texelZ <= lastTexelZ; texelZ += 1) {
    const z = (texelZ + 0.5) * texelSize - grid.halfSize;
    const rowOffset = texelZ * contourSize;

    for (let texelX = firstTexelX; texelX <= lastTexelX; texelX += 1) {
      const x = (texelX + 0.5) * texelSize - grid.halfSize;
      const reach = pondEdgeReach(pond, x, z);

      if (reach > -CONTOUR_RANGE) {
        blendContourByte(contourData, rowOffset + texelX, reach);
      }
    }
  }

  const cellMargin = grid.cellSize * SURFACE_MARGIN_CELLS;

  for (const cell of grid.cellsInRadius(pond.x, pond.z, extent + cellMargin)) {
    const reach = pondEdgeReach(pond, grid.cellCenterX(cell), grid.cellCenterZ(cell));

    if (reach > -POND_CELL_MARGIN) {
      scratch.pondCells[cell] = 1;
    }

    if (reach > -cellMargin && reach > scratch.rawReach[cell]) {
      scratch.rawReach[cell] = reach;
      scratch.rawSurface[cell] = pond.level;
    }
  }
}

function rasterizeRiverTexels(grid: WorldGrid, start: ContourPoint, end: ContourPoint, box: RiverBox): void {
  const segmentX = end.x - start.x;
  const segmentZ = end.z - start.z;
  const lengthSquared = Math.max(1e-6, segmentX * segmentX + segmentZ * segmentZ);
  const startHalf = contourHalfWidth(start.width, grid.cellSize);
  const endHalf = contourHalfWidth(end.width, grid.cellSize);
  const texelSize = grid.cellSize / CONTOUR_SUBCELLS;
  const reachMargin = Math.max(startHalf, endHalf) + CONTOUR_RANGE;

  const firstX = Math.max(box.firstX, Math.floor((Math.min(start.x, end.x) - reachMargin + grid.halfSize) / texelSize));
  const lastX = Math.min(
    box.firstX + box.width - 1,
    Math.floor((Math.max(start.x, end.x) + reachMargin + grid.halfSize) / texelSize)
  );
  const firstZ = Math.max(box.firstZ, Math.floor((Math.min(start.z, end.z) - reachMargin + grid.halfSize) / texelSize));
  const lastZ = Math.min(
    box.firstZ + box.height - 1,
    Math.floor((Math.max(start.z, end.z) + reachMargin + grid.halfSize) / texelSize)
  );

  for (let texelZ = firstZ; texelZ <= lastZ; texelZ += 1) {
    const z = (texelZ + 0.5) * texelSize - grid.halfSize;
    const localRow = (texelZ - box.firstZ) * box.width;

    for (let texelX = firstX; texelX <= lastX; texelX += 1) {
      const x = (texelX + 0.5) * texelSize - grid.halfSize;
      const along = saturate(((x - start.x) * segmentX + (z - start.z) * segmentZ) / lengthSquared);
      const distance = Math.hypot(x - (start.x + segmentX * along), z - (start.z + segmentZ * along));
      const reach = lerp(startHalf, endHalf, along) - distance;
      const localIndex = localRow + (texelX - box.firstX);

      if (reach > -CONTOUR_RANGE && reach > box.reach[localIndex]) {
        box.reach[localIndex] = reach;
      }
    }
  }
}

function rasterizeRiverCells(grid: WorldGrid, start: ContourPoint, end: ContourPoint, scratch: CellScratch): void {
  const segmentX = end.x - start.x;
  const segmentZ = end.z - start.z;
  const lengthSquared = Math.max(1e-6, segmentX * segmentX + segmentZ * segmentZ);
  const length = Math.sqrt(lengthSquared);
  const startHalf = contourHalfWidth(start.width, grid.cellSize);
  const endHalf = contourHalfWidth(end.width, grid.cellSize);
  const cellMargin = grid.cellSize * SURFACE_MARGIN_CELLS;
  const cellReach = Math.max(startHalf, endHalf) + cellMargin;

  const firstColumn = Math.max(0, grid.columnAt(Math.min(start.x, end.x) - cellReach));
  const lastColumn = Math.min(grid.cellsPerSide - 1, grid.columnAt(Math.max(start.x, end.x) + cellReach));
  const firstRow = Math.max(0, grid.rowAt(Math.min(start.z, end.z) - cellReach));
  const lastRow = Math.min(grid.cellsPerSide - 1, grid.rowAt(Math.max(start.z, end.z) + cellReach));

  const slope = clamp((start.surface - end.surface) / Math.max(length, 0.5), MINIMUM_RIVER_SLOPE, MAXIMUM_RIVER_SLOPE);
  const flowX = (segmentX / length) * slope;
  const flowZ = (segmentZ / length) * slope;

  for (let row = firstRow; row <= lastRow; row += 1) {
    const z = grid.centerZ(row);

    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const x = grid.centerX(column);
      const along = saturate(((x - start.x) * segmentX + (z - start.z) * segmentZ) / lengthSquared);
      const distance = Math.hypot(x - (start.x + segmentX * along), z - (start.z + segmentZ * along));
      const reach = lerp(startHalf, endHalf, along) - distance;

      if (reach <= -cellMargin) {
        continue;
      }

      const cell = grid.index(column, row);
      const segmentSurface = lerp(start.surface, end.surface, along);
      const existingReach = scratch.rawReach[cell];

      if (reach >= 0 && existingReach >= 0) {
        scratch.rawReach[cell] = Math.max(existingReach, reach);
        scratch.rawSurface[cell] = Math.min(scratch.rawSurface[cell], segmentSurface);
      } else if (reach > existingReach) {
        scratch.rawReach[cell] = reach;
        scratch.rawSurface[cell] = segmentSurface;
      }

      if (reach > scratch.bestRiverReach[cell]) {
        scratch.bestRiverReach[cell] = reach;
        scratch.flow[cell * 2] = flowX;
        scratch.flow[cell * 2 + 1] = flowZ;
      }
    }
  }
}

function mergeRiverBox(box: RiverBox, contourSize: number, contourData: Uint8Array): void {
  for (let localZ = 0; localZ < box.height; localZ += 1) {
    const localRow = localZ * box.width;
    const targetRow = (box.firstZ + localZ) * contourSize + box.firstX;

    for (let localX = 0; localX < box.width; localX += 1) {
      const reach = box.reach[localRow + localX];

      if (reach > -CONTOUR_RANGE) {
        blendContourByte(contourData, targetRow + localX, reach);
      }
    }
  }
}

function rasterizeRiver(
  grid: WorldGrid,
  river: River,
  source: ContourSource,
  contourSize: number,
  contourData: Uint8Array,
  scratch: CellScratch
): void {
  if (river.points.length < 2) {
    return;
  }

  const smoothed = smoothRiverContour(river, source, grid);
  const box = createRiverBox(grid, smoothed, contourSize);

  if (box === null) {
    return;
  }

  let hasLive = false;

  for (let segment = 0; segment < smoothed.length - 1; segment += 1) {
    const start = smoothed[segment];
    const end = smoothed[segment + 1];

    if (!isLiveSegment(grid, source.levels, start, end)) {
      continue;
    }

    hasLive = true;
    rasterizeRiverTexels(grid, start, end, box);
    rasterizeRiverCells(grid, start, end, scratch);
  }

  if (hasLive) {
    mergeRiverBox(box, contourSize, contourData);
  }
}

function fittedBankLevel(
  grid: WorldGrid,
  source: ContourSource,
  unshaped: Uint8Array,
  scratch: CellScratch,
  cell: number
): number {
  const { heights, levels } = source;
  const baseSurface = scratch.rawSurface[cell];

  if (baseSurface === NO_WATER) {
    return NO_WATER;
  }

  const ground = heights[cell];
  const reach = scratch.rawReach[cell];

  if (reach >= 0) {
    const rested = Math.min(baseSurface, ground + MAX_BANK_FLOAT);

    return Math.min(baseSurface + MAX_BANK_CLIMB, Math.max(rested, ground + EDGE_CLEARANCE));
  }

  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);
  const lakeCutoff = -grid.cellSize * LAKE_BORDER_CUTOFF_CELLS;

  let level = Math.min(baseSurface, ground + MAX_BANK_FLOAT);

  for (const offset of NEIGHBOR_OFFSETS) {
    const neighbor = grid.neighborIndex(column, row, offset);

    if (neighbor < 0) {
      continue;
    }

    if (unshaped[neighbor] !== 0) {
      if (reach <= lakeCutoff) {
        return NO_WATER;
      }

      continue;
    }

    if (!isWet(levels[neighbor])) {
      continue;
    }

    const neighborReach = Math.max(0, scratch.rawReach[neighbor]);
    const fraction = neighborReach / (neighborReach - reach);

    if (fraction <= MINIMUM_CROSSING_FRACTION) {
      continue;
    }

    const neighborDepth = Math.max(0, levels[neighbor] - heights[neighbor]);
    const neededDepth = (EDGE_CLEARANCE - (1 - fraction) * neighborDepth) / fraction;

    level = Math.max(level, ground + neededDepth);
  }

  return Math.min(baseSurface + MAX_BANK_CLIMB, level);
}

function clearContourCell(contourData: Uint8Array, contourSize: number, column: number, row: number): boolean {
  const startX = column * CONTOUR_SUBCELLS;
  const startZ = row * CONTOUR_SUBCELLS;

  let hasChanged = false;

  for (let offsetZ = 0; offsetZ < CONTOUR_SUBCELLS; offsetZ += 1) {
    const rowOffset = (startZ + offsetZ) * contourSize + startX;

    for (let offsetX = 0; offsetX < CONTOUR_SUBCELLS; offsetX += 1) {
      if (contourData[rowOffset + offsetX] !== 0) {
        contourData[rowOffset + offsetX] = 0;
        hasChanged = true;
      }
    }
  }

  return hasChanged;
}

function sampleByteGrid(data: Uint8Array, size: number, coordinateX: number, coordinateZ: number): number {
  const clampedX = clamp(coordinateX, 0, size - 1);
  const clampedZ = clamp(coordinateZ, 0, size - 1);
  const left = Math.floor(clampedX);
  const top = Math.floor(clampedZ);
  const right = Math.min(size - 1, left + 1);
  const bottom = Math.min(size - 1, top + 1);
  const amountX = clampedX - left;
  const amountZ = clampedZ - top;

  const near = lerp(data[top * size + left], data[top * size + right], amountX);
  const far = lerp(data[bottom * size + left], data[bottom * size + right], amountX);

  return lerp(near, far, amountZ);
}

export class WaterContours {
  readonly contour: DataTexture;
  readonly contourSize: number;
  readonly surface: DataTexture;
  readonly unshaped: DataTexture;
  readonly #contourData: Uint8Array;
  readonly #flowData: Float32Array;
  readonly #grid: WorldGrid;
  readonly #hasRiverFlow: Uint8Array;
  readonly #surfaceData: Float32Array;
  readonly #unshapedData: Uint8Array;

  constructor(mirror: WorldMirror) {
    const { grid } = mirror;

    this.#grid = grid;
    this.contourSize = grid.cellsPerSide * CONTOUR_SUBCELLS;
    this.#contourData = new Uint8Array(this.contourSize * this.contourSize);
    this.#surfaceData = new Float32Array(grid.cellCount).fill(NO_WATER);
    this.#unshapedData = new Uint8Array(grid.cellCount);
    this.#flowData = new Float32Array(grid.cellCount * 2);
    this.#hasRiverFlow = new Uint8Array(grid.cellCount);

    this.contour = byteTexture(this.#contourData, this.contourSize, RedFormat);
    this.surface = floatDataTexture(this.#surfaceData, grid.cellsPerSide, grid.cellsPerSide, RedFormat);
    this.unshaped = byteTexture(this.#unshapedData, grid.cellsPerSide, RedFormat);
    this.rebuild(mirror);
  }

  rebuild(mirror: WorldMirror): void {
    this.rebuildFrom({
      crossings: mirror.crossings,
      heights: mirror.terrain.height,
      levels: mirror.terrain.waterSurface,
      riverStrength: mirror.terrain.riverStrength,
      rivers: mirror.water.rivers,
      springs: mirror.water.springs,
    });
  }

  rebuildFrom(source: ContourSource): void {
    const hasShaped =
      source.rivers.length > 0 ||
      source.springs.some((spring) => {
        return spring.kind === "pond";
      });

    this.#contourData.fill(0);
    this.#flowData.fill(0);
    this.#hasRiverFlow.fill(0);

    if (!hasShaped) {
      this.#fillUnshapedOnly(source.levels);

      return;
    }

    const grid = this.#grid;
    const scratch: CellScratch = {
      bestRiverReach: new Float32Array(grid.cellCount).fill(Number.NEGATIVE_INFINITY),
      flow: this.#flowData,
      pondCells: new Uint8Array(grid.cellCount),
      rawReach: new Float32Array(grid.cellCount).fill(Number.NEGATIVE_INFINITY),
      rawSurface: new Float32Array(grid.cellCount).fill(NO_WATER),
    };

    for (const spring of source.springs) {
      if (spring.kind === "pond" && hasLiveWaterNear(grid, source.levels, spring.x, spring.z)) {
        rasterizePond(grid, spring, this.contourSize, this.#contourData, scratch);
      }
    }

    for (const river of source.rivers) {
      rasterizeRiver(grid, river, source, this.contourSize, this.#contourData, scratch);
    }

    this.#finalizeCells(source, scratch);
    this.#markUpdated();
  }

  updateRegion(region: CellRegion, levels: Float32Array, riverStrength: Uint8Array): void {
    const grid = this.#grid;

    let hasContourChange = false;
    let hasUnshapedChange = false;

    for (let row = region.firstRow; row <= region.lastRow; row += 1) {
      for (let column = region.firstColumn; column <= region.lastColumn; column += 1) {
        const cell = grid.index(column, row);
        const isCellWet = isWet(levels[cell]);

        if (this.#syncUnshapedCell(cell, isCellWet, riverStrength[cell])) {
          hasUnshapedChange = true;
        }

        if (!(isCellWet || hasLiveWaterNear(grid, levels, grid.centerX(column), grid.centerZ(row)))) {
          hasContourChange = clearContourCell(this.#contourData, this.contourSize, column, row) || hasContourChange;
        }
      }
    }

    if (hasContourChange) {
      this.contour.needsUpdate = true;
    }

    if (hasUnshapedChange) {
      this.unshaped.needsUpdate = true;
    }
  }

  applyFlow(shoreData: Float32Array): void {
    const count = this.#grid.cellCount;

    for (let cell = 0; cell < count; cell += 1) {
      if (this.#hasRiverFlow[cell] === 0) {
        continue;
      }

      const offset = cell * SHORE_CHANNELS;

      if (shoreData[offset + ShoreChannel.Reach] <= 1) {
        shoreData[offset + ShoreChannel.FlowX] = this.#flowData[cell * 2];
        shoreData[offset + ShoreChannel.FlowZ] = this.#flowData[cell * 2 + 1];
      }
    }
  }

  reachAtPoint(x: number, z: number): number {
    const grid = this.#grid;
    const texelSize = grid.cellSize / CONTOUR_SUBCELLS;

    return decodeReach(
      sampleByteGrid(
        this.#contourData,
        this.contourSize,
        (x + grid.halfSize) / texelSize - 0.5,
        (z + grid.halfSize) / texelSize - 0.5
      )
    );
  }

  unshapedAtPoint(x: number, z: number): number {
    const grid = this.#grid;

    return (
      sampleByteGrid(
        this.#unshapedData,
        grid.cellsPerSide,
        (x + grid.halfSize) / grid.cellSize - 0.5,
        (z + grid.halfSize) / grid.cellSize - 0.5
      ) / FULL_BYTE
    );
  }

  reachAt(point: Node<"vec2">): Node<"float"> {
    return texture(this.contour, mapCoordinatesNode(this.#grid, point))
      .level(float(0))
      .x.mul(FULL_BYTE)
      .sub(ZERO_BYTE)
      .mul(CONTOUR_RANGE / POSITIVE_BYTE_SPAN);
  }

  unshapedAt(point: Node<"vec2">): Node<"float"> {
    return texture(this.unshaped, mapCoordinatesNode(this.#grid, point)).level(float(0)).x;
  }

  dispose(): void {
    this.contour.dispose();
    this.surface.dispose();
    this.unshaped.dispose();
  }

  #fillUnshapedOnly(levels: Float32Array): void {
    for (let cell = 0; cell < this.#grid.cellCount; cell += 1) {
      const isCellWet = isWet(levels[cell]);

      this.#unshapedData[cell] = isCellWet ? FULL_BYTE : 0;
      this.#surfaceData[cell] = isCellWet ? levels[cell] : NO_WATER;
    }

    this.#markUpdated();
  }

  #finalizeCells(source: ContourSource, scratch: CellScratch): void {
    const grid = this.#grid;

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      const isLiveLake =
        isWet(source.levels[cell]) && source.riverStrength[cell] === 0 && scratch.pondCells[cell] === 0;

      this.#unshapedData[cell] = isLiveLake ? FULL_BYTE : 0;

      if (scratch.bestRiverReach[cell] > Number.NEGATIVE_INFINITY && scratch.pondCells[cell] === 0 && !isLiveLake) {
        this.#hasRiverFlow[cell] = 1;
      }
    }

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      this.#surfaceData[cell] = isWet(source.levels[cell])
        ? source.levels[cell]
        : fittedBankLevel(grid, source, this.#unshapedData, scratch, cell);
    }
  }

  #syncUnshapedCell(cell: number, isCellWet: boolean, strength: number): boolean {
    if (!isCellWet) {
      if (this.#unshapedData[cell] === 0) {
        return false;
      }

      this.#unshapedData[cell] = 0;

      return true;
    }

    if (strength === 0 && this.#surfaceData[cell] === NO_WATER && this.#unshapedData[cell] !== FULL_BYTE) {
      this.#unshapedData[cell] = FULL_BYTE;

      return true;
    }

    return false;
  }

  #markUpdated(): void {
    this.contour.needsUpdate = true;
    this.surface.needsUpdate = true;
    this.unshaped.needsUpdate = true;
  }
}
