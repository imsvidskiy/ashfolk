import { Biome, type BiomeIndex } from "../content/biomes.ts";
import { createRandom, type RandomSource } from "../shared/random.ts";
import { hasRoomFromCoast } from "../world/coast.ts";
import { canStandOn } from "../world/footing.ts";
import type { TerrainData } from "../world/terrain-data.ts";
import { PlantState } from "../world/vegetation-store.ts";
import type { WorldGrid } from "../world/world-grid.ts";

interface LegacyPlacement {
  readonly height: number;
  readonly index: number;
  readonly species: number;
  readonly state: number;
  readonly x: number;
  readonly z: number;
}

export class LegacyVegetation {
  readonly placements: LegacyPlacement[] = [];
  readonly #grid: WorldGrid;
  readonly #terrain: TerrainData;
  readonly #reserved: Uint8Array;
  readonly #sandstone: RandomSource;

  constructor(grid: WorldGrid, terrain: TerrainData, seed: number, reserved: Uint8Array) {
    this.#grid = grid;
    this.#terrain = terrain;
    this.#reserved = reserved;
    this.#sandstone = createRandom(seed * 3 + 2);
  }

  recordBoulder(random: RandomSource, biome: BiomeIndex, cell: number, count: number): void {
    const height = random.between(1.2, 4) * (biome === Biome.Mesa ? 1.2 : 1);

    this.#record(random, 8, height, 1, cell, count);
  }

  recordSandstone(biome: BiomeIndex, cell: number, count: number): void {
    if (biome !== Biome.Desert && biome !== Biome.Mesa) {
      return;
    }

    const chance = biome === Biome.Desert ? 0.005 : 0.025;

    if (this.#sandstone.chance(chance)) {
      const height = this.#sandstone.between(2, 4);

      this.#record(this.#sandstone, 15, height, 0.95, cell, count);
    }
  }

  #record(
    random: RandomSource,
    species: number,
    height: number,
    steepestSlope: number,
    cell: number,
    count: number
  ): void {
    const grid = this.#grid;

    random.next();
    random.next();

    const x = grid.cellCenterX(cell) + random.between(-0.42, 0.42) * grid.cellSize;
    const z = grid.cellCenterZ(cell) + random.between(-0.42, 0.42) * grid.cellSize;

    if (
      this.#reserved[cell] !== 0 ||
      !canStandOn(this.#terrain, grid, cell, steepestSlope) ||
      !hasRoomFromCoast(this.#terrain.coastDistance, grid, x, z)
    ) {
      return;
    }

    this.placements.push({
      height: Math.fround(height),
      index: count + this.placements.length,
      species,
      state: PlantState.Alive,
      x: Math.fround(x),
      z: Math.fround(z),
    });
  }
}
