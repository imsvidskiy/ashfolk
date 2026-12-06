import { lerp } from "../shared/math.ts";
import type { RiverPoint } from "../world/water.ts";

const SMOOTHING_PASSES = 2;
const SURFACE_SMOOTHING_PASSES = 2;
const SURFACE_SMOOTHING_WEIGHT = 0.35;

export function interpolatePoint(start: RiverPoint, end: RiverPoint, amount: number): RiverPoint {
  return {
    depth: lerp(start.depth, end.depth, amount),
    flow: lerp(start.flow, end.flow, amount),
    surface: lerp(start.surface, end.surface, amount),
    width: lerp(start.width, end.width, amount),
    x: lerp(start.x, end.x, amount),
    z: lerp(start.z, end.z, amount),
  };
}

export function smoothSurfaceProfile(points: RiverPoint[], minimumDrop: number): void {
  const last = points.at(-1);

  if (points.length < 3 || last === undefined) {
    makeSurfaceDescend(points, minimumDrop);

    return;
  }

  const next = new Float64Array(points.length);

  for (let pass = 0; pass < SURFACE_SMOOTHING_PASSES; pass += 1) {
    makeSurfaceDescend(points, minimumDrop);
    next[0] = points[0].surface;
    next[points.length - 1] = last.surface;

    for (let index = 1; index < points.length - 1; index += 1) {
      const average = (points[index - 1].surface + points[index + 1].surface) / 2;

      next[index] = Math.min(points[index].surface, lerp(points[index].surface, average, SURFACE_SMOOTHING_WEIGHT));
    }

    for (let index = 1; index < points.length - 1; index += 1) {
      points[index].surface = next[index];
    }
  }

  makeSurfaceDescend(points, minimumDrop);
}

function chaikinPass(points: readonly RiverPoint[]): RiverPoint[] {
  const first = points.at(0);
  const last = points.at(-1);

  if (points.length < 3 || first === undefined || last === undefined) {
    return [...points];
  }

  const smoothed: RiverPoint[] = [first];

  for (let pointIndex = 1; pointIndex < points.length; pointIndex += 1) {
    const start = points[pointIndex - 1];
    const end = points[pointIndex];

    smoothed.push(interpolatePoint(start, end, 0.25), interpolatePoint(start, end, 0.75));
  }

  smoothed.push(last);

  return smoothed;
}

export function smoothRiverPath(points: readonly RiverPoint[]): RiverPoint[] {
  let current = [...points];

  for (let iteration = 0; iteration < SMOOTHING_PASSES; iteration += 1) {
    current = chaikinPass(current);
  }

  return current;
}

function makeSurfaceDescend(points: RiverPoint[], minimumDrop: number): void {
  for (let pointIndex = 1; pointIndex < points.length; pointIndex += 1) {
    const previous = points[pointIndex - 1];
    const current = points[pointIndex];

    current.surface = Math.min(current.surface, previous.surface - minimumDrop);
  }
}
