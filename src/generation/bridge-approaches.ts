import { smoothstep } from "../shared/math.ts";
import { isOnIsland } from "../world/coast.ts";
import { type Crossing, crossingDirection, deckEnd, deckStart, pointAlong } from "../world/crossings.ts";
import type { TerrainData } from "../world/terrain-data.ts";
import { touchesWaterCell } from "../world/terrain-sampling.ts";
import type { WorldGrid } from "../world/world-grid.ts";

const MAXIMUM_CUT = 1.5;
const SHOULDER_SHARE = 0.75;
const SMOOTHING_CELLS = 2;

type ApproachTerrain = Pick<TerrainData, "carving" | "coastDistance" | "height" | "waterSurface">;

function dryGroundAverage(grid: WorldGrid, terrain: ApproachTerrain, cell: number): number {
  const x = grid.cellCenterX(cell);
  const z = grid.cellCenterZ(cell);
  let sum = 0;
  let totalWeight = 0;

  for (const other of grid.cellsInRadius(x, z, grid.cellSize * SMOOTHING_CELLS)) {
    if (!isOnIsland(terrain.coastDistance, other) || touchesWaterCell(terrain, grid, other)) {
      continue;
    }

    const weight = 1 / (1 + grid.distanceBetween(cell, other) / grid.cellSize);
    sum += weight * terrain.height[other];
    totalWeight += weight;
  }

  return sum / totalWeight;
}

export function gradeBridgeApproaches(
  grid: WorldGrid,
  terrain: ApproachTerrain,
  crossings: readonly Crossing[],
  clearance: number,
  isReserved: (cell: number) => boolean
): void {
  if (clearance <= 0 || crossings.length === 0) {
    return;
  }

  const cuts = new Map<number, number>();
  const shoulder = clearance * SHOULDER_SHARE;
  const footprint = Math.SQRT2 * grid.cellSize;

  function gradeApproach(crossing: Crossing, side: number): void {
    const direction = crossingDirection(crossing);
    const landing = side < 0 ? deckStart(crossing) : deckEnd(crossing);
    const center = pointAlong(crossing, direction, landing + side * shoulder, 0);

    for (const cell of grid.cellsInRadius(center.x, center.z, shoulder)) {
      if (terrain.coastDistance[cell] <= footprint || isReserved(cell) || touchesWaterCell(terrain, grid, cell)) {
        continue;
      }

      const x = grid.cellCenterX(cell);
      const z = grid.cellCenterZ(cell);
      const distance = Math.hypot(x - center.x, z - center.z);
      const along = (x - crossing.startX) * direction.x + (z - crossing.startZ) * direction.z;
      const pastDeck = side * (along - landing);
      const weight =
        (1 - smoothstep(0, shoulder, distance)) * smoothstep(footprint, footprint + grid.cellSize, pastDeck);

      if (weight <= 0) {
        continue;
      }

      const cut = Math.min(MAXIMUM_CUT, terrain.height[cell] - dryGroundAverage(grid, terrain, cell)) * weight;
      const previous = cuts.get(cell);

      if (cut > 0 && (previous === undefined || cut > previous)) {
        cuts.set(cell, cut);
      }
    }
  }

  for (const crossing of crossings) {
    gradeApproach(crossing, -1);
    gradeApproach(crossing, 1);
  }

  for (const [cell, cut] of cuts) {
    const initial = terrain.height[cell];
    terrain.height[cell] = initial - cut;
    terrain.carving[cell] += initial - terrain.height[cell];
  }
}
