import { describe, expect, it } from "vitest";
import { Ground } from "../../content/grounds.ts";
import { PlantSpecies } from "../../content/plants.ts";
import { PlantState } from "../../world/vegetation-store.ts";
import { Simulation } from "../simulation.ts";
import { createPowerSimulation } from "../testing/test-powers.ts";
import { createValleySimulation, snapshotOf } from "../testing/test-simulation.ts";
import { createTestGeneratedWorld, floodCells, plantInCell } from "../testing/test-world.ts";

describe("black-hole destruction", () => {
  it("uproots a forest and its settlement in stages even at the former minimum gravity setting", () => {
    const simulation = createPowerSimulation();
    const { world } = simulation;
    const { grid, vegetation } = world;
    const center = grid.cellAt(5, 5);
    const inner = plantInCell(world, center, PlantSpecies.Oak);
    const middle = plantInCell(world, grid.cellAt(125, 5), PlantSpecies.Oak);
    const edge = plantInCell(world, grid.cellAt(235, 5), PlantSpecies.Oak);
    const outside = plantInCell(world, grid.cellAt(265, 5), PlantSpecies.Oak);
    const hut = simulation.buildings.add({ kind: "tent", rotation: 0, tribeId: 0, x: 165, z: 5 }, simulation.random);
    const before = world.terrain.height[center];
    const heights = [before];
    const middleHeights = [before];

    simulation.usePower("black-hole", 5, 5, { duration: 5, radius: 5 });

    expect(vegetation.state[inner]).toBe(PlantState.Removed);
    expect(world.terrain.ground[center]).toBe(Ground.Rock);
    expect(simulation.buildings.all).toContain(hut);

    for (let tick = 1; tick <= 50; tick += 1) {
      simulation.runTicks(1);
      heights.push(world.terrain.height[center]);

      middleHeights.push(world.heightAt(125, 5));
    }

    const totalDrop = before - heights[50];
    const drops = heights.slice(1).map((height, index) => {
      return heights[index] - height;
    });

    expect(middleHeights[5]).toBe(before);
    expect(middleHeights[30]).not.toBe(before);
    expect(totalDrop).toBeGreaterThan(180);
    expect(Math.min(...drops)).toBeGreaterThan(0);
    expect(Math.max(...drops)).toBeLessThan(totalDrop * 0.05);
    expect(drops[49]).toBeLessThan(totalDrop * 0.005);
    expect(vegetation.state[middle]).toBe(PlantState.Removed);
    expect(simulation.buildings.all).not.toContain(hut);
    expect(vegetation.state[edge]).toBe(PlantState.Fallen);
    expect(Math.sin(vegetation.rotation[edge])).toBeCloseTo(-1);
    expect(vegetation.isAlive(outside)).toBe(true);
    expect(world.terrain.height[grid.cellAt(265, 5)]).toBe(before);
  });

  it("pulls a distant inhabitant and shatters a settlement near the edge of the default footprint", () => {
    const simulation = createPowerSimulation();
    const { world } = simulation;
    const x = -285;
    const z = 5;

    simulation.usePower("tribe", -5, 5, { people: 3 });
    const [near, beyond] = simulation.society.people;

    near.mover.x = x + 730;
    near.mover.z = z;
    beyond.mover.x = x + 760;
    beyond.mover.z = z;
    const hut = simulation.buildings.add({ kind: "tent", rotation: 0, tribeId: 0, x: x + 650, z }, simulation.random);
    const before = world.terrain.height.slice();

    simulation.usePower("black-hole", x, z, { duration: 5 });

    const opening = simulation.advance(0).effects.find((effect) => {
      return effect.kind === "black-hole";
    });

    expect(opening?.radius).toBe(750);
    simulation.runTicks(30);
    expect(near.causeOfDeath).toBe("gravity");
    expect(beyond.causeOfDeath).toBeNull();
    simulation.runTicks(21);
    expect(simulation.buildings.all).not.toContain(hut);

    const north = world.grid.cellAt(x, z + 420);
    const south = world.grid.cellAt(x, z - 420);
    const untouched = world.grid.cellAt(x + 760, z);

    expect(Math.abs(world.terrain.height[north] - world.terrain.height[south])).toBeGreaterThan(10);
    expect(world.terrain.height[untouched]).toBe(before[untouched]);
    expect(
      world.terrain.height.some((height, cell) => {
        return height > before[cell] + 10;
      })
    ).toBe(true);
  });

  it("keeps a coastal collapse on the island and the protected map rim intact at maximum radius", () => {
    const simulation = createPowerSimulation();
    const { world } = simulation;
    const { grid } = world;
    const before = world.terrain.height.slice();

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      world.terrain.coastDistance[cell] = 100 - grid.cellCenterX(cell);
    }

    simulation.usePower("black-hole", 95, 5, { duration: 5, radius: 1400 });
    simulation.runTicks(51);

    expect(world.heightAt(85, 5)).toBeLessThan(75);
    expect(world.heightAt(85, 5)).toBeGreaterThanOrEqual(32.5);

    const protectedHeightChanged = world.terrain.height.some((height, cell) => {
      const isEditable = world.isOnIsland(cell) && grid.isInside(grid.cellCenterX(cell), grid.cellCenterZ(cell), 20);

      return !isEditable && height !== before[cell];
    });

    expect(protectedHeightChanged).toBe(false);
  });

  it("restores two overlapping wells and settles their shared basin after the last collapse", () => {
    const original = createPowerSimulation();
    const loaded = createPowerSimulation();

    original.usePower("black-hole", 5, 5, { duration: 5, radius: 240 });
    original.usePower("black-hole", 125, 5, { duration: 6, radius: 240 });
    for (let frame = 0; frame < 32; frame += 1) {
      original.advance(0.1);
    }
    const snapshot = snapshotOf(original);

    expect(original.world.heightAt(5, 5)).toBeLessThan(0);
    expect(snapshot.blackHoles).toHaveLength(2);
    loaded.restore(snapshot);
    original.runTicks(20);
    loaded.runTicks(20);

    expect(snapshotOf(loaded).blackHoles).toHaveLength(1);
    expect(loaded.waterRecomputation.hasUnobservedHeightEdit).toBe(false);
    expect(loaded.world.terrain.height).toEqual(original.world.terrain.height);

    original.runTicks(10);
    loaded.runTicks(10);
    expect(loaded.waterRecomputation.hasUnobservedHeightEdit).toBe(true);
    expect(loaded.world.terrain.height).toEqual(original.world.terrain.height);
    expect(loaded.world.terrain.ground).toEqual(original.world.terrain.ground);

    loaded.execute({ isPaused: true, type: "setPaused" });
    for (let frame = 0; frame < 80; frame += 1) {
      loaded.advance(0.1);
    }

    const settled = snapshotOf(loaded);
    const reopened = createPowerSimulation();
    reopened.restore(settled);

    expect(settled.blackHoles).toEqual([]);
    expect(reopened.world.heightAt(5, 5)).toBeLessThan(-80);
    expect(reopened.world.terrain.height).toEqual(loaded.world.terrain.height);
  });

  it("fills a basin dug elsewhere with the island paused and a well still open", () => {
    const simulation = createValleySimulation();
    const { world } = simulation;

    simulation.usePower("black-hole", 300, 300, { duration: 5, radius: 240 });
    simulation.runTicks(5);
    simulation.execute({ isPaused: true, type: "setPaused" });
    expect(world.water.lakes).toHaveLength(0);

    simulation.beginStroke("lower", 5, -200, { radius: 100, strength: 100 });
    for (let frame = 0; frame < 20; frame += 1) {
      simulation.advance(0.1);
    }
    simulation.endStroke();
    for (let frame = 0; frame < 80; frame += 1) {
      simulation.advance(0.1);
    }

    const cell = world.grid.cellAt(5, -200);
    const snapshot = snapshotOf(simulation);

    expect(world.terrain.waterSurface[cell] - world.terrain.height[cell]).toBeGreaterThan(20);
    expect(world.water.lakes).toHaveLength(1);
    expect(simulation.tick).toBe(5);
    expect(snapshot.blackHoles).toHaveLength(1);
  });

  it("resumes an older fractured basin from the height already present in the save", () => {
    const fresh = createPowerSimulation();
    const legacy = createPowerSimulation();
    const loaded = createPowerSimulation();
    const cell = fresh.world.grid.cellAt(5, 5);
    const radius = 240;
    const depth = (radius * 1.05) / (1 + radius / 1250);
    const fractured = 300 - 0.36 * depth;

    fresh.world.setHeight(cell, 300);
    fresh.usePower("black-hole", 5, 5, { duration: 5, radius });
    fresh.runTicks(51);

    legacy.world.setHeight(cell, fractured);
    const snapshot = snapshotOf(legacy);

    snapshot.blackHoles = [
      {
        effect: { durationSeconds: 5, kind: "black-hole", radius, surfaceY: 300, x: 5, z: 5 },
        hasFractured: true,
        strippedShare: 1,
        remaining: 2,
      },
    ];
    loaded.restore(snapshot);

    expect(loaded.world.heightAt(5, 5)).toBeCloseTo(fractured);
    loaded.runTicks(10);
    const halfway = loaded.world.heightAt(5, 5);
    const resumed = createPowerSimulation();

    expect(halfway).toBeLessThan(fractured);
    expect(halfway).toBeGreaterThan(fresh.world.heightAt(5, 5));
    resumed.restore(snapshotOf(loaded));
    resumed.runTicks(11);

    expect(resumed.world.heightAt(5, 5)).toBeCloseTo(fresh.world.heightAt(5, 5), 3);
  });

  it("emits the real swallowed wood and roof from their ground positions and restores a partial wave", () => {
    const simulation = new Simulation(createTestGeneratedWorld({}));
    const { world } = simulation;
    const cell = world.grid.cellAt(5, 5);
    const pine = plantInCell(world, cell, PlantSpecies.Pine);
    const monument = plantInCell(world, world.grid.cellAt(15, 5), PlantSpecies.Menhir);
    const hut = simulation.buildings.add({ kind: "tent", rotation: 0.4, tribeId: 0, x: -5, z: 5 }, simulation.random);

    world.vegetation.burn(pine, 0);
    simulation.usePower("black-hole", 5, 5, { duration: 6, radius: 100 });

    const { effects } = simulation.advance(0);
    const wave = effects.find((effect) => {
      return effect.kind === "black-hole-inflow";
    });

    expect(wave?.sources.length).toBeLessThanOrEqual(32);
    expect(wave?.sources).toContainEqual(expect.objectContaining({ material: "wood", size: 20, x: 5, y: 100, z: 5 }));
    expect(wave?.sources).toContainEqual(
      expect.objectContaining({ material: "roof", rotation: hut.rotation, x: -5, y: 100, z: 5 })
    );
    expect(wave?.sources).not.toContainEqual(
      expect.objectContaining({ size: world.vegetation.height[monument], x: 15, z: 5 })
    );
    expect(world.vegetation.state[monument]).toBe(PlantState.Alive);

    simulation.runTicks(3);
    const loaded = new Simulation(createTestGeneratedWorld({}));
    loaded.restore(snapshotOf(simulation));
    const resumed = loaded.initialWorld().frame.effects;
    expect(resumed).toContainEqual({ ...wave, elapsedSeconds: expect.closeTo(0.3, 6) });

    loaded.usePower("black-hole", 5, 5, { duration: 5, radius: 100 });
    const second = loaded.advance(0).effects.find((effect) => {
      return effect.kind === "black-hole";
    });
    expect(second?.wellId).toBeDefined();
    expect(second?.wellId).not.toBe(wave?.wellId);
    loaded.runTicks(61);

    const collapses = loaded.advance(0).effects.filter((effect) => {
      return effect.kind === "black-hole-collapse";
    });
    expect(collapses).toEqual([
      { kind: "black-hole-collapse", wellId: second?.wellId },
      { kind: "black-hole-collapse", wellId: wave?.wellId },
    ]);
  });

  it("opens the same next hole after saving an empty sky as it does in continuous play", () => {
    const original = createPowerSimulation();
    const loaded = createPowerSimulation();

    original.usePower("black-hole", 5, 5, { duration: 5, radius: 100 });
    original.runTicks(51);
    original.execute({ isPaused: true, type: "setPaused" });
    original.advance(0);

    for (let frame = 0; frame < 70; frame += 1) {
      original.advance(0.1);
    }

    const snapshot = snapshotOf(original);

    expect(snapshot.blackHoles).toEqual([]);
    loaded.restore(snapshot);
    original.usePower("black-hole", 25, 5, { duration: 5, radius: 100 });
    loaded.usePower("black-hole", 25, 5, { duration: 5, radius: 100 });

    expect(loaded.advance(0).effects).toEqual(original.advance(0).effects);
  });

  it.each([
    { lakeRadius: 1, waterSamples: 1 },
    { lakeRadius: 120, waterSamples: 8 },
  ])("lifts water from the surface of a $lakeRadius m lake and wood from its bed", ({ lakeRadius, waterSamples }) => {
    const simulation = new Simulation(createTestGeneratedWorld({}));
    const { world } = simulation;
    const cell = world.grid.cellAt(5, 5);

    floodCells(world, world.grid.cellsInRadius(5, 5, lakeRadius), 12);
    plantInCell(world, cell, PlantSpecies.DeadTree);
    simulation.usePower("black-hole", 5, 5, { duration: 5, radius: 240 });

    const wave = simulation.advance(0).effects.find((effect) => {
      return effect.kind === "black-hole-inflow";
    });
    const water = wave?.sources.filter((source) => {
      return source.material === "water" && source.y === 112;
    });

    expect(water).toHaveLength(waterSamples);
    expect(wave?.sources).toContainEqual(expect.objectContaining({ material: "wood", x: 5, y: 100, z: 5 }));
  });

  it("captures animals across water and leaves no carcass", () => {
    const simulation = createPowerSimulation();
    const { world } = simulation;

    simulation.usePower("deer", 0, 0, { herdSize: 2 });

    const [animal] = simulation.fauna.animals;

    animal.mover.x = 15;
    animal.mover.z = 5;
    floodCells(world, [world.grid.cellAt(25, 5), world.grid.cellAt(35, 5)], 4);
    simulation.usePower("black-hole", 75, 5, { duration: 5, radius: 110 });
    simulation.runTicks(20);

    expect(animal.causeOfDeath).toBe("gravity");
    expect(simulation.fauna.animals).not.toContain(animal);
  });

  it("remembers captured inhabitants through a save and reports the loss once", () => {
    const original = createPowerSimulation();

    original.usePower("tribe", 0, 0, { people: 8 });

    const [first] = original.society.people;
    const { x, z } = first.mover;

    for (const person of original.society.people) {
      person.mover.x = x;
      person.mover.z = z;
    }

    original.usePower("black-hole", x, z, { duration: 5, radius: 100 });
    original.runTicks(2);

    const snapshot = snapshotOf(original);
    const loaded = createPowerSimulation();

    loaded.restore(snapshot);
    loaded.runTicks(50);

    const notices = loaded.advance(0).chronicle.map((entry) => {
      return entry.text;
    });

    expect(
      notices.filter((text) => {
        return text.includes("black hole");
      })
    ).toEqual(["The black hole swallowed 8 people and left a hollow in the island"]);
  });

  it("collapses a well from a 0.12 save with no capture count", () => {
    const original = createPowerSimulation();
    const hut = original.buildings.add({ kind: "tent", rotation: 0, tribeId: 0, x: 85, z: 5 }, original.random);
    const snapshot = snapshotOf(original);
    const loaded = createPowerSimulation();

    snapshot.blackHoles = [
      { effect: { durationSeconds: 5, kind: "black-hole", radius: 100, surfaceY: 100, x: 5, z: 5 }, remaining: 0.4 },
    ];
    loaded.restore(snapshot);
    const legacy = loaded.initialWorld().frame.effects.find((effect) => {
      return effect.kind === "black-hole";
    });

    loaded.usePower("black-hole", 155, 155, { duration: 5, radius: 20 });
    const fresh = loaded.advance(0).effects.find((effect) => {
      return effect.kind === "black-hole";
    });

    expect(legacy?.wellId).toBeDefined();
    expect(legacy?.radius).toBe(100);
    expect(loaded.buildings.find(hut.id)).not.toBeNull();
    expect(fresh?.wellId).toBeDefined();
    expect(fresh?.wellId).not.toBe(legacy?.wellId);
    loaded.runTicks(5);

    expect(loaded.world.heightAt(5, 5)).toBeLessThan(75);
    expect(loaded.buildings.find(hut.id)).toBeNull();
    expect(loaded.advance(0).chronicle).toContainEqual(
      expect.objectContaining({ text: "The black hole collapsed, leaving a hollow in the island" })
    );
  });
});
