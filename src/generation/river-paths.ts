import { lerp } from "../shared/math.ts";
import type { RiverPoint } from "../world/water.ts";

const SMOOTHING_PASSES = 2;
const CURVE_RELAX_PASSES = 6;
const CURVE_RELAX_WEIGHT = 0.5;
const MAX_PATH_SHIFT = 3.5;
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

function clampPointShift(origin: RiverPoint, x: number, z: number): readonly [number, number] {
  const shiftX = x - origin.x;
  const shiftZ = z - origin.z;
  const shift = Math.hypot(shiftX, shiftZ);

  if (shift <= MAX_PATH_SHIFT) {
    return [x, z];
  }

  const scale = MAX_PATH_SHIFT / shift;

  return [origin.x + shiftX * scale, origin.z + shiftZ * scale];
}

function relaxCurve(points: readonly RiverPoint[]): RiverPoint[] {
  const count = points.length;
  const relaxed = points.map((point) => {
    return { ...point };
  });

  if (count < 3) {
    return relaxed;
  }

  const nextX = new Float64Array(count);
  const nextZ = new Float64Array(count);

  for (let pass = 0; pass < CURVE_RELAX_PASSES; pass += 1) {
    for (let index = 1; index < count - 1; index += 1) {
      const previous = relaxed[index - 1];
      const current = relaxed[index];
      const following = relaxed[index + 1];
      const [x, z] = clampPointShift(
        points[index],
        lerp(current.x, (previous.x + following.x) * 0.5, CURVE_RELAX_WEIGHT),
        lerp(current.z, (previous.z + following.z) * 0.5, CURVE_RELAX_WEIGHT)
      );

      nextX[index] = x;
      nextZ[index] = z;
    }

    for (let index = 1; index < count - 1; index += 1) {
      relaxed[index].x = nextX[index];
      relaxed[index].z = nextZ[index];
    }
  }

  return relaxed;
}

export function smoothRiverPath(points: readonly RiverPoint[]): RiverPoint[] {
  let current = [...points];

  for (let iteration = 0; iteration < SMOOTHING_PASSES; iteration += 1) {
    current = chaikinPass(current);
  }

  return relaxCurve(current);
}

function makeSurfaceDescend(points: RiverPoint[], minimumDrop: number): void {
  for (let pointIndex = 1; pointIndex < points.length; pointIndex += 1) {
    const previous = points[pointIndex - 1];
    const current = points[pointIndex];

    current.surface = Math.min(current.surface, previous.surface - minimumDrop);
  }
}
