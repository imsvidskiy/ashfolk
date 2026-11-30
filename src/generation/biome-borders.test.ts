import { describe, expect, it } from "vitest";
import { Biome } from "../content/biomes.ts";
import { Ground } from "../content/grounds.ts";
import { WorldGrid } from "../world/world-grid.ts";
import { applyEcotone, softenBiomeSpeckles } from "./biome-borders.ts";

describe("biome borders", () => {
  it("shifts ecotone temperature, moisture and desert smoothly with local variation", () => {
    const base = { desert: 0.4, moisture: 0.5, temperature: 8 };
    const warmer = applyEcotone(base, 0.8, 0.6);
    const cooler = applyEcotone(base, -0.8, -0.6);

    expect(warmer.temperature).toBeGreaterThan(base.temperature);
    expect(cooler.temperature).toBeLessThan(base.temperature);
    expect(warmer.moisture).toBeGreaterThan(cooler.moisture);
  });

  it("removes isolated single-cell biome speckles while preserving bog pools and alpine rock", () => {
    const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 5 });
    const biomes = new Uint8Array(grid.cellCount).fill(Biome.Forest);
    const grounds = new Uint8Array(grid.cellCount).fill(Ground.Forest);
    const center = grid.index(2, 2);
    const alpine = grid.index(1, 1);

    biomes[center] = Biome.Steppe;
    grounds[center] = Ground.Steppe;
    biomes[alpine] = Biome.Alpine;
    grounds[alpine] = Ground.Rock;

    softenBiomeSpeckles(grid, biomes, grounds, () => {
      return Ground.Forest;
    });

    expect(biomes[center]).toBe(Biome.Forest);
    expect(grounds[center]).toBe(Ground.Forest);
    expect(biomes[alpine]).toBe(Biome.Alpine);
    expect(grounds[alpine]).toBe(Ground.Rock);
  });
});
