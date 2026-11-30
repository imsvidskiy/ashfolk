import { describe, expect, it } from "vitest";
import { PlantSpecies } from "../content/plants.ts";
import { ignore } from "../shared/ignore.ts";
import { crossingBanks } from "../world/crossings.ts";
import { PlantState } from "../world/vegetation-store.ts";
import type { RiverPoint } from "../world/water.ts";
import { hasArrived, isStranded, moveAlong } from "./agents/movement.ts";
import {
  hasLandChanged,
  PLANT_SPECIES_NAMES,
  restoreSavedWorld,
  SAVE_VERSION,
  type SavedWorldState,
  savedWorldStateSchema,
  summarizeWorld,
} from "./saved-world.ts";
import { Simulation } from "./simulation.ts";
import { GENERATION_OPTIONS, GENERATION_SEED, generateSimulation, snapshotOf } from "./testing/test-simulation.ts";
import { createVegetatedWorld, floodStrip, footbridgeAcross } from "./testing/test-world.ts";

function savedState(simulation: Simulation): SavedWorldState {
  return {
    generationFingerprint: simulation.world.generationFingerprint,
    plantSpecies: PLANT_SPECIES_NAMES,
    request: { options: GENERATION_OPTIONS, seed: GENERATION_SEED },
    simulation: snapshotOf(simulation),
    summary: summarizeWorld(simulation),
    version: SAVE_VERSION,
  };
}

function warnsOnLoad(generated: Simulation, state: SavedWorldState): boolean {
  restoreSavedWorld(generated, state);

  return hasLandChanged(generated, state);
}

function otherIsland(): Simulation {
  return Simulation.generate(GENERATION_SEED + 1, GENERATION_OPTIONS, ignore);
}

function riverPointAt(simulation: Simulation, isOnWater: boolean): RiverPoint {
  const { grid, terrain } = simulation.world;

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    const isWet = simulation.world.isWater(cell) || terrain.riverStrength[cell] > 0;

    if (isWet === isOnWater) {
      return { depth: 1, flow: 1, surface: 0, width: 1, x: grid.cellCenterX(cell), z: grid.cellCenterZ(cell) };
    }
  }

  throw new Error("The test island has no such cell");
}

function warnsWithRiverPoints(wetPoints: number, dryPoints: number): boolean {
  const simulation = generateSimulation();
  const state = { ...savedState(simulation), generationFingerprint: null };

  const wet = riverPointAt(simulation, true);
  const dry = riverPointAt(simulation, false);
  const points = [...new Array<RiverPoint>(wetPoints).fill(wet), ...new Array<RiverPoint>(dryPoints).fill(dry)];

  simulation.world.water.rivers = [{ id: 0, points, reachesEdge: false }];

  return hasLandChanged(simulation, state);
}

describe("loading a saved river crossing", () => {
  it("takes an animal from the middle of a former log to the dry landing and keeps routes on existing bridges", () => {
    const bridge = footbridgeAcross(-21, 21, 0);
    const other = { ...footbridgeAcross(-25, 25, -100), id: 1 };
    function fresh(): Simulation {
      return new Simulation(createVegetatedWorld({ crossings: [bridge, other] }));
    }

    const original = fresh();
    original.fauna.spawnHerd("deer", -100, 30, 2, original.random);
    floodStrip(original.world, 20, 1.5);
    const snapshot = snapshotOf(original);
    snapshot.world.crossings = [
      { endDeck: 101, endX: 21, endZ: 0, id: 0, kind: "log", seed: 0.3, startDeck: 101, startX: -21, startZ: 0 },
      other,
    ];

    const [saved, unaffected] = snapshot.fauna.animals;
    const savedPath = [
      { x: 12, z: -100 },
      { x: 25, z: -100 },
      { x: 55, z: -100 },
    ];
    Object.assign(unaffected.mover, { goalX: 55, goalZ: -100, path: savedPath, pathIndex: 0, x: 2, z: -100 });

    const goal = { x: 90, z: 70 };
    Object.assign(saved.mover, {
      goalX: goal.x,
      goalZ: goal.z,
      path: [{ x: 21, z: 0 }, goal],
      pathIndex: 0,
      x: 0,
      z: 0,
    });

    const loaded = fresh();
    loaded.restore(snapshot);
    const [animal, neighbor] = loaded.fauna.animals;
    const [crossing] = loaded.world.crossings;
    const [, landing] = crossingBanks(crossing);
    expect(landing.x).toBeGreaterThan(21);
    expect(animal.mover.path).toContainEqual(landing);
    expect(saved.mover.path[0]).toEqual({ x: 21, z: 0 });
    expect(neighbor.mover.path).toEqual(savedPath);

    for (let step = 0; step < 1200 && !hasArrived(animal.mover); step += 1) {
      moveAlong(animal.mover, 0.1, 3, loaded.world, loaded.navigation);
      expect(isStranded(animal.mover, loaded.world)).toBe(false);
    }
    expect(hasArrived(animal.mover)).toBe(true);
    expect(Math.hypot(animal.mover.x - goal.x, animal.mover.z - goal.z)).toBeLessThanOrEqual(
      animal.mover.arrivalDistance
    );
  });
});

describe("loading old tribe inventories", () => {
  it("converts stored stone, deliveries and flint equipment to wood", () => {
    const original = generateSimulation();

    original.populate();

    const state = savedState(original);
    const { people, tribes } = state.simulation.society;
    const [person] = people;
    const [tribe] = tribes;

    const legacy = savedWorldStateSchema.parse({
      ...state,
      simulation: {
        ...state.simulation,
        society: {
          ...state.simulation.society,
          people: [
            {
              ...person,
              carrying: { amount: 5, item: "stone", resource: "stone" },
              weapon: { kind: "spear", material: "stone" },
            },
            ...people.slice(1),
          ],
          tribes: [
            {
              ...tribe,
              armory: "stone",
              lastScarcity: { ...tribe.lastScarcity, stone: 8 },
              stock: { ...tribe.stock, stone: 13 },
              tools: "stone",
            },
            ...tribes.slice(1),
          ],
        },
      },
    });
    const savedPerson = structuredClone(legacy.simulation.society.people[0]);
    const savedTribe = structuredClone(legacy.simulation.society.tribes[0]);
    const loaded = generateSimulation();

    restoreSavedWorld(loaded, legacy);

    expect(legacy.simulation.society.people[0]).toEqual(savedPerson);
    expect(legacy.simulation.society.tribes[0]).toEqual(savedTribe);

    const camp = loaded.society.findTribe(tribe.id);
    const carrier = loaded.society.findPerson(person.id);

    expect(camp?.stock).toEqual({ ...tribe.stock, wood: tribe.stock.wood + 13 });
    expect(camp?.lastScarcity).toEqual(tribe.lastScarcity);
    expect(camp?.tools).toBe("wood");
    expect(camp?.armory).toBe("wood");
    expect(carrier?.carrying).toEqual({ amount: 5, item: "wood", resource: "wood" });
    expect(carrier?.weapon).toEqual({ kind: "spear", material: "wood" });
  });

  it("converts loot in an active raid and lets the same save be loaded twice", () => {
    const original = generateSimulation();

    original.populate();

    const [attacker, defender] = original.society.tribes();

    attacker.stock.meat = 200;
    original.rivalry.campaigns.launch(attacker, defender, original.services);

    const state = savedState(original);
    const { rivalry } = state.simulation;
    const [raid] = rivalry.raids;
    const [raider, ...otherRaiders] = rivalry.raiders === undefined ? [] : rivalry.raiders;

    if (raider === undefined || raid === undefined) {
      throw new Error("Expected an active raid");
    }

    const legacy = savedWorldStateSchema.parse({
      ...state,
      simulation: {
        ...state.simulation,
        rivalry: {
          ...rivalry,
          raiders: [{ ...raider, loot: { ...raider.loot, stone: 3 } }, ...otherRaiders],
          raids: [{ ...raid, loot: { ...raid.loot, stone: 2 } }],
        },
      },
    });
    const savedRaids = structuredClone(legacy.simulation.rivalry);
    const savedPeople = structuredClone(legacy.simulation.society.people);
    const loaded = generateSimulation();

    for (let load = 0; load < 2; load += 1) {
      restoreSavedWorld(loaded, legacy);

      const restored = snapshotOf(loaded).rivalry;

      expect(restored.raids[0].loot).toEqual({ ...raid.loot, wood: raid.loot.wood + 2 });
      expect(restored.raiders?.[0].loot).toEqual({ ...raider.loot, wood: raider.loot.wood + 3 });
      expect(legacy.simulation.rivalry).toEqual(savedRaids);
      expect(legacy.simulation.society.people).toEqual(savedPeople);
    }
  });
});

describe("loading a world whose land grows differently now", () => {
  it("loads a save of the same generation without a warning", () => {
    expect(warnsOnLoad(generateSimulation(), savedState(generateSimulation()))).toBe(false);
  });

  it("warns when the saved fingerprint differs from the regenerated island", () => {
    const original = generateSimulation();
    const state = savedState(original);

    const changed = { ...state, generationFingerprint: original.world.generationFingerprint + 1 };

    expect(warnsOnLoad(generateSimulation(), changed)).toBe(true);
  });

  it("reads saves made before fingerprints and loads them without a warning when the rivers still fit", () => {
    const { generationFingerprint: _, ...older } = savedState(generateSimulation());

    const state = savedWorldStateSchema.parse(older);

    expect(state.generationFingerprint).toBeNull();
    expect(warnsOnLoad(generateSimulation(), state)).toBe(false);
  });

  it("warns about a save without a fingerprint when its rivers run over dry land", () => {
    const state = { ...savedState(generateSimulation()), generationFingerprint: null };

    expect(state.simulation.world.water.rivers.length).toBeGreaterThan(0);
    expect(warnsOnLoad(otherIsland(), state)).toBe(true);
  });

  it("does not judge a save without a fingerprint by fewer than 50 river points", () => {
    expect(warnsWithRiverPoints(0, 49)).toBe(false);
    expect(warnsWithRiverPoints(0, 50)).toBe(true);
  });

  it("warns about a save without a fingerprint when less than 90% of its river lies on water", () => {
    expect(warnsWithRiverPoints(90, 10)).toBe(false);
    expect(warnsWithRiverPoints(89, 11)).toBe(true);
  });
});

describe("saved worlds", () => {
  it("loads earlier version-one snapshots without active sky powers", () => {
    const state = savedState(generateSimulation());
    const {
      blackHoles: _blackHoles,
      fallingBombs: _fallingBombs,
      tornadoes: _tornadoes,
      ...simulation
    } = state.simulation;
    const legacy = savedWorldStateSchema.parse({ ...state, simulation });
    const loaded = generateSimulation();

    restoreSavedWorld(loaded, legacy);

    expect(loaded.initialWorld().frame.effects).toEqual([]);
    expect(loaded.snapshot()?.tick).toBe(state.simulation.tick);
  });

  it("keeps the remaining flight time of a bomb saved in 0.12.1", () => {
    const state = savedState(generateSimulation());
    const legacy = savedWorldStateSchema.parse({
      ...state,
      simulation: {
        ...state.simulation,
        fallingBombs: [{ dropId: 9, radius: 50, remainingTicks: 7, surfaceY: 30, x: 0, z: 0 }],
      },
    });
    const loaded = generateSimulation();

    restoreSavedWorld(loaded, legacy);
    expect(loaded.initialWorld().frame.effects).toMatchObject([
      { durationSeconds: expect.closeTo(2.8), elapsedSeconds: expect.closeTo(2.1), kind: "nuclear-fall" },
    ]);
    loaded.runTicks(6);
    expect(loaded.advance(0).effects).toEqual([]);
    loaded.step();
    expect(loaded.advance(0).effects).toContainEqual(expect.objectContaining({ dropId: 9, kind: "nuclear-cloud" }));
  });

  it("discards loose rock debris when restoring an active black hole", () => {
    const original = generateSimulation();

    original.usePower("black-hole", 0, 0, { duration: 6, radius: 100 });

    const state = savedState(original);
    const hole = state.simulation.blackHoles?.[0];
    const inflow = hole?.inflow;

    if (inflow === undefined || inflow.sources.length === 0) {
      throw new Error("Expected a black hole with debris");
    }

    const sources = [...inflow.sources, { ...inflow.sources[0], material: "rock" }];
    const legacy = savedWorldStateSchema.parse({
      ...state,
      simulation: { ...state.simulation, blackHoles: [{ ...hole, inflow: { ...inflow, sources } }] },
    });
    const loaded = generateSimulation();

    restoreSavedWorld(loaded, legacy);

    const restored = snapshotOf(loaded).blackHoles?.[0];
    expect(restored?.inflow?.sources).toEqual(inflow.sources);
    expect(restored?.strippedShare).toBe(hole?.strippedShare);
    expect(restored?.terrainDuration).toBe(hole?.terrainDuration);
  });

  it("finds each plant species by name when the list order changes", () => {
    const original = generateSimulation();
    const state = savedState(original);
    const savedNames = [...PLANT_SPECIES_NAMES].reverse();
    const { species } = state.simulation.world.vegetation;
    const lastIndex = PLANT_SPECIES_NAMES.length - 1;

    for (let plant = 0; plant < species.length; plant += 1) {
      species[plant] = lastIndex - species[plant];
    }

    const loaded = generateSimulation();

    restoreSavedWorld(loaded, { ...state, plantSpecies: savedNames });

    expect(loaded.world.vegetation.species).toEqual(original.world.vegetation.species);
  });

  it("removes plants whose species no longer exists", () => {
    const original = generateSimulation();
    const state = savedState(original);
    const plant = 0;

    expect(original.world.vegetation.state[plant]).toBe(PlantState.Alive);

    state.simulation.world.vegetation.species[plant] = PLANT_SPECIES_NAMES.length;

    const loaded = generateSimulation();

    restoreSavedWorld(loaded, { ...state, plantSpecies: [...PLANT_SPECIES_NAMES, "Retired"] });

    expect(loaded.world.vegetation.state[plant]).toBe(PlantState.Removed);
    expect(loaded.world.vegetation.aliveCount).toBe(original.world.vegetation.aliveCount - 1);
  });

  it.each(["named", "unnamed"])("removes retired stones in place from %s plant tables", (format) => {
    const state = savedState(generateSimulation());
    const lastNames = [...PLANT_SPECIES_NAMES];

    lastNames[8] = "Boulder";
    lastNames[15] = "Sandstone";

    const legacy = savedWorldStateSchema.parse({ ...state, plantSpecies: format === "named" ? lastNames : undefined });
    const { vegetation } = legacy.simulation.world;
    const names = legacy.plantSpecies;

    for (let plant = 0; plant < vegetation.count; plant += 1) {
      vegetation.species[plant] = names.indexOf(PLANT_SPECIES_NAMES[vegetation.species[plant]]);
    }

    vegetation.species.set([
      names.indexOf("Boulder"),
      names.indexOf("Palm"),
      names.indexOf("Sandstone"),
      names.indexOf("Cairn"),
      names.indexOf("Cairn"),
    ]);
    vegetation.bornDay[3] = -999;
    vegetation.bornDay[4] = 3;

    const loaded = generateSimulation();

    for (let load = 0; load < 2; load += 1) {
      restoreSavedWorld(loaded, legacy);

      expect(loaded.world.vegetation.state.slice(0, 5)).toEqual(
        Uint8Array.of(PlantState.Removed, PlantState.Alive, PlantState.Removed, PlantState.Alive, PlantState.Removed)
      );
      expect(loaded.world.vegetation.aliveCount).toBe(vegetation.aliveCount - 3);
      expect(loaded.world.vegetation.species[3]).toBe(PlantSpecies.Cairn);
      expect(loaded.world.vegetation.species[1]).toBe(PlantSpecies.Palm);
      expect(loaded.world.vegetation.x[1]).toBe(vegetation.x[1]);
      expect(loaded.world.vegetation.z[1]).toBe(vegetation.z[1]);
    }
  });

  it("reads saves made before plant species were named", () => {
    const state = savedState(generateSimulation());
    const { plantSpecies: _, ...unnamed } = state;

    const result = savedWorldStateSchema.parse(unnamed);

    expect(result.plantSpecies).toContain("Slab");
    expect(result.plantSpecies).toHaveLength(32);
  });
});
