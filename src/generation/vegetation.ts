import { BIOMES, Biome, type BiomeIndex, isBiomeIndex } from "../content/biomes.ts";
import { WILD_BERRY_RULES } from "../content/cultivated-plants.ts";
import { groundDefinition } from "../content/grounds.ts";
import {
  canGrowAt,
  isTreeSpecies,
  PLANTING_RULES,
  type PlantingRule,
  plantSpeciesDefinition,
  TREE_SPACING,
} from "../content/plants.ts";
import { FULL_TURN, hashToUnit } from "../shared/math.ts";
import { createRandom, type RandomSource } from "../shared/random.ts";
import { isOnIsland } from "../world/coast.ts";
import { hasRoomToGrow } from "../world/footing.ts";
import type { TerrainData } from "../world/terrain-data.ts";
import { isWaterCell, touchesWaterCell } from "../world/terrain-sampling.ts";
import type { PlantPlacement, VegetationStore } from "../world/vegetation-store.ts";
import type { WorldGrid } from "../world/world-grid.ts";

import type { LegacyVegetation } from "./legacy-vegetation.ts";

export const INITIAL_PLANT_DAY = -999;
const BIOME_BLEND_CELLS = 8;
const DRAWS_PER_PLACEMENT = 5;

const RETIRED_PLACEMENTS: Partial<Record<BiomeIndex, { chance: number; slot: number }>> = {
  [Biome.Alpine]: { chance: 0.045, slot: 0 },
  [Biome.Beach]: { chance: 0.004, slot: 0 },
  [Biome.Desert]: { chance: 0.005, slot: 1 },
  [Biome.Glacier]: { chance: 0.01, slot: 0 },
  [Biome.Mesa]: { chance: 0.02, slot: 0 },
  [Biome.Tundra]: { chance: 0.025, slot: 2 },
};

export const PLANTING_SLOTS = BIOMES.map(({ index }) => {
  const slots: (PlantingRule | number)[] = [...PLANTING_RULES[index]];
  const retired = RETIRED_PLACEMENTS[index];

  if (retired !== undefined) {
    slots.splice(retired.slot, 0, retired.chance);
  }

  return slots;
});

interface PlantingOptions {
  readonly legacy?: LegacyVegetation | undefined;
  readonly reserved: Uint8Array;
  readonly shrubDensity: number;
}

function skipPlacement(random: RandomSource): void {
  for (let draw = 0; draw < DRAWS_PER_PLACEMENT; draw += 1) {
    random.next();
  }
}

export function plantHeight(species: number, random: RandomSource, heightScale: number): number {
  const [shortest, tallest] = plantSpeciesDefinition(species).heightRange;

  return random.between(shortest, tallest) * heightScale;
}

function blendedBiome(terrain: TerrainData, grid: WorldGrid, cell: number, seed: number): number {
  const column = grid.columnOf(cell);
  const row = grid.rowOf(cell);
  const reach = BIOME_BLEND_CELLS * 2 + 1;

  const neighborColumn = column + Math.floor(hashToUnit(column, row, seed) * reach) - BIOME_BLEND_CELLS;
  const neighborRow = row + Math.floor(hashToUnit(row, column, seed + 1) * reach) - BIOME_BLEND_CELLS;

  if (!grid.contains(neighborColumn, neighborRow)) {
    return terrain.biome[cell];
  }

  const neighbor = grid.index(neighborColumn, neighborRow);

  if (isWaterCell(terrain, neighbor)) {
    return terrain.biome[cell];
  }

  return terrain.biome[neighbor];
}

function plantableBiome(terrain: TerrainData, grid: WorldGrid, cell: number, seed: number): BiomeIndex | null {
  if (touchesWaterCell(terrain, grid, cell) || !isOnIsland(terrain.coastDistance, cell)) {
    return null;
  }

  const biome = blendedBiome(terrain, grid, cell, seed);

  return isBiomeIndex(biome) ? biome : null;
}

export function clearingAt(terrain: TerrainData, cell: number): number {
  return 0.45 + 0.9 * (0.5 + 0.5 * terrain.variation[cell]);
}

export function plantingChance(rule: PlantingRule, clearing: number, holdsTrees: boolean): number {
  if (!holdsTrees && isTreeSpecies(rule.species)) {
    return 0;
  }

  return rule.chancePerCell * clearing;
}

function sow(rule: PlantingRule, random: RandomSource, grid: WorldGrid, cell: number): PlantPlacement {
  return {
    bornDay: INITIAL_PLANT_DAY,
    height: plantHeight(rule.species, random, rule.heightScale),
    rotation: random.next() * FULL_TURN,
    seed: random.next(),
    species: rule.species,
    x: grid.cellCenterX(cell) + random.between(-0.42, 0.42) * grid.cellSize,
    z: grid.cellCenterZ(cell) + random.between(-0.42, 0.42) * grid.cellSize,
  };
}

function plantWildBerries(
  store: VegetationStore,
  grid: WorldGrid,
  terrain: TerrainData,
  seed: number,
  { reserved, shrubDensity }: PlantingOptions
): void {
  const berries = createRandom(seed * 3 + 3);

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (reserved[cell] !== 0) {
      continue;
    }

    const biome = plantableBiome(terrain, grid, cell, seed);

    if (biome === null) {
      continue;
    }

    const clearing = clearingAt(terrain, cell);

    for (const rule of WILD_BERRY_RULES[biome]) {
      if (!berries.chance(rule.chancePerCell * clearing)) {
        continue;
      }

      const plant = sow(rule, berries, grid, cell);

      if (hasRoomToGrow(terrain, grid, plant.x, plant.z, plant.species, shrubDensity)) {
        store.add(plant);
      }
    }
  }
}

export function plantInitialVegetation(
  store: VegetationStore,
  grid: WorldGrid,
  terrain: TerrainData,
  seed: number,
  options: PlantingOptions = { reserved: new Uint8Array(grid.cellCount), shrubDensity: 1 }
): void {
  const { legacy, reserved, shrubDensity } = options;
  const random = createRandom(seed * 3 + 1);

  function retirePlacement(rule: number, biome: BiomeIndex, cell: number): void {
    if (!random.chance(rule)) {
      return;
    }

    if (legacy === undefined) {
      skipPlacement(random);
    } else {
      legacy.recordBoulder(random, biome, cell, store.count);
    }
  }

  function plantWhereRoom(plant: PlantPlacement, cell: number): void {
    if (reserved[cell] !== 0 || !hasRoomToGrow(terrain, grid, plant.x, plant.z, plant.species, shrubDensity)) {
      return;
    }

    if (!(isTreeSpecies(plant.species) && store.hasTreeWithin(plant.x, plant.z, TREE_SPACING))) {
      store.add(plant);
    }
  }

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    const biome = plantableBiome(terrain, grid, cell, seed);

    if (biome === null) {
      continue;
    }

    const { holdsTrees } = groundDefinition(terrain.ground[cell]);

    const temperature = terrain.baseTemperature[cell];
    const clearing = clearingAt(terrain, cell);

    for (const rule of PLANTING_SLOTS[biome]) {
      if (typeof rule === "number") {
        retirePlacement(rule, biome, cell);

        continue;
      }

      if (canGrowAt(rule, temperature) && random.chance(plantingChance(rule, clearing, holdsTrees))) {
        plantWhereRoom(sow(rule, random, grid, cell), cell);
      }
    }

    legacy?.recordSandstone(biome, cell, store.count);
  }

  plantWildBerries(store, grid, terrain, seed, options);
}
