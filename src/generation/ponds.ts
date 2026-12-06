import { clamp, lerp, smoothstep } from "../shared/math.ts";
import { hasWater, POND_SHORE_SLOPE, pondEdgeReach, pondOutlineExtent, type Spring } from "../world/water.ts";
import type { WorldGrid } from "../world/world-grid.ts";

const DEEPEST_POND = 6.5;
const STRAND_HEIGHT = 0.2;
const STRAND_WIDTH = 15;
const BEACH_WIDTH = 12;
const WIDEST_BEACH = 56;
const GENTLE_SHORE_SLOPE = 0.15;
const DEEPEST_SHORE_CUT = 15;
const WET_REACH = 0.75;
const SHORE_CELLS = 0.5;
const LOWEST_RIM = 0.45;
const RIM_CELLS = 1.25;
const OUTLET_HALF_CELLS = 0.5;
const BANK_CELLS = 1.5;

interface PondTargets {
  readonly grid: WorldGrid;
  readonly heights: Float32Array;
  readonly riverStrength: Uint8Array;
  readonly uncarvedHeights: Float32Array;
  readonly waterSurface: Float32Array;
}

function isAtOutlet(pond: Spring, x: number, z: number, cellSize: number): boolean {
  const offsetX = x - pond.x;
  const offsetZ = z - pond.z;
  const along = offsetX * pond.directionX + offsetZ * pond.directionZ;
  const across = Math.abs(offsetX * pond.directionZ - offsetZ * pond.directionX);

  return along > 0 && across <= cellSize * OUTLET_HALF_CELLS;
}

function highestCuttableRise(reach: number): number {
  if (reach <= 0) {
    return STRAND_HEIGHT + DEEPEST_SHORE_CUT;
  }

  return DEEPEST_SHORE_CUT - Math.min(DEEPEST_POND, reach * POND_SHORE_SLOPE);
}

export function pondFits(grid: WorldGrid, heights: Float32Array, pond: Spring): boolean {
  const shoreReach = grid.cellSize * SHORE_CELLS;
  const rimReach = grid.cellSize * RIM_CELLS;

  for (const cell of grid.cellsInRadius(pond.x, pond.z, pondOutlineExtent(pond) + Math.max(shoreReach, rimReach))) {
    const x = grid.cellCenterX(cell);
    const z = grid.cellCenterZ(cell);

    const reach = pondEdgeReach(pond, x, z);
    const rise = heights[cell] - pond.level;
    const isRim = reach < 0 && reach > -rimReach;

    if (reach > -shoreReach && rise > highestCuttableRise(reach)) {
      return false;
    }

    if (isRim && rise < -LOWEST_RIM && !isAtOutlet(pond, x, z, grid.cellSize)) {
      return false;
    }
  }

  return true;
}

export function pondCut(grid: WorldGrid, heights: Float32Array, pond: Spring): number {
  let cut = 0;

  for (const cell of grid.cellsInRadius(pond.x, pond.z, pondOutlineExtent(pond))) {
    if (pondEdgeReach(pond, grid.cellCenterX(cell), grid.cellCenterZ(cell)) > 0) {
      cut += Math.max(0, heights[cell] - pond.level);
    }
  }

  return cut;
}

export function isRiverWater(targets: PondTargets, cell: number): boolean {
  return targets.riverStrength[cell] > 0 && hasWater(targets.waterSurface[cell], targets.heights[cell]);
}

function fillPondCell(targets: PondTargets, pond: Spring, cell: number, reach: number): void {
  const { heights, riverStrength, uncarvedHeights, waterSurface } = targets;

  const bed = pond.level - Math.min(DEEPEST_POND, reach * POND_SHORE_SLOPE);

  heights[cell] = Math.min(heights[cell], Math.max(bed, uncarvedHeights[cell] - DEEPEST_SHORE_CUT));

  if (!hasWater(pond.level, heights[cell])) {
    return;
  }

  waterSurface[cell] = pond.level;
  riverStrength[cell] = 0;
}

function shapeShore(targets: PondTargets, pond: Spring, cell: number, reach: number): void {
  const { grid, heights, riverStrength, uncarvedHeights } = targets;

  if (isRiverWater(targets, cell)) {
    return;
  }

  const riseAboveStrand = Math.max(0, uncarvedHeights[cell] - (pond.level + STRAND_HEIGHT));
  const beachWidth = clamp(riseAboveStrand / GENTLE_SHORE_SLOPE, BEACH_WIDTH, WIDEST_BEACH);
  const rise = smoothstep(STRAND_WIDTH, STRAND_WIDTH + beachWidth, -reach);

  const beach = lerp(pond.level + STRAND_HEIGHT, uncarvedHeights[cell], rise);
  const deepest = uncarvedHeights[cell] - DEEPEST_SHORE_CUT * (1 - rise);

  heights[cell] = Math.min(heights[cell], Math.max(beach, deepest));

  if (reach <= -grid.cellSize * BANK_CELLS || riverStrength[cell] !== 0) {
    return;
  }

  const bank = Math.min(pond.level + STRAND_HEIGHT, uncarvedHeights[cell]);

  heights[cell] = Math.max(heights[cell], bank);
}

export function pondShoreReach(pond: Spring): number {
  return pondOutlineExtent(pond) + STRAND_WIDTH + WIDEST_BEACH;
}

export function carvePond(targets: PondTargets, pond: Spring): void {
  const { grid } = targets;

  const wetReach = grid.cellSize * WET_REACH;

  for (const cell of grid.cellsInRadius(pond.x, pond.z, pondShoreReach(pond))) {
    const x = grid.cellCenterX(cell);
    const z = grid.cellCenterZ(cell);

    const reach = Math.max(pondEdgeReach(pond, x, z), wetReach - Math.hypot(x - pond.x, z - pond.z));

    if (reach > 0) {
      fillPondCell(targets, pond, cell, reach);

      continue;
    }

    shapeShore(targets, pond, cell, reach);
  }
}
