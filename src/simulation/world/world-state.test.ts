import { describe, expect, it } from "vitest";
import { Ground, groundDefinition } from "../../content/grounds.ts";
import { PlantSpecies, plantSpeciesDefinition } from "../../content/plants.ts";
import { deckHeightAt } from "../../world/crossings.ts";
import { NO_PLANT } from "../../world/vegetation-store.ts";
import type { Spring } from "../../world/water.ts";
import { WorldGrid } from "../../world/world-grid.ts";
import {
  centerCell,
  createTestWorld,
  floodCells,
  floodStrip,
  footbridgeAcross,
  monumentAround,
  plantInCell,
} from "../testing/test-world.ts";
import {
  CROP_GROWTH_STEP,
  CROSSING_GROUND,
  MONUMENT_GROUND,
  NO_BUILDING,
  SPRING_GROUND,
  TRODDEN_LEVELS,
} from "./world-state.ts";

const STEP_FRACTION = 0.4;

function caveAt(grid: WorldGrid, cell: number): Spring {
  return {
    cells: [cell],
    directionX: 0,
    directionZ: 1,
    kind: "cave",
    level: 100,
    radius: 4,
    river: 0,
    seed: 0.5,
    x: grid.cellCenterX(cell),
    z: grid.cellCenterZ(cell),
  };
}

describe("world state", () => {
  it("knows where the water is and how deep it is", () => {
    const world = createTestWorld();

    const cell = centerCell(world);

    floodCells(world, [cell], 3);

    expect(world.isWater(cell)).toBe(true);
    expect(world.waterDepth(cell)).toBeCloseTo(3);
    expect(world.surfaceAt(5, 5)).toBeCloseTo(103);
    expect(world.isWalkable(cell)).toBe(false);
  });

  it("plants nothing within a few metres of the coast", () => {
    const world = createTestWorld();

    const cell = centerCell(world);
    const x = world.grid.cellCenterX(cell);
    const z = world.grid.cellCenterZ(cell);
    const placement = { bornDay: 0, height: 8, rotation: 0, seed: 0.5, species: PlantSpecies.Spruce, x, z };

    expect(world.plant(placement)).toBeGreaterThanOrEqual(0);

    world.terrain.coastDistance.fill(3);

    expect(world.plant(placement)).toBe(NO_PLANT);
  });

  it("keeps everything beyond the coast off the island", () => {
    const world = createTestWorld();

    const cell = centerCell(world);

    expect(world.isOnIsland(cell)).toBe(true);
    expect(world.isWalkable(cell)).toBe(true);

    world.terrain.coastDistance[cell] = -5;

    expect(world.isOnIsland(cell)).toBe(false);
    expect(world.isWalkable(cell)).toBe(false);
  });

  it("cools raised land as generation cools high ground, summit chill included", () => {
    const world = createTestWorld();

    const cell = centerCell(world);

    world.setHeight(cell, 1200);

    expect(world.terrain.baseTemperature[cell]).toBeCloseTo(15 - 0.0095 * 1100 - 5.5, 4);

    world.setHeight(cell, 100);

    expect(world.terrain.baseTemperature[cell]).toBeCloseTo(15, 4);
  });

  it("resets ground fuel when the ground changes", () => {
    const world = createTestWorld();

    const cell = centerCell(world);

    world.setGround(cell, Ground.Steppe);

    expect(world.fields.fuel[cell]).toBeCloseTo(groundDefinition(Ground.Steppe).fuel);
    expect(world.groundChanges.takeRuns()).toEqual([{ firstRow: world.grid.rowOf(cell), rowCount: 1 }]);
  });

  it("redraws the ground once small changes of trodden earth or a crop add up to a visible step", () => {
    const world = createTestWorld();

    const cell = centerCell(world);
    const changedRow = [{ firstRow: world.grid.rowOf(cell), rowCount: 1 }];
    const troddenStep = 1 / TRODDEN_LEVELS;

    world.setTrodden(cell, troddenStep * STEP_FRACTION);

    expect(world.groundChanges.takeRuns()).toEqual([]);

    world.setTrodden(cell, troddenStep * STEP_FRACTION * 2);
    world.setTrodden(cell, troddenStep * STEP_FRACTION * 3);

    expect(world.groundChanges.takeRuns()).toEqual(changedRow);

    world.setCrop(cell, CROP_GROWTH_STEP * STEP_FRACTION);

    expect(world.groundChanges.takeRuns()).toEqual([]);

    world.setCrop(cell, CROP_GROWTH_STEP * STEP_FRACTION * 2);
    world.setCrop(cell, CROP_GROWTH_STEP * STEP_FRACTION * 3);

    expect(world.groundChanges.takeRuns()).toEqual(changedRow);
  });

  it("tracks canopy fuel as trees are planted and removed", () => {
    const world = createTestWorld();

    const cell = centerCell(world);
    const tree = plantInCell(world, cell, PlantSpecies.Oak);

    expect(world.canopyFuel[cell]).toBeCloseTo(plantSpeciesDefinition(PlantSpecies.Oak).canopyFuel);

    world.removePlant(tree);

    expect(world.canopyFuel[cell]).toBe(0);
    expect(world.initialCanopyFuel[cell]).toBe(0);
  });

  it("keeps the starting canopy fuel while a cell burns", () => {
    const world = createTestWorld();

    const cell = centerCell(world);
    const tree = plantInCell(world, cell, PlantSpecies.Spruce);

    world.fields.fire[cell] = 0.5;
    world.removePlant(tree);

    expect(world.initialCanopyFuel[cell]).toBeCloseTo(plantSpeciesDefinition(PlantSpecies.Spruce).canopyFuel);
  });

  it("keeps walkers, builders and new plants off monument ground", () => {
    const grid = new WorldGrid({ cellSize: 10, cellsPerSide: 64 });
    const world = createTestWorld({ monuments: [monumentAround(grid, 0, 0, 15)] });

    const ruin = centerCell(world);
    const open = world.grid.cellAt(200, 0);

    expect(world.occupancy[ruin]).toBe(MONUMENT_GROUND);
    expect(world.isObstructed(ruin)).toBe(true);
    expect(world.isWalkable(ruin)).toBe(false);
    expect(world.canPlace(ruin, 1)).toBe(false);
    expect(world.isObstructed(open)).toBe(false);
    expect(world.isWalkable(open)).toBe(true);
    expect(world.canPlace(open, 1)).toBe(true);
  });

  it("keeps builders, walkers and plants off the ground of a spring and moves it with the water", () => {
    const world = createTestWorld();

    const first = centerCell(world);
    const second = world.grid.cellAt(200, 0);
    const tree = plantInCell(world, second, PlantSpecies.Oak);

    world.replaceWater({ ...world.water, springs: [caveAt(world.grid, first)] }, []);

    expect(world.occupancy[first]).toBe(SPRING_GROUND);
    expect(world.isObstructed(first)).toBe(true);
    expect(world.canPlace(first, 1)).toBe(false);
    expect(world.canGrowWild(first, PlantSpecies.Oak)).toBe(false);
    expect(world.vegetation.isAlive(tree)).toBe(true);

    world.replaceWater({ ...world.water, springs: [caveAt(world.grid, second)] }, []);

    expect(world.occupancy[first]).toBe(NO_BUILDING);
    expect(world.canPlace(first, 1)).toBe(true);
    expect(world.occupancy[second]).toBe(SPRING_GROUND);
    expect(world.vegetation.isAlive(tree)).toBe(false);
  });

  it("preserves monument stones when clearing plants", () => {
    const world = createTestWorld();

    const cell = centerCell(world);
    const menhir = plantInCell(world, cell, PlantSpecies.Menhir);
    const tree = plantInCell(world, cell, PlantSpecies.Oak);

    world.clearPlants(cell);

    expect(world.vegetation.isAlive(menhir)).toBe(true);
    expect(world.vegetation.isAlive(tree)).toBe(false);
  });

  it("keeps buildings and fields off the banks a crossing lands on but lets walkers over them", () => {
    const footbridge = footbridgeAcross(-24, 24, 0);
    const world = createTestWorld({ crossings: [footbridge] });

    floodStrip(world, 20, 1.5);

    const bank = world.grid.cellAt(-24, 0);

    expect(world.occupancy[bank]).toBe(CROSSING_GROUND);
    expect(world.canPlace(bank, 1)).toBe(false);
    expect(world.isWalkable(bank)).toBe(true);
    expect(world.crossingAt(0, 0.5)).toBe(footbridge);
    expect(world.crossingAt(0, 3)).toBeNull();

    world.replaceWater(world.water, []);

    expect(world.occupancy[bank]).toBe(NO_BUILDING);
    expect(world.crossingAt(0, 0.5)).toBeNull();
  });

  it.each([{ kind: "ford" }, { endDeck: 48, kind: "log", startDeck: 46 }] as const)(
    "refits a saved $kind as a footbridge at the saved banks and water level",
    (legacy) => {
      const bridge = footbridgeAcross(-24, 24, 0);
      const world = createTestWorld({ crossings: [bridge] });
      floodStrip(world, 20, 1.5);

      const snapshot = world.snapshot();
      snapshot.crossings = [{ endX: 24, endZ: 0, id: 3, ...legacy, seed: 0.73, startX: -24, startZ: 0 }];
      const loaded = createTestWorld({ crossings: [bridge] });
      loaded.restore(snapshot);

      expect(loaded.occupancy[loaded.grid.cellAt(0, 0)]).toBe(NO_BUILDING);
      expect(loaded.occupancy[loaded.grid.cellAt(24, 0)]).toBe(CROSSING_GROUND);
      const [refitted] = loaded.crossings;

      expect(loaded.crossingAt(0, 0)).toBe(refitted);
      expect(refitted).toMatchObject({
        ...bridge,
        endExtension: expect.any(Number),
        id: 3,
        seed: 0.73,
        spanDeck: expect.any(Number),
        startExtension: expect.any(Number),
      });
      for (let x = -19.5; x < 20; x += 0.5) {
        expect(deckHeightAt(refitted, x - refitted.startX)).toBeGreaterThan(
          loaded.terrain.waterSurface[loaded.grid.cellAt(x, 0)]
        );
      }
      expect(loaded.generationFingerprint).toBe(world.generationFingerprint);
      const resaved = loaded.snapshot();
      expect(resaved.crossings).toEqual(loaded.crossings);

      const reopened = createTestWorld({ crossings: [] });
      reopened.restore(resaved);
      expect(reopened.crossings).toEqual(loaded.crossings);
    }
  );

  it("keeps the fingerprint of the generated land after the land changes", () => {
    const world = createTestWorld();

    const fingerprint = world.generationFingerprint;

    world.setHeight(0, 900);

    expect(world.generationFingerprint).toBe(fingerprint);
  });
});
