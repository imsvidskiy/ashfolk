import { z } from "zod";
import { ERAS } from "../content/eras.ts";
import { PlantSpecies } from "../content/plants.ts";
import { POWERS } from "../content/powers.ts";
import type { WorldRequest } from "../generation/generation-options.ts";
import { ISLAND_SHAPES } from "../world/island-shape.ts";
import { INFLOW_MATERIALS } from "./effects.ts";
import type { InitialWorld } from "./frame.ts";
import { BOMB_FALL_TICKS, ORIGINAL_BOMB_FALL_TICKS } from "./powers/falling-bombs.ts";
import { migrateSavedResources } from "./saved-resources.ts";
import type { Simulation, SimulationSnapshot } from "./simulation.ts";
import type { WorldState } from "./world/world-state.ts";

export const SAVE_VERSION = 1;

const LARGEST_CELLS_PER_SIDE = 4096;
const SPECIES_CODES = 256;
const MISSING_SPECIES = -1;
const FEWEST_TELLING_RIVER_POINTS = 50;
const SHARE_OF_RIVER_ON_WATER = 0.9;
const SPECIES_BY_NAME = new Map<string, number>(Object.entries(PlantSpecies));

export const PLANT_SPECIES_NAMES = savedSpeciesNames();

const OLDER_SAVE_PLANT_SPECIES = [
  "Spruce",
  "Pine",
  "Oak",
  "Birch",
  "Willow",
  "Maple",
  "Bush",
  "Cactus",
  "Boulder",
  "Palm",
  "Acacia",
  "Poplar",
  "DeadTree",
  "DesertShrub",
  "Slab",
  "Cairn",
  "Scree",
  "MossyRock",
  "Sandstone",
  "FrostedRock",
  "Menhir",
  "Dolmen",
  "Idol",
  "Pillar",
  "Arch",
  "AppleTree",
  "PearTree",
  "PlumTree",
  "Raspberry",
  "Blueberry",
  "Currant",
  "Alder",
];

const worldRequestSchema = z.object({
  options: z.object({
    bridgeBankClearance: z.number().nonnegative().optional(),
    dimensions: z.object({
      cellSize: z.number().positive(),
      cellsPerSide: z.number().int().positive().max(LARGEST_CELLS_PER_SIDE),
    }),
    erosionStrength: z.number().nonnegative(),
    shape: z.enum(ISLAND_SHAPES),
    shrubDensity: z.number().min(0).max(1).optional(),
    slopeRounding: z.number().min(0).max(1).optional(),
  }),
  seed: z.number().int(),
});

export const worldSummarySchema = z.object({
  day: z.number(),
  eraIndex: z.number().int().nonnegative(),
  eraName: z.string(),
  population: z.number().int().nonnegative(),
  seasonName: z.string(),
  tribeCount: z.number().int().nonnegative(),
  year: z.number().int(),
});

const sparseSchema = z.object({ cells: z.instanceof(Int32Array), values: z.instanceof(Float64Array) });

const snapshotShapeSchema = z.looseObject({
  blackHoles: z
    .array(
      z.object({
        capturedPeople: z.number().int().nonnegative().optional(),
        effect: z.object({
          durationSeconds: z.number().positive(),
          kind: z.literal("black-hole"),
          radius: z.number().positive(),
          surfaceY: z.number(),
          x: z.number(),
          z: z.number(),
        }),
        hasFractured: z.boolean().optional(),
        inflow: z
          .object({
            durationSeconds: z.number().positive(),
            holeDuration: z.number().positive(),
            kind: z.literal("black-hole-inflow"),
            radius: z.number().positive(),
            sources: z
              .array(
                z.object({
                  isFallen: z.boolean(),
                  material: z.enum([...INFLOW_MATERIALS, "rock"]),
                  rotation: z.number(),
                  size: z.number().positive(),
                  x: z.number(),
                  y: z.number(),
                  z: z.number(),
                })
              )
              .max(32),
            startedAt: z.number().nonnegative(),
            surfaceY: z.number(),
            wellId: z.number().int().positive(),
            x: z.number(),
            z: z.number(),
          })
          .optional(),
        remaining: z.number().positive(),
        strippedShare: z.number().min(0).max(1).optional(),
        terrainDuration: z.number().positive().optional(),
        wellId: z.number().int().positive().optional(),
      })
    )
    .optional(),
  buildings: z.looseObject({ buildings: z.array(z.looseObject({ id: z.number() })), losses: z.array(z.unknown()) }),
  calendar: z.looseObject({ day: z.number(), daySeconds: z.number().positive(), daysPerSeason: z.number().positive() }),
  chronicle: z.looseObject({ entries: z.array(z.unknown()), nextId: z.number() }),
  embers: z.array(z.unknown()),
  fallingBombs: z
    .array(
      z
        .object({
          dropId: z.number().int().positive(),
          durationTicks: z.literal(BOMB_FALL_TICKS).optional(),
          radius: POWERS.nuclear.parameters.shape.radius.unwrap(),
          remainingTicks: z.number().int().positive().max(BOMB_FALL_TICKS),
          surfaceY: z.number(),
          x: z.number(),
          z: z.number(),
        })
        .refine(({ durationTicks = ORIGINAL_BOMB_FALL_TICKS, remainingTicks }) => {
          return remainingTicks <= durationTicks;
        })
    )
    .optional(),
  fauna: z.looseObject({ animals: z.array(z.looseObject({ id: z.number() })), herds: z.array(z.unknown()) }),
  fire: z.object({ burning: z.instanceof(Int32Array), heated: z.instanceof(Int32Array) }),
  hazards: z.array(z.unknown()),
  identifiers: z.number().int().positive(),
  isPaused: z.boolean(),
  random: z.array(z.number()),
  rivalry: z.looseObject({
    raiders: z.array(z.looseObject({ personId: z.number(), raidId: z.number() })).optional(),
    raids: z.array(z.unknown()),
    relations: z.instanceof(Map),
  }),
  rules: z.looseObject({}),
  society: z.looseObject({
    people: z.array(z.looseObject({ id: z.number(), mover: z.looseObject({ x: z.number(), z: z.number() }) })),
    tribes: z.array(z.looseObject({ id: z.number(), technologies: z.instanceof(Set) })),
  }),
  speed: z.number().positive(),
  tick: z.number().int().nonnegative(),
  tornadoes: z
    .array(
      z.object({
        age: z.number().nonnegative(),
        path: z
          .array(z.number())
          .min(4)
          .refine((path) => {
            return path.length % 2 === 0;
          }),
        radius: z.number().positive(),
        strength: z.number().positive(),
      })
    )
    .optional(),
  vegetationGrowth: z.looseObject({}),
  waterRecomputation: z.looseObject({ settledHeights: sparseSchema }),
  weather: z.looseObject({ kind: z.string() }),
  world: z.looseObject({
    fields: z.looseObject({ snow: z.instanceof(Float32Array), wetness: z.instanceof(Float32Array) }),
    occupancy: sparseSchema,
    terrain: z.looseObject({ height: sparseSchema, waterSurface: sparseSchema }),
    vegetation: z.looseObject({ count: z.number().int().nonnegative(), x: z.instanceof(Float32Array) }),
    water: z.looseObject({ lakes: z.array(z.unknown()), rivers: z.array(z.unknown()) }),
  }),
});

const simulationSnapshotSchema = z.custom<SimulationSnapshot>((value) => {
  return snapshotShapeSchema.safeParse(value).success;
}, "The saved world is damaged");

export const savedWorldStateSchema = z.object({
  generationFingerprint: z.number().int().nullable().default(null),
  plantSpecies: z.array(z.string()).default(() => {
    return [...OLDER_SAVE_PLANT_SPECIES];
  }),
  request: worldRequestSchema,
  simulation: simulationSnapshotSchema,
  summary: worldSummarySchema,
  version: z.literal(SAVE_VERSION),
});

export type WorldSummary = z.output<typeof worldSummarySchema>;

export interface SavedWorldState {
  generationFingerprint: number | null;
  plantSpecies: readonly string[];
  request: WorldRequest;
  simulation: SimulationSnapshot;
  summary: WorldSummary;
  version: number;
}

export interface LoadedWorld {
  hasLandChanged: boolean;
  world: InitialWorld;
}

function savedSpeciesNames(): readonly string[] {
  const names = new Array<string>(Math.max(...SPECIES_BY_NAME.values()) + 1).fill("");

  for (const [name, index] of SPECIES_BY_NAME) {
    names[index] = name;
  }

  return names;
}

function doRiversFollowTerrain(world: WorldState): boolean {
  let pointCount = 0;
  let pointsOnWater = 0;

  for (const river of world.water.rivers) {
    for (const point of river.points) {
      const cell = world.grid.cellAt(point.x, point.z);

      if (cell < 0) {
        continue;
      }

      pointCount += 1;

      if (world.isWater(cell) || world.terrain.riverStrength[cell] > 0) {
        pointsOnWater += 1;
      }
    }
  }

  if (pointCount < FEWEST_TELLING_RIVER_POINTS) {
    return true;
  }

  return pointsOnWater >= SHARE_OF_RIVER_ON_WATER * pointCount;
}

function remapPlants<Plant extends { species: number }>(plants: readonly Plant[], indices: Int16Array): Plant[] {
  return plants.flatMap((plant) => {
    const species = indices[plant.species];

    return species === MISSING_SPECIES ? [] : [{ ...plant, species }];
  });
}

function hadLooseStones(state: SavedWorldState): boolean {
  return state.plantSpecies.includes("Boulder");
}

export function needsLegacyFingerprint(state: SavedWorldState): boolean {
  return state.generationFingerprint !== null && hadLooseStones(state);
}

export function restoreSavedWorld(simulation: Simulation, state: SavedWorldState): void {
  const currentSpecies = new Int16Array(SPECIES_CODES).fill(MISSING_SPECIES);

  for (const [savedSpecies, name] of state.plantSpecies.entries()) {
    const index = SPECIES_BY_NAME.get(name);

    if (index !== undefined) {
      currentSpecies[savedSpecies] = index;
    }
  }

  const { society, vegetationGrowth, world } = state.simulation;
  const species = world.vegetation.species.slice();
  const missing: number[] = [];
  const hasLooseStones = hadLooseStones(state);

  for (let plant = 0; plant < world.vegetation.count; plant += 1) {
    const index = currentSpecies[species[plant]];
    const isBrokenPiece =
      (index === PlantSpecies.Cairn || index === PlantSpecies.Menhir) && world.vegetation.bornDay[plant] >= 0;

    if (index === MISSING_SPECIES || (hasLooseStones && isBrokenPiece)) {
      missing.push(plant);
      species[plant] = PlantSpecies.Cairn;
    } else {
      species[plant] = index;
    }
  }

  const seedlings = remapPlants(vegetationGrowth.nursery.seedlings, currentSpecies);
  const tribes = society.tribes.map((tribe) => {
    const plots = tribe.plots.map((plot) => {
      return { ...plot, spots: remapPlants(plot.spots, currentSpecies) };
    });

    return { ...tribe, plots };
  });
  const snapshot: SimulationSnapshot = {
    ...state.simulation,
    society: { ...society, tribes },
    vegetationGrowth: { ...vegetationGrowth, nursery: { ...vegetationGrowth.nursery, seedlings } },
    world: { ...world, vegetation: { ...world.vegetation, species } },
  };

  simulation.restore(migrateSavedResources(snapshot));

  for (const plant of missing) {
    simulation.world.vegetation.remove(plant);
  }
}

export function hasLandChanged(simulation: Simulation, state: SavedWorldState): boolean {
  if (state.generationFingerprint !== null) {
    return (
      state.generationFingerprint !== simulation.world.generationFingerprint &&
      state.generationFingerprint !== simulation.world.legacyFingerprint
    );
  }

  return !doRiversFollowTerrain(simulation.world);
}

export function summarizeWorld(simulation: Simulation): WorldSummary {
  const calendar = simulation.calendar.view();
  const tribes = simulation.society.tribes();

  const eraIndex = tribes.reduce((highest, tribe) => {
    return Math.max(highest, tribe.eraIndex);
  }, 0);

  return {
    day: calendar.day,
    eraIndex,
    eraName: ERAS[eraIndex].name,
    population: simulation.society.population,
    seasonName: calendar.seasonName,
    tribeCount: tribes.length,
    year: calendar.year,
  };
}
