import type { ResourceAmounts } from "../../content/resources.ts";
import { isWinter } from "../../content/seasons.ts";
import type { Building } from "./buildings.ts";
import { constructionNeeds } from "./construction.ts";
import { ERA_WORK_OPTIONS } from "./era-work.ts";
import { type FieldTask, fieldTask, neediestField } from "./farming.ts";
import { BuildJob, isExpeditionSeason, isFarSite } from "./jobs/build-job.ts";
import { findTree } from "./jobs/chop-job.ts";
import { FarmJob } from "./jobs/farm-job.ts";
import { findFishingSpot } from "./jobs/fish-job.ts";
import { findBerries } from "./jobs/gather-job.ts";
import { findGame } from "./jobs/hunt-job.ts";
import type { Job, JobKind } from "./jobs/job.ts";
import { PrayJob } from "./jobs/pray-job.ts";
import { TendJob } from "./jobs/tend-job.ts";
import { isElder } from "./person.ts";
import type { PersonTick } from "./society-context.ts";
import { amountOf, totalFood } from "./stock.ts";
import { knows } from "./tribe.ts";
import { completedBuilding } from "./tribe-places.ts";
import { hasWeaponsToHunt } from "./weapons.ts";
import { foodNeed, isWorthIt, type WorkOffer, type WorkOption } from "./work-needs.ts";

const BUILD_WEIGHT = 6;
const LOW_CAMPFIRE_FUEL = 0.45;
const ELDER_HEAVY_WORK = 0.25;
const HEAVY_WORK: ReadonlySet<JobKind> = new Set(["chop", "hunt", "mine"]);
const BASE_WOOD = 6;
const CRAFTING_WOOD = 8;
const SMALLEST_WOOD_NEED = 0.1;
const FIELD_TASK_WEIGHTS: Readonly<Record<FieldTask, number>> = { harvest: 3.6, sow: 2.6, tend: 1 };
const FIRE_WOOD = 4;
const LARGEST_BUILDING_PARTY = 4;
const EXPEDITION_MEALS_PER_PERSON = 2;
const COLD_SEASON_FIRE_WOOD = 12;
const AUTUMN = 2;

const WORK_OPTIONS: readonly WorkOption[] = [
  {
    kind: "build",
    offer: (tick) => {
      const site = constructionSite(tick);

      if (site === null) {
        return null;
      }

      if (isFarSite(tick.tribe, site)) {
        const isUnprovisioned = totalFood(tick.tribe.stock) < tick.tribe.memberCount * EXPEDITION_MEALS_PER_PERSON;

        if (
          !isExpeditionSeason(tick.context.environment.season) ||
          expeditionBuilders(tick) >= LARGEST_BUILDING_PARTY ||
          isUnprovisioned
        ) {
          return null;
        }
      }

      return {
        start: () => {
          return new BuildJob(tick, site);
        },
        weight: BUILD_WEIGHT,
      };
    },
  },
  {
    kind: "tend",
    offer: (tick) => {
      const campfire = completedBuilding(tick.context.buildings, tick.tribe.buildings.campfireId);

      if (campfire === null || campfire.fuel >= LOW_CAMPFIRE_FUEL || tick.tribe.stock.wood < 1) {
        return null;
      }

      return {
        start: () => {
          return new TendJob(tick, campfire);
        },
        weight: 9,
      };
    },
  },
  {
    kind: "gather",
    offer: (tick) => {
      if (isWinter(tick.context.environment.season) || !isWorthIt(tick, "berries")) {
        return null;
      }

      return {
        start: () => {
          return findBerries(tick);
        },
        weight: 4 * foodNeed(tick),
      };
    },
  },
  {
    kind: "hunt",
    offer: (tick) => {
      const isArmed = tick.person.weapon !== null || hasWeaponsToHunt(tick.tribe);

      if (!(knows(tick.tribe, "spear") && isArmed && isWorthIt(tick, "game"))) {
        return null;
      }

      return {
        start: () => {
          return findGame(tick);
        },
        weight: 3.2 * foodNeed(tick) + (isWinter(tick.context.environment.season) ? 1.5 : 0),
      };
    },
  },
  {
    kind: "fish",
    offer: (tick) => {
      if (!(knows(tick.tribe, "fishing") && isWorthIt(tick, "fish"))) {
        return null;
      }

      return {
        start: () => {
          return findFishingSpot(tick);
        },
        weight: 2.6 * foodNeed(tick),
      };
    },
  },
  {
    kind: "farm",
    offer: (tick) => {
      const { season } = tick.context.environment;

      const field = neediestField(tick.tribe, season);
      const task = field === null ? null : fieldTask(tick.tribe, field, season);

      if (field === null || task === null) {
        return null;
      }

      return {
        start: () => {
          return new FarmJob(tick, field);
        },
        weight: FIELD_TASK_WEIGHTS[task],
      };
    },
  },
  {
    kind: "chop",
    offer: (tick, construction) => {
      if (!isWorthIt(tick, "wood")) {
        return null;
      }

      return {
        start: () => {
          return findTree(tick);
        },
        weight: 3.4 * woodNeed(tick, construction),
      };
    },
  },
  {
    kind: "pray",
    offer: (tick) => {
      const totem = completedBuilding(tick.context.buildings, tick.tribe.buildings.totemId);

      if (totem === null) {
        return null;
      }

      return {
        start: () => {
          return new PrayJob(tick, totem);
        },
        weight: isElder(tick.person) ? 2 : 0.4,
      };
    },
  },
  ...ERA_WORK_OPTIONS,
];

function expeditionBuilders(tick: PersonTick): number {
  return tick.context.people.membersOf(tick.tribe).filter((member) => {
    return member.job?.kind === "build" && member.job.isExpedition === true;
  }).length;
}

function constructionSite(tick: PersonTick): Building | null {
  return tick.context.buildings.find(tick.tribe.buildings.constructionSiteId);
}

function fireWoodReserve(season: number): number {
  if (season >= AUTUMN) {
    return COLD_SEASON_FIRE_WOOD;
  }

  return FIRE_WOOD;
}

function woodNeed(tick: PersonTick, construction: ResourceAmounts): number {
  const { tribe } = tick;

  const fireWood = knows(tribe, "fire") ? fireWoodReserve(tick.context.environment.season) : 0;
  const craftWood = knows(tribe, "pottery") ? CRAFTING_WOOD : 0;

  const wanted = BASE_WOOD + amountOf(construction, "wood") + fireWood + craftWood;

  return Math.max(SMALLEST_WOOD_NEED, 1 - tribe.stock.wood / wanted);
}

export function chooseWork(tick: PersonTick): Job | null {
  const construction = constructionNeeds(tick.tribe, tick.context);

  const weighted: WorkOffer[] = [];
  let totalWeight = 0;

  for (const option of WORK_OPTIONS) {
    const offer = option.offer(tick, construction);

    if (offer === null || offer.weight <= 0) {
      continue;
    }

    const weight = isElder(tick.person) && HEAVY_WORK.has(option.kind) ? offer.weight * ELDER_HEAVY_WORK : offer.weight;

    weighted.push({ start: offer.start, weight });
    totalWeight += weight;
  }

  if (totalWeight <= 0) {
    return null;
  }

  let remaining = tick.context.random.next() * totalWeight;

  for (const candidate of weighted) {
    remaining -= candidate.weight;

    if (remaining <= 0) {
      return candidate.start();
    }
  }

  return null;
}
