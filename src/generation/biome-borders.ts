import { Biome, type BiomeIndex } from "../content/biomes.ts";
import { Ground, type GroundIndex } from "../content/grounds.ts";
import { saturate } from "../shared/math.ts";
import { ORTHOGONAL_STEPS, type WorldGrid } from "../world/world-grid.ts";

const ECOTONE_TEMPERATURE_VARIATION = 0.5;
const ECOTONE_TEMPERATURE_FINE = 0.25;
const ECOTONE_MOISTURE_VARIATION = 0.045;
const ECOTONE_MOISTURE_FINE = 0.025;
const ECOTONE_DESERT_VARIATION = 0.055;
const ECOTONE_DESERT_FINE = 0.025;
const SURROUNDING_MAJORITY = 3;

const SOFT_BIOMES: ReadonlySet<number> = new Set([
  Biome.Desert,
  Biome.Forest,
  Biome.Meadow,
  Biome.Scrub,
  Biome.Steppe,
  Biome.Taiga,
  Biome.Tundra,
]);

export interface EcotoneSample {
  readonly desert: number;
  readonly moisture: number;
  readonly temperature: number;
}

export function applyEcotone<Sample extends EcotoneSample>(sample: Sample, variation: number, fine: number): Sample {
  return {
    ...sample,
    desert: saturate(sample.desert + ECOTONE_DESERT_VARIATION * variation + ECOTONE_DESERT_FINE * fine),
    moisture: saturate(sample.moisture + ECOTONE_MOISTURE_VARIATION * variation + ECOTONE_MOISTURE_FINE * fine),
    temperature: sample.temperature + ECOTONE_TEMPERATURE_VARIATION * variation + ECOTONE_TEMPERATURE_FINE * fine,
  };
}

function surroundingBiome(grid: WorldGrid, biomes: Uint8Array, cell: number): BiomeIndex | null {
  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);
  const current = biomes[cell];

  let candidate = -1;
  let candidateCount = 0;

  for (const [columnOffset, rowOffset] of ORTHOGONAL_STEPS) {
    if (!grid.contains(column + columnOffset, row + rowOffset)) {
      return null;
    }

    const neighbor = biomes[grid.index(column + columnOffset, row + rowOffset)];

    if (neighbor === current || !SOFT_BIOMES.has(neighbor)) {
      return null;
    }

    if (candidate === -1 || neighbor === candidate) {
      candidate = neighbor;
      candidateCount += 1;
    }
  }

  if (candidateCount < SURROUNDING_MAJORITY) {
    return null;
  }

  return lookupSoftBiome(candidate);
}

function lookupSoftBiome(code: number): BiomeIndex | null {
  switch (code) {
    case Biome.Desert:
      return Biome.Desert;
    case Biome.Forest:
      return Biome.Forest;
    case Biome.Meadow:
      return Biome.Meadow;
    case Biome.Scrub:
      return Biome.Scrub;
    case Biome.Steppe:
      return Biome.Steppe;
    case Biome.Taiga:
      return Biome.Taiga;
    case Biome.Tundra:
      return Biome.Tundra;
    default:
      return null;
  }
}

export function softenBiomeSpeckles(
  grid: WorldGrid,
  biomes: Uint8Array,
  grounds: Uint8Array,
  groundOf: (biome: BiomeIndex, cell: number) => GroundIndex
): void {
  const source = biomes.slice();

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (!SOFT_BIOMES.has(source[cell])) {
      continue;
    }

    const replacement = surroundingBiome(grid, source, cell);

    if (replacement !== null && grounds[cell] !== Ground.Bog) {
      biomes[cell] = replacement;
      grounds[cell] = groundOf(replacement, cell);
    }
  }
}
