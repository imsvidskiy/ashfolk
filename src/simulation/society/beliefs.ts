import { BELIEF_KINDS, BELIEFS, type BeliefKind } from "../../content/beliefs.ts";
import { isLitCampfire } from "../../content/buildings.ts";
import type { SocietyContext } from "./society-context.ts";
import { knows, MAXIMUM_FAITH, type Tribe } from "./tribe.ts";
import { completedBuilding, completedOfKind } from "./tribe-places.ts";

const ADOPTION_THRESHOLD = 3.5;
const FARM_AFFINITY_PER_DAY = 0.28;
const FIRE_AFFINITY_PER_DAY = 0.24;
const STORM_AFFINITY_PER_DAY = 0.36;
const STONE_AFFINITY_PER_DAY = 0.26;
const SKY_STORM_FAITH_PER_DAY = 1.4;
const DEVOTED_POWER_FAITH = 4;

type BeliefAffinities = Record<BeliefKind, number>;

function emptyBeliefAffinities(): BeliefAffinities {
  return { earth: 0, flame: 0, sky: 0, stone: 0 };
}

function affinitiesOf(tribe: Tribe): BeliefAffinities {
  if (tribe.beliefAffinities === undefined) {
    tribe.beliefAffinities = emptyBeliefAffinities();
  }

  return tribe.beliefAffinities;
}

export function beliefOf(tribe: Tribe): BeliefKind | null {
  return tribe.belief === undefined ? null : tribe.belief;
}

export function addBeliefAffinity(tribe: Tribe, kind: BeliefKind, amount: number): void {
  if (amount <= 0) {
    return;
  }

  const affinities = affinitiesOf(tribe);

  affinities[kind] += amount;

  if (beliefOf(tribe) === kind) {
    tribe.faith = Math.min(MAXIMUM_FAITH, tribe.faith + Math.min(DEVOTED_POWER_FAITH, amount * 1.5));
  }
}

export function nudgeBeliefNear(
  context: SocietyContext,
  x: number,
  z: number,
  radius: number,
  kind: BeliefKind,
  amount: number
): void {
  const reach = Math.max(180, radius * 2);

  for (const tribe of context.people.tribes()) {
    const distance = Math.hypot(tribe.campX - x, tribe.campZ - z);

    if (distance <= reach) {
      addBeliefAffinity(tribe, kind, amount * (1 - distance / (reach * 1.4)));
    }
  }
}

function chooseDominantBelief(affinities: BeliefAffinities): BeliefKind | null {
  let chosen: BeliefKind | null = null;
  let highest = ADOPTION_THRESHOLD;

  for (const kind of BELIEF_KINDS) {
    if (affinities[kind] >= highest) {
      highest = affinities[kind];
      chosen = kind;
    }
  }

  return chosen;
}

export function updateBeliefs(tribe: Tribe, days: number, context: SocietyContext): void {
  const affinities = affinitiesOf(tribe);
  const { buildings, environment, hazards } = context;

  if (tribe.fields.length > 0 || tribe.plots.length > 0) {
    affinities.earth += days * FARM_AFFINITY_PER_DAY * Math.min(2, 0.6 + tribe.fields.length * 0.2);
  }

  const campfire = completedBuilding(buildings, tribe.buildings.campfireId);
  const hasLitFire = campfire !== null && isLitCampfire(campfire);
  const hasSmelter = completedOfKind(tribe, buildings, "smelter") !== null;

  if (hasLitFire || hasSmelter || hazards.isFireAround(tribe.campX, tribe.campZ)) {
    affinities.flame += days * FIRE_AFFINITY_PER_DAY * (hasSmelter ? 1.6 : 1);
  }

  if (environment.precipitation > 0.25 || environment.windSpeed > 26) {
    affinities.sky += days * STORM_AFFINITY_PER_DAY;

    if (beliefOf(tribe) === "sky") {
      tribe.faith = Math.min(MAXIMUM_FAITH, tribe.faith + days * SKY_STORM_FAITH_PER_DAY);
    }
  }

  const hasMine = completedOfKind(tribe, buildings, "mine") !== null;

  if (hasMine || knows(tribe, "masonry") || tribe.stock.stone >= 8) {
    affinities.stone += days * STONE_AFFINITY_PER_DAY * (hasMine ? 1.6 : 1);
  }

  if (beliefOf(tribe) !== null || !knows(tribe, "totem")) {
    return;
  }

  const totem = completedOfKind(tribe, buildings, "totem");

  if (totem === null) {
    return;
  }

  const adopted = chooseDominantBelief(affinities);

  if (adopted === null) {
    return;
  }

  tribe.belief = adopted;
  context.chronicle.record({
    category: "era",
    text: `${tribe.name} dedicated their totem to the ${BELIEFS[adopted].name}`,
    tribeId: tribe.id,
    x: totem.x,
    z: totem.z,
  });
}

export function beliefLearningMultiplier(tribe: Tribe): number {
  return beliefOf(tribe) === "flame" ? 1.16 : 1;
}

export function beliefCropMultiplier(tribe: Tribe): number {
  return beliefOf(tribe) === "earth" ? 1.22 : 1;
}

export function beliefHealingMultiplier(tribe: Tribe): number {
  return beliefOf(tribe) === "earth" ? 1.35 : 1;
}

export function beliefTravelMultiplier(tribe: Tribe): number {
  return beliefOf(tribe) === "sky" ? 1.14 : 1;
}

export function beliefBuildMultiplier(tribe: Tribe): number {
  return beliefOf(tribe) === "stone" ? 1.2 : 1;
}

export function beliefBraveryBonus(tribe: Tribe): number {
  return beliefOf(tribe) === "stone" ? 0.16 : 0;
}
