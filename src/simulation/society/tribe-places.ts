import { type BuildingKind, isLitCampfire } from "../../content/buildings.ts";
import { FULL_TURN } from "../../shared/math.ts";
import type { RandomSource } from "../../shared/random.ts";
import { aroundPoint, type Waypoint } from "../agents/navigation.ts";
import { type Building, type BuildingSystem, isComplete } from "./buildings.ts";
import type { Person } from "./person.ts";
import type { Tribe } from "./tribe.ts";

export const GOLDEN_ANGLE = 2.399;

const HOME_SPREAD = 1;
const NEAREST_SLEEPER = 5;
const SLEEPING_RINGS = 4;
const SLEEPING_RING_GAP = 1.5;

export function campPoint(tribe: Tribe): Waypoint {
  return { x: tribe.campX, z: tribe.campZ };
}

export function campDistance(first: Tribe, second: Tribe): number {
  return Math.hypot(first.campX - second.campX, first.campZ - second.campZ);
}

export function nearPoint(center: Waypoint, spread: number, random: RandomSource): Waypoint {
  return { x: center.x + random.signed() * spread, z: center.z + random.signed() * spread };
}

export function nearCamp(tribe: Tribe, spread: number, random: RandomSource): Waypoint {
  return nearPoint(campPoint(tribe), spread, random);
}

export function campfireOf(tribe: Tribe, buildings: BuildingSystem): Building | null {
  return buildings.find(tribe.buildings.campfireId);
}

export function litCampfireOf(tribe: Tribe, buildings: BuildingSystem): Building | null {
  const campfire = campfireOf(tribe, buildings);

  if (campfire === null || !isLitCampfire(campfire)) {
    return null;
  }

  return campfire;
}

export function completedBuilding(buildings: BuildingSystem, id: number | null): Building | null {
  const building = buildings.find(id);

  if (building === null || !isComplete(building)) {
    return null;
  }

  return building;
}

function matchedBuilding(
  buildings: BuildingSystem,
  id: number | null,
  predicate: (building: Building) => boolean
): Building | null {
  const building = buildings.find(id);

  if (building !== null && predicate(building)) {
    return building;
  }

  return null;
}

export function findTribeBuilding(
  tribe: Tribe,
  buildings: BuildingSystem,
  predicate: (building: Building) => boolean
): Building | null {
  const { campfireId, shelterIds, storehouseId, structureIds, totemId } = tribe.buildings;

  const campfire = matchedBuilding(buildings, campfireId, predicate);

  if (campfire !== null) {
    return campfire;
  }

  const storehouse = matchedBuilding(buildings, storehouseId, predicate);

  if (storehouse !== null) {
    return storehouse;
  }

  const totem = matchedBuilding(buildings, totemId, predicate);

  if (totem !== null) {
    return totem;
  }

  for (const shelterId of shelterIds) {
    const shelter = matchedBuilding(buildings, shelterId, predicate);

    if (shelter !== null) {
      return shelter;
    }
  }

  for (const structureId of structureIds) {
    const structure = matchedBuilding(buildings, structureId, predicate);

    if (structure !== null) {
      return structure;
    }
  }

  return null;
}

export function forEachTribeBuilding(
  tribe: Tribe,
  buildings: BuildingSystem,
  visit: (building: Building) => void
): void {
  findTribeBuilding(tribe, buildings, (building) => {
    visit(building);

    return false;
  });
}

export function tribeBuildings(tribe: Tribe, buildings: BuildingSystem): Building[] {
  const found: Building[] = [];

  forEachTribeBuilding(tribe, buildings, (building) => {
    found.push(building);
  });

  return found;
}

export function completedOfKind(tribe: Tribe, buildings: BuildingSystem, kind: BuildingKind): Building | null {
  return findTribeBuilding(tribe, buildings, (candidate) => {
    return candidate.kind === kind && isComplete(candidate);
  });
}

export function sleepingSpot(person: Person, tribe: Tribe, buildings: BuildingSystem, random: RandomSource): Waypoint {
  const home = completedBuilding(buildings, person.homeId);

  if (home !== null) {
    return nearPoint(home, HOME_SPREAD, random);
  }

  const angle = (person.id * GOLDEN_ANGLE) % FULL_TURN;
  const distance = NEAREST_SLEEPER + (person.id % SLEEPING_RINGS) * SLEEPING_RING_GAP;
  const center = fireOrCamp(tribe, buildings);

  return aroundPoint(center, distance, angle);
}

function fireOrCamp(tribe: Tribe, buildings: BuildingSystem): Waypoint {
  const campfire = litCampfireOf(tribe, buildings);

  if (campfire === null) {
    return campPoint(tribe);
  }

  return campfire;
}
