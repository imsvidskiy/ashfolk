import { lerp } from "../shared/math.ts";
import {
  type Crossing,
  type CrossingSpan,
  crossingLength,
  FOOTBRIDGE_HALF_WIDTH,
  pointOnCrossing,
} from "./crossings.ts";
import { type ShoreTerrain, sampleRiverShore } from "./shore-depth.ts";
import { isWaterCell, type SampledTerrain, sampleHeight } from "./terrain-sampling.ts";
import type { WorldGrid } from "./world-grid.ts";

export const PLANK_THICKNESS = 0.16;
const WATER_CLEARANCE = 0.85;

const BANK_OVERLAP = 3;
const SHORE_MARGIN = 0.45;
const BANK_STEP = 0.5;
const DECK_SIDES = [-FOOTBRIDGE_HALF_WIDTH, 0, FOOTBRIDGE_HALF_WIDTH] as const;
type BankCheck = (cell: number) => boolean;

function bankExtension(
  span: CrossingSpan,
  shore: ShoreTerrain,
  grid: WorldGrid,
  sign: 1 | -1,
  canLand: BankCheck
): number {
  const length = crossingLength(span);
  const inner = (sign < 0 ? 0 : length) - sign * Math.min(BANK_OVERLAP, length / 3);
  const limit = grid.cellSize * 2;

  for (let extension = 0; extension <= limit; extension += BANK_STEP) {
    const bank = (sign < 0 ? 0 : length) + sign * extension;
    if (
      DECK_SIDES.some((across) => {
        const { x, z } = pointOnCrossing(span, bank, across);
        return !canLand(grid.cellAt(x, z));
      })
    ) {
      return Math.max(0, extension - BANK_STEP);
    }

    const along = inner + sign * extension;
    const isDry = DECK_SIDES.every((across) => {
      const { x, z } = pointOnCrossing(span, along, across);
      return sampleRiverShore(shore, grid, x, z) <= -SHORE_MARGIN;
    });

    if (isDry) {
      return extension;
    }
  }

  return limit;
}

export function fitFootbridge(
  span: CrossingSpan,
  terrain: SampledTerrain,
  grid: WorldGrid,
  canLand: BankCheck,
  shapedDepths?: Float32Array
): Crossing {
  const shore: ShoreTerrain =
    shapedDepths === undefined
      ? { heights: terrain.height, levels: terrain.waterSurface, size: grid.cellsPerSide }
      : { heights: terrain.height, levels: terrain.waterSurface, shapedDepths, size: grid.cellsPerSide };
  const length = crossingLength(span);
  const startExtension = bankExtension(span, shore, grid, -1, canLand);
  const endExtension = bankExtension(span, shore, grid, 1, canLand);
  const start = pointOnCrossing(span, -startExtension, 0);
  const end = pointOnCrossing(span, length + endExtension, 0);

  let waterLevel = Number.NEGATIVE_INFINITY;

  for (let along = 0; along <= length; along += 0.5) {
    const { x, z } = pointOnCrossing(span, along, 0);
    const cell = grid.cellAt(x, z);

    if (cell >= 0 && isWaterCell(terrain, cell)) {
      waterLevel = Math.max(waterLevel, terrain.waterSurface[cell]);
    }
  }

  function landingHeight(x: number, z: number): number {
    const ground = sampleHeight(terrain.height, grid, x, z);
    const isWet = sampleRiverShore(shore, grid, x, z) > -SHORE_MARGIN;

    return (isWet ? Math.max(waterLevel, ground) : ground) + PLANK_THICKNESS;
  }

  const startDeck = landingHeight(start.x, start.z);
  const endDeck = landingHeight(end.x, end.z);
  const middle = (startDeck + endDeck) / 2;
  const fullLength = length + startExtension + endExtension;
  let crown = 0;

  for (let along = 0; along <= length; along += BANK_STEP) {
    const { x, z } = pointOnCrossing(span, along, 0);
    const cell = grid.cellAt(x, z);

    if (cell < 0 || !isWaterCell(terrain, cell)) {
      continue;
    }

    const fraction = (along + startExtension) / fullLength;
    const arch = 4 * fraction * (1 - fraction);
    if (arch > 0) {
      const clearance = PLANK_THICKNESS + arch * (WATER_CLEARANCE - PLANK_THICKNESS);
      const rise = terrain.waterSurface[cell] + clearance - lerp(startDeck, endDeck, fraction);
      crown = Math.max(crown, rise / arch);
    }
  }

  const spanDeck = middle + crown;

  return { ...span, endDeck, endExtension, kind: "footbridge", spanDeck, startDeck, startExtension };
}
