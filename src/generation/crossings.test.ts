import { beforeAll, describe, expect, it, test } from "vitest";
import { HOP_WIDTH, isBrookCell } from "../world/brooks.ts";
import {
  type Crossing,
  crossingBanks,
  crossingLength,
  crossingMiddle,
  crossingPointOf,
  deckHeightAt,
  isOnCrossing,
  pointOnCrossing,
} from "../world/crossings.ts";
import { measureWaterShores, sampleRiverShore } from "../world/shore-depth.ts";
import { isWaterCell, touchesWaterCell } from "../world/terrain-sampling.ts";
import { createTerrainData } from "../world/testing/terrain-fixtures.ts";
import { NO_WATER, type River } from "../world/water.ts";
import { WorldGrid } from "../world/world-grid.ts";
import { planCrossings } from "./crossings.ts";
import { RESHAPED_LAND_HYDROLOGY } from "./drainage.ts";
import { computeHydrology } from "./hydrology.ts";
import { FULL_SIZE_TIMEOUT, fullSizeWorld } from "./testing/generated-worlds.ts";
import type { GeneratedWorld } from "./world-generator.ts";

const LONG_WIDE_STRETCH = 1000;
const WATERFALL_CLEARANCE = 100;
const LAKE_CLEARANCE = 25;
const COAST_CLEARANCE = 45;
const ON_RIVER = 18;
const SPACING_ALONG = 500;
const WIDEST_GAP = 900;
const WIDTH_MARGIN = 0.4;

function wideStretch(river: River): number {
  return river.points.slice(1).reduce((sum, point, index) => {
    const previous = river.points[index];

    return point.width > HOP_WIDTH ? sum + Math.hypot(point.x - previous.x, point.z - previous.z) : sum;
  }, 0);
}

function positionsAlong(river: River, crossings: readonly Crossing[]): number[] {
  const positions: number[] = [];

  for (const crossing of crossings) {
    const middle = crossingMiddle(crossing);

    let traveled = 0;
    let nearest = { along: 0, distance: Number.POSITIVE_INFINITY };

    for (const [index, point] of river.points.entries()) {
      if (index > 0) {
        traveled += Math.hypot(point.x - river.points[index - 1].x, point.z - river.points[index - 1].z);
      }

      const distance = Math.hypot(point.x - middle.x, point.z - middle.z);

      if (distance < nearest.distance) {
        nearest = { along: traveled, distance };
      }
    }

    if (nearest.distance < ON_RIVER) {
      positions.push(nearest.along);
    }
  }

  return positions.sort((first, second) => {
    return first - second;
  });
}

function samplesAlong(crossing: Crossing): { x: number; z: number }[] {
  const length = crossingLength(crossing);

  return Array.from({ length: Math.ceil(length) + 1 }, (_, step) => {
    const amount = Math.min(0.999, Math.max(0.001, step / length));

    return {
      x: crossing.startX + (crossing.endX - crossing.startX) * amount,
      z: crossing.startZ + (crossing.endZ - crossing.startZ) * amount,
    };
  });
}

describe.each([
  { seed: 7, shape: "round" },
  { seed: 4, shape: "square" },
] as const)("crossings on a $shape island", ({ seed, shape }) => {
  let generated: GeneratedWorld;

  beforeAll(() => {
    generated = fullSizeWorld(seed, shape);
  }, FULL_SIZE_TIMEOUT);

  test("give footbridges to most rivers with long stretches too wide to hop", () => {
    const { crossings, water } = generated;

    const longRivers = water.rivers.filter((river) => {
      return wideStretch(river) > LONG_WIDE_STRETCH;
    });
    const crossed = longRivers.filter((river) => {
      return positionsAlong(river, crossings).length > 0;
    });

    expect(longRivers.length).toBeGreaterThan(0);
    expect(crossed.length / longRivers.length).toBeGreaterThan(0.8);
    expect(
      crossings.every((crossing) => {
        return crossing.kind === "footbridge";
      })
    ).toBe(true);
  });

  test("leave brooks to be hopped and treat only rivers no wider than a hop as brooks", () => {
    const { crossings, dimensions, terrain, water } = generated;
    const grid = new WorldGrid(dimensions);

    function cellOf(point: { x: number; z: number }): number {
      return grid.cellAt(point.x, point.z);
    }

    const pondCells = new Set(
      water.springs.flatMap((spring) => {
        return spring.cells;
      })
    );
    const points = water.rivers
      .flatMap((river) => {
        return river.points;
      })
      .filter((point) => {
        return !pondCells.has(cellOf(point));
      });

    const narrow = points.filter((point) => {
      return point.width <= HOP_WIDTH - WIDTH_MARGIN && isWaterCell(terrain, cellOf(point));
    });
    const wide = points.filter((point) => {
      return point.width >= HOP_WIDTH + WIDTH_MARGIN && isWaterCell(terrain, cellOf(point));
    });

    expect(
      narrow.filter((point) => {
        return isBrookCell(terrain, cellOf(point));
      }).length / narrow.length
    ).toBeGreaterThan(0.9);
    expect(
      wide.some((point) => {
        return isBrookCell(terrain, cellOf(point));
      })
    ).toBe(false);
    expect(
      crossings.some((crossing) => {
        return isBrookCell(terrain, cellOf(crossingMiddle(crossing)));
      })
    ).toBe(false);
  });

  test("space crossings along a river", () => {
    const { crossings, water } = generated;

    const gaps = water.rivers.flatMap((river) => {
      const positions = positionsAlong(river, crossings);

      return positions.slice(1).map((position, index) => {
        return position - positions[index];
      });
    });

    const sorted = [...gaps].sort((first, second) => {
      return first - second;
    });

    expect(sorted.length).toBeGreaterThan(0);
    expect(sorted[0]).toBeGreaterThan(SPACING_ALONG * 0.9);
    expect(sorted[Math.floor(sorted.length / 2)]).toBeLessThan(WIDEST_GAP);
  });

  test("span river water between two dry, gentle banks", () => {
    const { crossings, dimensions, terrain } = generated;
    const grid = new WorldGrid(dimensions);

    for (const crossing of crossings) {
      const cells = samplesAlong(crossing).map((point) => {
        return grid.cellAt(point.x, point.z);
      });

      const wet = cells.filter((cell) => {
        return isWaterCell(terrain, cell);
      });
      const ends = [grid.cellAt(crossing.startX, crossing.startZ), grid.cellAt(crossing.endX, crossing.endZ)];

      expect(wet.length, `crossing ${crossing.id}`).toBeGreaterThan(0);
      expect(
        wet.every((cell) => {
          return terrain.riverStrength[cell] > 0;
        }),
        `crossing ${crossing.id}`
      ).toBe(true);
      expect(
        ends.some((cell) => {
          return isWaterCell(terrain, cell);
        }),
        `crossing ${crossing.id}`
      ).toBe(false);
    }
  });

  test("keep away from waterfalls, lakes and the coast", () => {
    const { crossings, dimensions, terrain, water } = generated;
    const grid = new WorldGrid(dimensions);

    function isStillWater(cell: number): boolean {
      return isWaterCell(terrain, cell) && terrain.riverStrength[cell] === 0;
    }

    for (const crossing of crossings) {
      const middle = crossingMiddle(crossing);

      for (const waterfall of water.waterfalls) {
        expect(Math.hypot(waterfall.x - middle.x, waterfall.z - middle.z)).toBeGreaterThan(WATERFALL_CLEARANCE);
      }

      expect(grid.cellsInRadius(middle.x, middle.z, LAKE_CLEARANCE).some(isStillWater), `crossing ${crossing.id}`).toBe(
        false
      );

      for (const point of samplesAlong(crossing)) {
        expect(terrain.coastDistance[grid.cellAt(point.x, point.z)]).toBeGreaterThan(COAST_CLEARANCE);
      }
    }
  });

  test("keep the footbridge deck above the channel and both landings on dry ground", () => {
    const { crossings, dimensions, terrain, water } = generated;
    const grid = new WorldGrid(dimensions);
    const shapedDepths = new Float32Array(grid.cellCount);

    measureWaterShores(grid, water, shapedDepths);

    const shore = { heights: terrain.height, levels: terrain.waterSurface, shapedDepths, size: grid.cellsPerSide };

    for (const crossing of crossings) {
      for (const bank of crossingBanks(crossing)) {
        expect(sampleRiverShore(shore, grid, bank.x, bank.z)).toBeLessThan(0);
      }

      const from = -crossing.startExtension;
      const to = crossingLength(crossing) + crossing.endExtension;

      for (const along of [from - generated.bridgeBankClearance, to + generated.bridgeBankClearance]) {
        const point = pointOnCrossing(crossing, along, 0);
        expect(touchesWaterCell(terrain, grid, grid.cellAt(point.x, point.z))).toBe(false);
      }

      for (let along = from; along < to; along += 0.5) {
        const rise = Math.abs(deckHeightAt(crossing, along + 0.5) - deckHeightAt(crossing, along));
        expect(rise / 0.5).toBeLessThanOrEqual(0.28);
      }

      const overWater = samplesAlong(crossing).filter((point) => {
        return isWaterCell(terrain, grid.cellAt(point.x, point.z));
      });

      for (const point of overWater) {
        const { along } = crossingPointOf(crossing, point.x, point.z);
        const cell = grid.cellAt(point.x, point.z);

        expect(deckHeightAt(crossing, along), `crossing ${crossing.id}`).toBeGreaterThan(terrain.waterSurface[cell]);
      }
    }
  });

  test("can be walked along from end to end", () => {
    for (const crossing of generated.crossings) {
      expect(
        samplesAlong(crossing).every((point) => {
          return isOnCrossing(crossing, point.x, point.z);
        })
      ).toBe(true);
    }
  });

  test("retain most existing crossings when the water is recomputed", { timeout: 60_000 }, () => {
    const grid = new WorldGrid(generated.dimensions);
    const { terrain } = generated;

    const heights = terrain.height.map((height, cell) => {
      return height + terrain.carving[cell];
    });
    const hydrology = computeHydrology(heights, grid, terrain.dryness, terrain.coastDistance, RESHAPED_LAND_HYDROLOGY);

    const refreshed = planCrossings(
      {
        grid,
        isBlocked: () => {
          return false;
        },
        lakeIds: hydrology.lakeIds,
        terrain: {
          ...terrain,
          height: heights,
          riverStrength: hydrology.riverStrength,
          waterSurface: hydrology.waterSurface,
        },
        water: hydrology.features,
      },
      generated.crossings
    );

    const kept = refreshed.filter((crossing) => {
      return generated.crossings.some((original) => {
        return original.id === crossing.id && original.seed === crossing.seed;
      });
    });

    expect(kept.length).toBeGreaterThan(generated.crossings.length * 0.8);
  });
});

describe("crossings on land a river cuts in two", () => {
  function riverSurvey(depth: number) {
    const dimensions = { cellSize: 10, cellsPerSide: 48 };
    const grid = new WorldGrid(dimensions);
    const terrain = createTerrainData(dimensions);

    terrain.waterSurface.fill(NO_WATER);
    terrain.height.fill(101);

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      if (Math.abs(grid.cellCenterX(cell)) < 10) {
        terrain.height[cell] = 100 - depth;
        terrain.waterSurface[cell] = 100;
        terrain.riverStrength[cell] = 120;
      }
    }

    const points = Array.from({ length: 21 }, (_, index) => {
      return {
        depth,
        flow: 1,
        surface: 100,
        width: 8,
        x: 0,
        z: -100 + index * 10,
      };
    });

    return {
      grid,
      isBlocked: () => {
        return false;
      },
      lakeIds: new Int32Array(grid.cellCount).fill(-1),
      terrain,
      water: { lakes: [], rivers: [{ id: 0, points, reachesEdge: false }], springs: [], waterfalls: [] },
    };
  }

  it("rejects a bridge ending on a strip of sand between two channels", () => {
    const survey = riverSurvey(1);
    const { grid, terrain } = survey;
    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      const x = grid.cellCenterX(cell);
      if (x > 30 && x < 70) {
        terrain.height[cell] = 99;
        terrain.waterSurface[cell] = 100;
        terrain.riverStrength[cell] = 120;
      }
    }

    const original = planCrossings({ ...survey, bankClearance: 0 });

    expect(original).toHaveLength(1);
    expect(planCrossings(survey)).toHaveLength(0);
    expect(planCrossings(survey, original)).toHaveLength(0);
  });

  it.each([0.5, 5])("join the banks of a short river with a %s-meter-deep channel", (depth) => {
    const survey = riverSurvey(depth);
    const crossings = planCrossings(survey);
    const [crossing] = crossings;

    expect(crossings).toHaveLength(1);
    expect(planCrossings(survey, crossings)).toEqual(crossings);
    expect(Math.sign(crossing.startX)).not.toBe(Math.sign(crossing.endX));
    expect(deckHeightAt(crossing, crossingLength(crossing) / 2)).toBeGreaterThan(100);
  });
});
