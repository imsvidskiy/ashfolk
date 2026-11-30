import { WOODED_BIOMES } from "../content/biomes.ts";
import { Ground } from "../content/grounds.ts";
import { lerp, smoothstep } from "../shared/math.ts";
import { createNoiseSampler, type NoiseSampler } from "../shared/noise.ts";
import { createRandom } from "../shared/random.ts";
import type { TerrainData } from "../world/terrain-data.ts";
import { isWaterCell } from "../world/terrain-sampling.ts";
import type { WorldGrid } from "../world/world-grid.ts";
import { distancesFromCells } from "./cell-distances.ts";

const GLADE_SPAN = 640;
const GLADE_OPEN = -0.55;
const GLADE_WOODED = -0.27;
const STAND_SPAN = 170;
const SPARSE_STAND = -0.3;
const DENSE_STAND = 0.12;
const SPARSEST_STAND = 0.5;
const DENSEST_STAND = 0.9;
const BANK_SPAN = 420;
const NARROWEST_BANK = 20;
const WIDEST_BANK = 80;
const OPEN_BANK_SHARE = 0.35;
const MEADOW_WOODLAND = 0.3;

function standDensity(noise: NoiseSampler, x: number, z: number, waterDistance: number): number {
  const glade = smoothstep(GLADE_OPEN, GLADE_WOODED, noise.fractal(x / GLADE_SPAN, z / GLADE_SPAN, { octaves: 3 }));

  const stand = lerp(
    SPARSEST_STAND,
    DENSEST_STAND,
    smoothstep(SPARSE_STAND, DENSE_STAND, noise.fractal(x / STAND_SPAN + 37.1, z / STAND_SPAN - 11.7, { octaves: 2 }))
  );

  const bankWidth = lerp(
    NARROWEST_BANK,
    WIDEST_BANK,
    smoothstep(-0.3, 0.3, noise.fractal(x / BANK_SPAN - 21.3, z / BANK_SPAN + 54.9, { octaves: 2 }))
  );

  const bank = smoothstep(bankWidth * OPEN_BANK_SHARE, bankWidth, waterDistance);

  return glade * stand * bank;
}

export function openWoodland(terrain: TerrainData, grid: WorldGrid, seed: number): void {
  const noise = createNoiseSampler(createRandom(seed * 41 + 13));
  const distances = distancesFromCells(grid, (cell) => {
    return isWaterCell(terrain, cell);
  });

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    if (!WOODED_BIOMES.has(terrain.biome[cell])) {
      continue;
    }

    const density = standDensity(noise, grid.cellCenterX(cell), grid.cellCenterZ(cell), distances[cell]);

    terrain.woodland[cell] = density;

    if (density < MEADOW_WOODLAND && terrain.ground[cell] === Ground.Forest) {
      terrain.ground[cell] = Ground.Meadow;
    }
  }
}
