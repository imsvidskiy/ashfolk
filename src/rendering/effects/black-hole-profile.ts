import { smoothstep } from "../../shared/math.ts";

export const BLACK_HOLE_LIFT = 0.32;

export function openingScale(age: number): number {
  return 0.08 + smoothstep(0, 0.7, age) * 0.92;
}

export function collapseProgress(age: number, duration: number): number {
  return smoothstep(duration - 0.85, duration, age);
}
