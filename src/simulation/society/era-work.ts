import { DEPOSITS, MINED_DEPOSIT_KINDS, type MinedDepositKind } from "../../content/deposits.ts";
import type { RecipeId } from "../../content/recipes.ts";
import type { ResourceAmounts } from "../../content/resources.ts";
import { isWinter } from "../../content/seasons.ts";
import { type Building, isComplete } from "./buildings.ts";
import { mineFor } from "./camp-plan.ts";
import { isExpeditionSeason } from "./jobs/build-job.ts";
import { findClay } from "./jobs/clay-job.ts";
import { CraftJob } from "./jobs/craft-job.ts";
import { pickFruitFrom } from "./jobs/gather-job.ts";
import { MineJob } from "./jobs/mine-job.ts";
import { freeSpot, PlantJob } from "./jobs/plant-job.ts";
import { carriedAmount } from "./person.ts";
import { ripestFruitTree } from "./plots.ts";
import type { PersonTick } from "./society-context.ts";
import { amountOf } from "./stock.ts";
import { knows } from "./tribe.ts";
import { foodNeed, isWorthIt, type WorkOption } from "./work-needs.ts";
import { chooseCraft } from "./workshops.ts";

export const ERA_WORK_OPTIONS: readonly WorkOption[] = [
  {
    kind: "clay",
    offer: (tick, construction) => {
      const { season } = tick.context.environment;

      const wanted = clayWanted(tick, construction);

      if (!knows(tick.tribe, "pottery") || wanted <= 0 || !isWorthIt(tick, "clay") || !isExpeditionSeason(season)) {
        return null;
      }

      const weight = 2.2 * Math.max(0, 1 - tick.tribe.stock.clay / wanted);

      if (weight <= 0) {
        return null;
      }

      return {
        start: () => {
          return findClay(tick);
        },
        weight,
      };
    },
  },
  {
    kind: "mine",
    offer: (tick) => {
      if (!isExpeditionSeason(tick.context.environment.season)) {
        return null;
      }

      const ore = neediestOre(tick);

      if (ore === null) {
        return null;
      }

      return {
        start: () => {
          return new MineJob(tick, ore.mine, ore.kind);
        },
        weight: 2.4 * ore.need,
      };
    },
  },
  {
    kind: "craft",
    offer: (tick, construction) => {
      const order = chooseCraft(tick.tribe, tick.context, construction);

      if (order === null) {
        return null;
      }

      return {
        start: () => {
          return new CraftJob(tick, order);
        },
        weight: CRAFT_WEIGHTS[order.recipe],
      };
    },
  },
  {
    kind: "plant",
    offer: (tick) => {
      if (isWinter(tick.context.environment.season)) {
        return null;
      }

      const spot = freeSpot(tick);

      if (spot === null) {
        return null;
      }

      return {
        start: () => {
          return new PlantJob(tick, spot);
        },
        weight: 1.3,
      };
    },
  },
  {
    kind: "pick",
    offer: (tick) => {
      const tree = ripestFruitTree(tick.tribe, tick.context.world);

      if (tree === null) {
        return null;
      }

      return {
        start: () => {
          return pickFruitFrom(tick, tree);
        },
        weight: 3 * foodNeed(tick) + 0.6,
      };
    },
  },
];

const ORE_TARGETS: Readonly<Record<MinedDepositKind, number>> = { copper: 14, iron: 14, tin: 9 };
const POTTERY_CLAY = 6;
const POTTERY_STOCK = 12;
const MINERS_SHARE = 8;
const CRAFT_WEIGHTS: Readonly<Record<RecipeId, number>> = {
  arrows: 0.8,
  bows: 0.8,
  bronze: 2.4,
  copper: 2.4,
  iron: 2.4,
  pottery: 2,
  spears: 1,
  tools: 2.6,
};

interface WorkingMine {
  readonly kind: MinedDepositKind;
  readonly mine: Building;
}

interface OreNeed extends WorkingMine {
  readonly need: number;
}

function clayWanted(tick: PersonTick, construction: ResourceAmounts): number {
  const { tribe } = tick;

  const forPottery = tribe.stock.pottery < POTTERY_STOCK ? POTTERY_CLAY : 0;

  return amountOf(construction, "clay") + forPottery;
}

function workingMines(tick: PersonTick): WorkingMine[] {
  const mines: WorkingMine[] = [];

  for (const kind of MINED_DEPOSIT_KINDS) {
    const mine = mineFor(tick.tribe, tick.context, kind);

    if (mine !== null && isComplete(mine)) {
      mines.push({ kind, mine });
    }
  }

  return mines;
}

function oreOnTheWay(tick: PersonTick): Record<MinedDepositKind, number> {
  const onTheWay: Record<MinedDepositKind, number> = { copper: 0, iron: 0, tin: 0 };

  for (const person of tick.context.people.membersOf(tick.tribe)) {
    for (const kind of MINED_DEPOSIT_KINDS) {
      const minerShare = person.job instanceof MineJob && person.job.ore === kind ? MINERS_SHARE : 0;

      onTheWay[kind] = onTheWay[kind] + carriedAmount(person, DEPOSITS[kind].resource) + minerShare;
    }
  }

  return onTheWay;
}

function neediestOre(tick: PersonTick): OreNeed | null {
  const mines = workingMines(tick);

  if (mines.length === 0) {
    return null;
  }

  const onTheWay = oreOnTheWay(tick);

  let neediest: OreNeed | null = null;

  for (const { kind, mine } of mines) {
    const stocked = tick.tribe.stock[DEPOSITS[kind].resource] + onTheWay[kind];
    const need = Math.max(0, 1 - stocked / ORE_TARGETS[kind]);

    if (need > (neediest === null ? 0 : neediest.need)) {
      neediest = { kind, mine, need };
    }
  }

  return neediest;
}
