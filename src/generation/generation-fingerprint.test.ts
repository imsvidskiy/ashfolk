import { beforeAll, describe, expect, it } from "vitest";
import { generationFingerprint } from "./generation-fingerprint.ts";
import { DEFAULT_GENERATION_OPTIONS, type GenerationOptions } from "./generation-options.ts";
import { type GeneratedWorld, generateWorld } from "./world-generator.ts";

const ORIGINAL_OPTIONS: GenerationOptions = {
  dimensions: { cellSize: 20, cellsPerSide: 128 },
  erosionStrength: 1,
  shape: "round",
};

const ROUNDED_OPTIONS: GenerationOptions = { ...ORIGINAL_OPTIONS, slopeRounding: 0.55 };

const OPTIONS = { ...DEFAULT_GENERATION_OPTIONS, dimensions: ORIGINAL_OPTIONS.dimensions };

function replacedFirst<T>(items: readonly T[], change: (item: T) => T): T[] {
  const [first, ...rest] = items;

  if (first === undefined) {
    throw new Error("The test world has none of these");
  }

  return [change(first), ...rest];
}

describe("generation fingerprints", () => {
  let world: GeneratedWorld;

  beforeAll(() => {
    world = generateWorld(7, OPTIONS);
  }, 60_000);

  it("gives the same island the same fingerprint and another island a different one", () => {
    const fingerprint = generationFingerprint(world);

    expect(generationFingerprint(generateWorld(7, OPTIONS))).toBe(fingerprint);
    expect(generationFingerprint(generateWorld(8, OPTIONS))).not.toBe(fingerprint);
  }, 60_000);

  it("keeps the fingerprints of known islands until generation is meant to change", () => {
    expect(generationFingerprint(world)).toBe(3_525_001_678);
    expect(generationFingerprint(generateWorld(7, { ...OPTIONS, shape: "square" }))).toBe(2_627_164_065);
  }, 60_000);

  it("recreates saved islands with their previous hillsides, shrubs and bridge sites", () => {
    expect(generationFingerprint(generateWorld(7, ROUNDED_OPTIONS))).toBe(155_655_209);
    expect(generationFingerprint(generateWorld(7, { ...ROUNDED_OPTIONS, shape: "square" }))).toBe(1_586_533_304);
  }, 60_000);

  it("regenerates the original slopes when the saved request predates rounding", () => {
    expect(generationFingerprint(generateWorld(7, ORIGINAL_OPTIONS))).toBe(2_562_308_857);
    expect(generationFingerprint(generateWorld(7, { ...ORIGINAL_OPTIONS, shape: "square" }))).toBe(2_967_332_347);
  }, 60_000);

  it("recognizes former fingerprints of round and square islands", () => {
    expect(world.legacyFingerprint).toBeUndefined();
    expect(generateWorld(7, ORIGINAL_OPTIONS, undefined, true).legacyFingerprint).toBe(3_352_365_993);
    expect(generateWorld(7, { ...ORIGINAL_OPTIONS, shape: "square" }, undefined, true).legacyFingerprint).toBe(
      3_198_682_358
    );
  }, 60_000);

  it("changes when one river point moves", () => {
    const rivers = replacedFirst(world.water.rivers, (river) => {
      return {
        ...river,
        points: replacedFirst(river.points, (point) => {
          return { ...point, x: point.x + 1 };
        }),
      };
    });

    expect(generationFingerprint({ ...world, water: { ...world.water, rivers } })).not.toBe(
      generationFingerprint(world)
    );
  });

  it("changes when one lake level moves", () => {
    const lakes = replacedFirst(world.water.lakes, (lake) => {
      return { ...lake, level: lake.level + 1 };
    });

    expect(generationFingerprint({ ...world, water: { ...world.water, lakes } })).not.toBe(
      generationFingerprint(world)
    );
  });

  it("changes when one deposit covers another number of cells", () => {
    const deposits = replacedFirst(world.deposits, (deposit) => {
      return { ...deposit, cells: deposit.cells.slice(1) };
    });

    expect(generationFingerprint({ ...world, deposits })).not.toBe(generationFingerprint(world));
  });

  it("changes when one cell holds another biome", () => {
    const biome = world.terrain.biome.slice();

    biome[0] += 1;

    expect(generationFingerprint({ ...world, terrain: { ...world.terrain, biome } })).not.toBe(
      generationFingerprint(world)
    );
  });

  it("changes when one plant is gone", () => {
    const changed = generateWorld(7, OPTIONS);
    const fingerprint = generationFingerprint(changed);

    changed.vegetation.remove(0);

    expect(generationFingerprint(changed)).not.toBe(fingerprint);
  }, 60_000);

  it("gives a stable whole number when a layer holds NaN", () => {
    const height = world.terrain.height.slice();

    height[0] = Number.NaN;

    const withNaN = { ...world, terrain: { ...world.terrain, height } };
    const fingerprint = generationFingerprint(withNaN);

    expect(Number.isInteger(fingerprint)).toBe(true);
    expect(fingerprint).toBeGreaterThanOrEqual(0);
    expect(generationFingerprint(withNaN)).toBe(fingerprint);
  });
});
