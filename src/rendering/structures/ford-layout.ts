import { lerp, smoothstep } from "../../shared/math.ts";
import { crossingLength, FORD_DEPTH, type Ford, pointOnCrossing } from "../../world/crossings.ts";
import { NO_WATER } from "../../world/water.ts";

const BAR_FOOT = 3.8;
const BAR_ACROSS: readonly number[] = [-BAR_FOOT, -2.7, -1.9, -1.3, -0.6, 0, 0.6, 1.3, 1.9, 2.7, BAR_FOOT];

const SCAN_STEP = 0.25;
const BEYOND_ENDS = 4;
const BAR_NARROWEST = 0.9;
const BAR_WIDEST = 1.8;
const BAR_SIDE_DROP = 2.6;
const BAR_BURIAL = 0.3;
const BAR_ROW_STEP = 0.5;
const BAR_OVERHANG = 1;

export interface BarPoint {
  readonly grounding: number;
  readonly waterLevel: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface FordSurroundings {
  readonly heightAt: (x: number, z: number) => number;
  readonly shoreDepthAt: (x: number, z: number) => number;
  readonly waterLevelAt: (x: number, z: number) => number;
  readonly waterSurfaceAt: (x: number, z: number) => number;
}

interface WaterSpan {
  readonly end: number;
  readonly start: number;
}

interface Bed {
  readonly ground: number;
  readonly height: number;
  readonly waterLevel: number;
}

function visibleWaterSpan(ford: Ford, surroundings: FordSurroundings): WaterSpan | null {
  const length = crossingLength(ford);

  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;

  for (let along = -BEYOND_ENDS; along <= length + BEYOND_ENDS; along += SCAN_STEP) {
    const point = pointOnCrossing(ford, along, 0);

    if (surroundings.shoreDepthAt(point.x, point.z) > 0) {
      start = Math.min(start, along);
      end = Math.max(end, along);
    }
  }

  return start <= end ? { end, start } : null;
}

function barHalfWidthAt(ford: Ford, along: number): number {
  const swell = Math.sin(along * 0.42 + ford.seed * 40 + 2.1) * Math.cos(along * 0.138 + ford.seed * 17 - 2.1);

  return lerp(BAR_NARROWEST, BAR_WIDEST, 0.5 + 0.5 * swell);
}

function bedAt(ford: Ford, surroundings: FordSurroundings, along: number, across: number): Bed {
  const center = pointOnCrossing(ford, along, 0);
  const point = pointOnCrossing(ford, along, across);
  const ground = surroundings.heightAt(point.x, point.z);
  const waterLevel = surroundings.waterLevelAt(center.x, center.z);

  if (waterLevel === NO_WATER) {
    return { ground, height: ground, waterLevel };
  }

  const drop = BAR_SIDE_DROP * smoothstep(barHalfWidthAt(ford, along), BAR_FOOT, Math.abs(across));
  const surface = surroundings.waterSurfaceAt(point.x, point.z);
  const deepest = surface === NO_WATER ? waterLevel : Math.min(waterLevel, surface);
  const bar = deepest - FORD_DEPTH - drop;

  return { ground, height: Math.max(ground, bar), waterLevel };
}

function barRow(ford: Ford, surroundings: FordSurroundings, along: number, isEnd: boolean): BarPoint[] {
  const last = BAR_ACROSS.length - 1;

  return BAR_ACROSS.map((across, column) => {
    const point = pointOnCrossing(ford, along, across);
    const bed = bedAt(ford, surroundings, along, across);
    const isBuried = isEnd || column === 0 || column === last || bed.height === bed.ground;

    return {
      grounding: isBuried ? 1 : 0,
      waterLevel: bed.waterLevel,
      x: point.x,
      y: isBuried ? bed.ground - BAR_BURIAL : bed.height,
      z: point.z,
    };
  });
}

export function layFordBed(ford: Ford, surroundings: FordSurroundings): BarPoint[][] {
  const span = visibleWaterSpan(ford, surroundings);

  if (span === null) {
    return [];
  }

  const first = span.start - BAR_OVERHANG;
  const last = span.end + BAR_OVERHANG;
  const rows = Math.max(1, Math.ceil((last - first) / BAR_ROW_STEP));

  return Array.from({ length: rows + 1 }, (_, row) => {
    return barRow(ford, surroundings, lerp(first, last, row / rows), row === 0 || row === rows);
  });
}
