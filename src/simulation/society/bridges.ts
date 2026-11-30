import { crossingMiddle } from "../../world/crossings.ts";
import type { Waypoint } from "../agents/navigation.ts";
import { NO_BUILDING, type WorldState } from "../world/world-state.ts";
import { type Building, NO_DEPOSIT } from "./buildings.ts";
import type { BuildingPlan } from "./camp-plan.ts";
import { footprintCells } from "./footprints.ts";
import type { SocietyContext } from "./society-context.ts";
import { knows, type Tribe } from "./tribe.ts";
import { campPoint } from "./tribe-places.ts";

const BRIDGE_SEARCH_RADIUS = 340;
const MIN_CROSSING_SPACING = 115;
const WATERFALL_CLEARANCE = 90;
const COAST_CLEARANCE = 40;
const MAX_HALF_SPAN = 28;
const MIN_WATER_SPAN = 6;
const MAX_WATER_SPAN = 50;
const LANDING_INSET = 3.2;
const MARCH_STEP = 0.75;
const BANK_SLOPE_LIMIT = 0.65;
const DECK_CLEARANCE = 0.55;
const DETOUR_THRESHOLD = 260;
const DETOUR_MULTIPLE = 7;
const MAX_BRIDGES_PER_TRIBE = 2;
const BRIDGE_FOOTPRINT = 2.2;
const RADIAL_ANGLES = 16;
const RADIAL_STEP = 8;
const RADIAL_MAX = 220;

export interface BridgeSpan {
  readonly endDeck: number;
  readonly endX: number;
  readonly endZ: number;
  readonly startDeck: number;
  readonly startX: number;
  readonly startZ: number;
}

interface CandidateSpan {
  readonly score: number;
  readonly span: BridgeSpan;
}

function isSpacedFromCrossings(world: WorldState, x: number, z: number): boolean {
  for (const crossing of world.crossings) {
    const middle = crossingMiddle(crossing);

    if (Math.hypot(middle.x - x, middle.z - z) < MIN_CROSSING_SPACING) {
      return false;
    }
  }

  return true;
}

function isClearOfFalls(world: WorldState, x: number, z: number): boolean {
  return world.water.waterfalls.every((fall) => {
    return Math.hypot(fall.x - x, fall.z - z) >= WATERFALL_CLEARANCE;
  });
}

function marchToBank(
  world: WorldState,
  centerX: number,
  centerZ: number,
  dirX: number,
  dirZ: number
): { highestWater: number; landingX: number; landingZ: number; waterEdge: number } | null {
  let highestWater = Number.NEGATIVE_INFINITY;

  for (let distance = 0; distance <= MAX_HALF_SPAN; distance += MARCH_STEP) {
    const x = centerX + dirX * distance;
    const z = centerZ + dirZ * distance;
    const cell = world.grid.cellAt(x, z);

    if (cell < 0 || !world.isOnIsland(cell) || world.terrain.coastDistance[cell] < COAST_CLEARANCE) {
      return null;
    }

    if (world.isWater(cell)) {
      highestWater = Math.max(highestWater, world.terrain.waterSurface[cell]);

      continue;
    }

    const landingDistance = distance + LANDING_INSET;
    const landingX = centerX + dirX * landingDistance;
    const landingZ = centerZ + dirZ * landingDistance;
    const landingCell = world.grid.cellAt(landingX, landingZ);

    if (
      landingCell < 0 ||
      !world.isWalkable(landingCell) ||
      world.isWater(landingCell) ||
      world.isPool(landingCell) ||
      world.slope(landingCell) > BANK_SLOPE_LIMIT ||
      world.occupancy[landingCell] !== NO_BUILDING
    ) {
      return null;
    }

    return { highestWater, landingX, landingZ, waterEdge: distance };
  }

  return null;
}

function isBankBuildable(world: WorldState, x: number, z: number): boolean {
  const covered = footprintCells(world.grid, x, z, BRIDGE_FOOTPRINT);

  return covered.every((cell) => {
    return (
      world.isWalkable(cell) &&
      !world.isWater(cell) &&
      !world.isPool(cell) &&
      world.slope(cell) <= BANK_SLOPE_LIMIT &&
      world.occupancy[cell] === NO_BUILDING
    );
  });
}

function evaluateCrossingAt(
  tribe: Tribe,
  context: SocietyContext,
  centerX: number,
  centerZ: number,
  perpX: number,
  perpZ: number
): CandidateSpan | null {
  const { navigation, world } = context;
  const centerCell = world.grid.cellAt(centerX, centerZ);

  if (
    centerCell < 0 ||
    !world.isWater(centerCell) ||
    world.isBrook(centerCell) ||
    !isSpacedFromCrossings(world, centerX, centerZ) ||
    !isClearOfFalls(world, centerX, centerZ)
  ) {
    return null;
  }

  const first = marchToBank(world, centerX, centerZ, -perpX, -perpZ);
  const second = marchToBank(world, centerX, centerZ, perpX, perpZ);

  if (first === null || second === null) {
    return null;
  }

  const waterSpan = first.waterEdge + second.waterEdge;

  if (waterSpan < MIN_WATER_SPAN || waterSpan > MAX_WATER_SPAN) {
    return null;
  }

  const camp = campPoint(tribe);
  const pointA: Waypoint = { x: first.landingX, z: first.landingZ };
  const pointB: Waypoint = { x: second.landingX, z: second.landingZ };
  const walkToA = navigation.walkLength(camp, pointA);
  const walkToB = navigation.walkLength(camp, pointB);
  const nearIsA = walkToA <= walkToB;
  const near = nearIsA ? pointA : pointB;
  const far = nearIsA ? pointB : pointA;
  const nearWalk = nearIsA ? walkToA : walkToB;
  const straightToNear = Math.hypot(near.x - camp.x, near.z - camp.z);

  if (!Number.isFinite(nearWalk) || nearWalk > straightToNear * 1.8 + 100) {
    return null;
  }

  if (!isBankBuildable(world, near.x, near.z)) {
    return null;
  }

  const detour = navigation.walkLength(near, far);

  if (detour <= Math.max(DETOUR_THRESHOLD, waterSpan * DETOUR_MULTIPLE)) {
    return null;
  }

  const highestWater = Math.max(first.highestWater, second.highestWater);
  const deckFloor = highestWater + DECK_CLEARANCE;
  const startGround = world.heightAt(near.x, near.z);
  const endGround = world.heightAt(far.x, far.z);

  if (Math.abs(endGround - startGround) / Math.max(1, waterSpan + LANDING_INSET * 2) > 0.32) {
    return null;
  }

  const disconnectedBonus = Number.isFinite(detour) ? Math.min(180, detour * 0.18) : 260;
  const score = disconnectedBonus - straightToNear * 0.45 - waterSpan * 1.4;

  return {
    score,
    span: {
      endDeck: Math.max(endGround + 0.12, deckFloor),
      endX: far.x,
      endZ: far.z,
      startDeck: Math.max(startGround + 0.12, deckFloor),
      startX: near.x,
      startZ: near.z,
    },
  };
}

function pickBetterSpan(current: CandidateSpan | null, candidate: CandidateSpan | null): CandidateSpan | null {
  if (candidate === null) {
    return current;
  }

  if (current === null || candidate.score > current.score) {
    return candidate;
  }

  return current;
}

function bestCourseSpan(tribe: Tribe, context: SocietyContext): CandidateSpan | null {
  let best: CandidateSpan | null = null;

  for (const river of context.world.water.rivers) {
    const { points } = river;

    for (let index = 2; index < points.length - 2; index += 3) {
      const point = points[index];

      if (Math.hypot(point.x - tribe.campX, point.z - tribe.campZ) > BRIDGE_SEARCH_RADIUS) {
        continue;
      }

      const behind = points[index - 2];
      const ahead = points[index + 2];
      const tangentLength = Math.hypot(ahead.x - behind.x, ahead.z - behind.z);

      if (tangentLength >= 1e-3) {
        const perpX = -(ahead.z - behind.z) / tangentLength;
        const perpZ = (ahead.x - behind.x) / tangentLength;

        best = pickBetterSpan(best, evaluateCrossingAt(tribe, context, point.x, point.z, perpX, perpZ));
      }
    }
  }

  return best;
}

function bestRadialSpan(tribe: Tribe, context: SocietyContext): CandidateSpan | null {
  const { world } = context;
  let best: CandidateSpan | null = null;

  for (let ray = 0; ray < RADIAL_ANGLES; ray += 1) {
    const angle = (ray / RADIAL_ANGLES) * Math.PI * 2;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);

    for (let distance = 18; distance <= RADIAL_MAX; distance += RADIAL_STEP) {
      const x = tribe.campX + dirX * distance;
      const z = tribe.campZ + dirZ * distance;
      const cell = world.grid.cellAt(x, z);

      if (cell >= 0 && world.isWater(cell)) {
        best = pickBetterSpan(best, evaluateCrossingAt(tribe, context, x, z, dirX, dirZ));
        break;
      }
    }
  }

  return best;
}

function bestRiverSpan(tribe: Tribe, context: SocietyContext): BridgeSpan | null {
  const fromCourses = bestCourseSpan(tribe, context);

  if (fromCourses !== null) {
    return fromCourses.span;
  }

  const fromRays = bestRadialSpan(tribe, context);

  return fromRays === null ? null : fromRays.span;
}

export function bridgePlan(tribe: Tribe, context: SocietyContext, owned: readonly Building[]): BuildingPlan | null {
  const postponedUntil = tribe.postponed.bridge;

  if (
    !knows(tribe, "forestry") ||
    (postponedUntil !== undefined && postponedUntil > context.environment.day) ||
    owned.some((building) => {
      return building.kind === "bridge";
    })
  ) {
    return null;
  }

  const builtCount = context.world.crossings.filter((crossing) => {
    return crossing.kind === "bridge" && crossing.tribeId === tribe.id;
  }).length;

  if (builtCount >= MAX_BRIDGES_PER_TRIBE) {
    return null;
  }

  const span = bestRiverSpan(tribe, context);

  if (span === null) {
    return null;
  }

  return {
    bridgeSpan: span,
    depositId: NO_DEPOSIT,
    extent: 0,
    farthest: 0,
    kind: "bridge",
    nearest: 0,
    origin: { x: span.startX, z: span.startZ },
    replacesId: null,
  };
}

export function nextCrossingId(world: WorldState): number {
  return world.crossings.reduce((highest, crossing) => {
    return Math.max(highest, crossing.id + 1);
  }, 1);
}
