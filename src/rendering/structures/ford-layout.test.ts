import { describe, expect, it } from "vitest";
import { FORD_DEPTH, type Ford } from "../../world/crossings.ts";
import { NO_WATER } from "../../world/water.ts";
import { type FordSurroundings, layFordBed } from "./ford-layout.ts";

const WATER_LEVEL = 100;
const RIVER_HALF_WIDTH = 12;
const VISIBLE_HALF_WIDTH = 13;
const BANK_HEIGHT = 100.6;

const FORD: Ford = { endX: 16, endZ: 0, id: 0, kind: "ford", seed: 0.37, startX: -16, startZ: 0 };

function riverDepth(x: number, deepest: number): number {
  const fromBank = RIVER_HALF_WIDTH - Math.abs(x);

  return Math.min(deepest, fromBank * 0.4);
}

function river(deepest: number): FordSurroundings {
  function heightAt(x: number) {
    return Math.abs(x) < RIVER_HALF_WIDTH ? WATER_LEVEL - riverDepth(x, deepest) : BANK_HEIGHT;
  }

  return {
    heightAt: (x) => {
      return heightAt(x);
    },
    shoreDepthAt: (x) => {
      return Math.abs(x) < VISIBLE_HALF_WIDTH ? WATER_LEVEL + 0.2 - heightAt(x) : -1;
    },
    waterLevelAt: (x) => {
      return Math.abs(x) < RIVER_HALF_WIDTH ? WATER_LEVEL : NO_WATER;
    },
    waterSurfaceAt: (x) => {
      return Math.abs(x) < VISIBLE_HALF_WIDTH ? WATER_LEVEL : NO_WATER;
    },
  };
}

describe("layFordBed", () => {
  it("keeps the gravel bar under the water and buries its edges in the ground", () => {
    const surroundings = river(2.8);
    const bar = layFordBed(FORD, surroundings);

    const points = bar.flat();
    const raised = points.filter((point) => {
      return point.grounding === 0;
    });

    expect(bar.length).toBeGreaterThan(20);
    expect(raised.length).toBeGreaterThan(bar.length);

    for (const point of raised) {
      expect(point.y).toBeLessThanOrEqual(WATER_LEVEL - FORD_DEPTH + 1e-6);
      expect(point.y).toBeGreaterThanOrEqual(surroundings.heightAt(point.x, point.z));
    }

    for (const point of points.filter((candidate) => {
      return candidate.grounding === 1;
    })) {
      expect(point.y).toBeLessThan(surroundings.heightAt(point.x, point.z));
    }
  });

  it("lays the same ford the same way every time and nothing where no water shows", () => {
    const surroundings = river(1.2);

    expect(layFordBed(FORD, surroundings)).toEqual(layFordBed(FORD, surroundings));
    expect(
      layFordBed(FORD, {
        ...surroundings,
        shoreDepthAt: () => {
          return -1;
        },
      })
    ).toEqual([]);
  });
});
