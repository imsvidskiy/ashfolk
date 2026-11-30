import { clamp, saturate, smoothstep } from "../shared/math.ts";
import { isOnIsland } from "../world/coast.ts";
import type { WorldGrid } from "../world/world-grid.ts";
import type { ClimateProfile } from "./island-layout.ts";

const CALM_WARMTH = 1e-6;
const UPWIND_LOOKBACK_CELLS = 3;
const LOWLAND_LIFT_HEIGHT = 240;
const RIDGE_LIFT_HEIGHT = 640;
const FULL_LIFT_SLOPE = 0.35;
const OROGRAPHIC_LIFT = 0.12;
const SHADOW_BASE_HEIGHT = 380;
const SHADOW_DROP_PER_METER = 0.38;
const SHADOW_ONSET_METERS = 25;
const SHADOW_FULL_METERS = 260;
const RAIN_SHADOW_DRYING = 0.18;

interface WindSweep {
  readonly axisWeightX: number;
  readonly axisWeightZ: number;
  readonly decayPerCell: number;
  readonly stepColumn: number;
  readonly stepRow: number;
  readonly windX: number;
  readonly windZ: number;
}

function windSweepOf(grid: WorldGrid, profile: ClimateProfile): WindSweep | null {
  const strength = Math.hypot(profile.warmthX, profile.warmthZ);

  if (strength < CALM_WARMTH) {
    return null;
  }

  const windX = profile.warmthX / strength;
  const windZ = profile.warmthZ / strength;
  const absX = Math.abs(windX);
  const absZ = Math.abs(windZ);
  const axisSum = Math.max(CALM_WARMTH, absX + absZ);

  return {
    axisWeightX: absX / axisSum,
    axisWeightZ: absZ / axisSum,
    decayPerCell: SHADOW_DROP_PER_METER * grid.cellSize,
    stepColumn: windX >= 0 ? 1 : -1,
    stepRow: windZ >= 0 ? 1 : -1,
    windX,
    windZ,
  };
}

function upwindCrestAt(grid: WorldGrid, crests: Float32Array, column: number, row: number, sweep: WindSweep): number {
  const fromColumn = column - sweep.stepColumn;
  const fromRow = row - sweep.stepRow;
  const hasColumn = grid.contains(fromColumn, row);
  const hasRow = grid.contains(column, fromRow);

  if (!(hasColumn || hasRow)) {
    return 0;
  }

  const crestX = hasColumn ? crests[grid.index(fromColumn, row)] : 0;
  const crestZ = hasRow ? crests[grid.index(column, fromRow)] : 0;

  if (!hasColumn) {
    return Math.max(0, crestZ - sweep.decayPerCell);
  }

  if (!hasRow) {
    return Math.max(0, crestX - sweep.decayPerCell);
  }

  const blended = crestX * sweep.axisWeightX + crestZ * sweep.axisWeightZ;

  return Math.max(0, blended - sweep.decayPerCell);
}

function orographicLiftAt(
  grid: WorldGrid,
  heights: Float32Array,
  column: number,
  row: number,
  sweep: WindSweep
): number {
  const last = grid.cellsPerSide - 1;
  const upwindColumn = clamp(Math.round(column - sweep.windX * UPWIND_LOOKBACK_CELLS), 0, last);
  const upwindRow = clamp(Math.round(row - sweep.windZ * UPWIND_LOOKBACK_CELLS), 0, last);
  const spanCells = Math.hypot(column - upwindColumn, row - upwindRow);

  if (spanCells < 0.5) {
    return 0;
  }

  const current = heights[grid.index(column, row)];
  const upwind = heights[grid.index(upwindColumn, upwindRow)];
  const riseSlope = (current - upwind) / (spanCells * grid.cellSize);

  if (riseSlope <= 0) {
    return 0;
  }

  const altitudeFactor = smoothstep(LOWLAND_LIFT_HEIGHT, RIDGE_LIFT_HEIGHT, current);

  return OROGRAPHIC_LIFT * saturate(riseSlope / FULL_LIFT_SLOPE) * altitudeFactor;
}

export function measureRainShadow(
  grid: WorldGrid,
  heights: Float32Array,
  coastDistance: Float32Array,
  profile: ClimateProfile
): Float32Array {
  const effect = new Float32Array(grid.cellCount);
  const sweep = windSweepOf(grid, profile);

  if (sweep === null) {
    return effect;
  }

  const size = grid.cellsPerSide;
  const crests = new Float32Array(grid.cellCount);
  const firstColumn = sweep.stepColumn > 0 ? 0 : size - 1;
  const firstRow = sweep.stepRow > 0 ? 0 : size - 1;

  for (let rowSteps = 0; rowSteps < size; rowSteps += 1) {
    const row = firstRow + rowSteps * sweep.stepRow;

    for (let columnSteps = 0; columnSteps < size; columnSteps += 1) {
      const column = firstColumn + columnSteps * sweep.stepColumn;
      const cell = grid.index(column, row);
      const upwindCrest = upwindCrestAt(grid, crests, column, row, sweep);
      const ridge = isOnIsland(coastDistance, cell) ? Math.max(0, heights[cell] - SHADOW_BASE_HEIGHT) : 0;
      const sheltered = Math.max(0, upwindCrest - ridge);

      crests[cell] = Math.max(upwindCrest, ridge);

      if (!isOnIsland(coastDistance, cell)) {
        continue;
      }

      const lift = orographicLiftAt(grid, heights, column, row, sweep);
      const shadow = RAIN_SHADOW_DRYING * smoothstep(SHADOW_ONSET_METERS, SHADOW_FULL_METERS, sheltered);

      effect[cell] = lift - shadow;
    }
  }

  return effect;
}
