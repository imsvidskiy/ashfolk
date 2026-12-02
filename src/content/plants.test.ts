import { describe, expect, it } from "vitest";
import { BIOMES, Biome } from "./biomes.ts";
import { BUILDINGS } from "./buildings.ts";
import { PIECE_FORMS } from "./monuments.ts";
import {
  isMonumentSpecies,
  isShrubSpecies,
  isTreeSpecies,
  PLANT_SPECIES,
  PLANTING_RULES,
  PlantSpecies,
  plantSpeciesDefinition,
  regrowingSpecies,
  woodlandShare,
} from "./plants.ts";

const STEEPEST_FOOTING = 1.05;

describe("plants", () => {
  it("looks up every species by its stable index and leaves retired indices unused", () => {
    for (const species of PLANT_SPECIES) {
      expect(plantSpeciesDefinition(species.index)).toBe(species);
    }

    expect(PLANT_SPECIES).toHaveLength(Object.keys(PlantSpecies).length);
    expect(() => {
      return plantSpeciesDefinition(8);
    }).toThrow(RangeError);
    expect(() => {
      return plantSpeciesDefinition(15);
    }).toThrow(RangeError);
  });

  it("plants every biome with exposed ground", () => {
    for (const biome of BIOMES) {
      const rules = PLANTING_RULES[biome.index];

      expect(rules.length > 0).toBe(biome.index !== Biome.Water && biome.index !== Biome.Glacier);
    }
  });

  it("regrows only living trees", () => {
    expect(regrowingSpecies(Biome.Forest, 10)).not.toContain(PlantSpecies.Bush);
    expect(regrowingSpecies(Biome.Forest, 10)).not.toContain(PlantSpecies.DeadTree);
    expect(regrowingSpecies(Biome.Desert, 20)).toEqual([PlantSpecies.Acacia, PlantSpecies.Palm]);
  });

  it("shapes every monument species as monument pieces", () => {
    const monuments = PLANT_SPECIES.filter((species) => {
      return isMonumentSpecies(species.index);
    }).map((species) => {
      return species.index;
    });

    expect(monuments).toEqual(Object.keys(PIECE_FORMS).map(Number));
  });

  it("asks trees for gentler ground than bushes and keeps everything off cliffs", () => {
    const trees = PLANT_SPECIES.filter((species) => {
      return isTreeSpecies(species.index);
    });
    const undergrowth = PLANT_SPECIES.filter((species) => {
      return isShrubSpecies(species.index);
    });
    const steepestTree = Math.max(
      ...trees.map((species) => {
        return species.steepestSlope;
      })
    );
    const gentlestUndergrowth = Math.min(
      ...undergrowth.map((species) => {
        return species.steepestSlope;
      })
    );

    expect(steepestTree).toBeLessThan(gentlestUndergrowth);

    for (const species of PLANT_SPECIES) {
      expect(species.steepestSlope, species.name).toBeGreaterThan(0.3);
      expect(species.steepestSlope, species.name).toBeLessThanOrEqual(STEEPEST_FOOTING);
    }

    for (const building of Object.values(BUILDINGS)) {
      expect(building.steepestSlope).toBeLessThan(steepestTree);
    }
  });

  it("thins trees with the woodland but keeps some undergrowth in clearings", () => {
    expect(woodlandShare(PlantSpecies.Oak, 0.2)).toBe(0.2);
    expect(woodlandShare(PlantSpecies.Bush, 0)).toBeGreaterThan(0);
    expect(woodlandShare(PlantSpecies.Bush, 0)).toBeLessThan(1);
  });

  it("thins wild shrubs and berries independently of trees and cacti", () => {
    for (const species of [PlantSpecies.Bush, PlantSpecies.DesertShrub, PlantSpecies.Blueberry]) {
      expect(woodlandShare(species, 0.4, 0.6)).toBeCloseTo(woodlandShare(species, 0.4) * 0.6);
    }

    for (const species of [PlantSpecies.Oak, PlantSpecies.Cactus]) {
      expect(woodlandShare(species, 0.4, 0.6)).toBe(woodlandShare(species, 0.4));
    }
  });

  it("keeps warm-weather trees out of cold places", () => {
    expect(regrowingSpecies(Biome.Beach, 15)).toContain(PlantSpecies.Palm);
    expect(regrowingSpecies(Biome.Beach, 5)).not.toContain(PlantSpecies.Palm);
    expect(regrowingSpecies(Biome.Steppe, 5)).not.toContain(PlantSpecies.Acacia);
  });
});
