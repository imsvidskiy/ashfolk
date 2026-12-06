import { lerp, saturate, smoothstep } from "../shared/math.ts";
import type { WorldGrid } from "./world-grid.ts";

export const FOOTBRIDGE_HALF_WIDTH = 0.85;
export const DECK_SIDES = [-FOOTBRIDGE_HALF_WIDTH, 0, FOOTBRIDGE_HALF_WIDTH] as const;

const STEP_OFF = 0.6;
const CELL_SAMPLE_SPACING = 0.5;
const CELL_SAMPLES_ACROSS = 5;
const SHORTEST_SPAN = 1e-6;

export interface CrossingSpan {
  readonly endX: number;
  readonly endZ: number;
  readonly id: number;
  readonly seed: number;
  readonly startX: number;
  readonly startZ: number;
}

export interface Crossing extends CrossingSpan {
  readonly endDeck: number;
  readonly endExtension: number;
  readonly kind: "footbridge";
  readonly spanDeck: number;
  readonly startDeck: number;
  readonly startExtension: number;
}

interface CrossingPoint {
  readonly across: number;
  readonly along: number;
}

export interface Point {
  readonly x: number;
  readonly z: number;
}

export function crossingLength(crossing: CrossingSpan): number {
  return Math.hypot(crossing.endX - crossing.startX, crossing.endZ - crossing.startZ);
}

function directionFrom(crossing: CrossingSpan, length: number): Point {
  const span = Math.max(SHORTEST_SPAN, length);

  return { x: (crossing.endX - crossing.startX) / span, z: (crossing.endZ - crossing.startZ) / span };
}

function projectOnto(crossing: CrossingSpan, direction: Point, x: number, z: number): CrossingPoint {
  const offsetX = x - crossing.startX;
  const offsetZ = z - crossing.startZ;

  return {
    across: offsetZ * direction.x - offsetX * direction.z,
    along: offsetX * direction.x + offsetZ * direction.z,
  };
}

function deckHeightBetween(crossing: Crossing, start: number, end: number, along: number): number {
  const length = Math.max(SHORTEST_SPAN, end - start);
  const fraction = saturate((along - start) / length);
  const crown = crossing.spanDeck - (crossing.startDeck + crossing.endDeck) / 2;

  return lerp(crossing.startDeck, crossing.endDeck, fraction) + 4 * fraction * (1 - fraction) * crown;
}

export function crossingMiddle(crossing: CrossingSpan): Point {
  return { x: (crossing.startX + crossing.endX) / 2, z: (crossing.startZ + crossing.endZ) / 2 };
}

export function crossingDirection(crossing: CrossingSpan): Point {
  return directionFrom(crossing, crossingLength(crossing));
}

export function crossingPointOf(crossing: CrossingSpan, x: number, z: number): CrossingPoint {
  return projectOnto(crossing, crossingDirection(crossing), x, z);
}

export function pointAlong(crossing: CrossingSpan, direction: Point, along: number, across: number): Point {
  return {
    x: crossing.startX + direction.x * along - direction.z * across,
    z: crossing.startZ + direction.z * along + direction.x * across,
  };
}

export function pointOnCrossing(crossing: CrossingSpan, along: number, across: number): Point {
  return pointAlong(crossing, crossingDirection(crossing), along, across);
}

export function deckStart(crossing: Crossing): number {
  return -crossing.startExtension;
}

export function deckEnd(crossing: Crossing): number {
  return crossingLength(crossing) + crossing.endExtension;
}

export function crossingBanks(crossing: Crossing): readonly [Point, Point] {
  const length = crossingLength(crossing);
  const direction = directionFrom(crossing, length);

  return [
    pointAlong(crossing, direction, -crossing.startExtension, 0),
    pointAlong(crossing, direction, length + crossing.endExtension, 0),
  ];
}

export function isOnCrossing(crossing: Crossing, x: number, z: number, margin = 0): boolean {
  const length = crossingLength(crossing);
  const { across, along } = projectOnto(crossing, directionFrom(crossing, length), x, z);

  if (along < -crossing.startExtension - margin || along > length + crossing.endExtension + margin) {
    return false;
  }

  return Math.abs(across) <= FOOTBRIDGE_HALF_WIDTH + margin;
}

export function deckHeightAt(crossing: Crossing, along: number): number {
  return deckHeightBetween(crossing, deckStart(crossing), deckEnd(crossing), along);
}

export function footingOn(crossing: Crossing, x: number, z: number, ground: number): number {
  const length = crossingLength(crossing);
  const { across, along } = projectOnto(crossing, directionFrom(crossing, length), x, z);
  const start = -crossing.startExtension;
  const end = length + crossing.endExtension;

  const deck = Math.max(ground, deckHeightBetween(crossing, start, end, along));
  const beside = Math.abs(across) - FOOTBRIDGE_HALF_WIDTH;
  const beyond = Math.max(start - along, along - end);

  return lerp(deck, ground, smoothstep(0, STEP_OFF, Math.max(beside, beyond)));
}

export function crossingCells(grid: WorldGrid, crossing: Crossing, margin = 0): number[] {
  const reach = FOOTBRIDGE_HALF_WIDTH + margin;
  const cells = new Set<number>();

  const length = crossingLength(crossing);
  const direction = directionFrom(crossing, length);
  const start = -crossing.startExtension;
  const end = length + crossing.endExtension;

  for (let along = start - margin; along <= end + margin; along += CELL_SAMPLE_SPACING) {
    for (let sample = 0; sample < CELL_SAMPLES_ACROSS; sample += 1) {
      const point = pointAlong(crossing, direction, along, lerp(-reach, reach, sample / (CELL_SAMPLES_ACROSS - 1)));
      const cell = grid.cellAt(point.x, point.z);

      if (cell >= 0) {
        cells.add(cell);
      }
    }
  }

  return [...cells].sort((first, second) => {
    return first - second;
  });
}

export class CrossingIndex {
  readonly #byCell = new Map<number, Crossing[]>();
  readonly #grid: WorldGrid;
  readonly #margin: number;

  constructor(grid: WorldGrid, crossings: readonly Crossing[], margin = 0) {
    this.#grid = grid;
    this.#margin = margin;

    for (const crossing of crossings) {
      for (const cell of crossingCells(grid, crossing, margin)) {
        const listed = this.#byCell.get(cell);

        if (listed === undefined) {
          this.#byCell.set(cell, [crossing]);

          continue;
        }

        listed.push(crossing);
      }
    }
  }

  crossingAt(x: number, z: number): Crossing | null {
    const listed = this.#byCell.get(this.#grid.cellAt(x, z));

    if (listed === undefined) {
      return null;
    }

    for (const crossing of listed) {
      if (isOnCrossing(crossing, x, z, this.#margin)) {
        return crossing;
      }
    }

    return null;
  }
}
