import { isFoodKind, RESOURCES, type ResourceKind } from "../../../content/resources.ts";
import type { CarriedItem } from "../../../world/agent-poses.ts";
import { beliefTravelMultiplier } from "../beliefs.ts";
import { takeUpJob } from "../decisions.ts";
import { isExpeditionSeason } from "../jobs/build-job.ts";
import { headTo, type Job, walk } from "../jobs/job.ts";
import { isCarryingAnything, isChild, walkSpeed } from "../person.ts";
import type { PersonTick, SocietyContext } from "../society-context.ts";
import { totalFood } from "../stock.ts";
import { learn, type Tribe, upcomingTechnology } from "../tribe.ts";
import { campDistance, campPoint, nearCamp } from "../tribe-places.ts";
import { eatRation, isBusy, rationsFor } from "./raids.ts";
import { type Relation, shiftStandingBy } from "./relations.ts";

const TRADE_COOLDOWN_DAYS = 2.5;
const TRADE_CHANCE_PER_DAY = 0.85;
const MINIMUM_TRADE_STANDING = 12;
const TRADE_STANDING_GAIN = 9;
const TRADE_KNOWLEDGE_GAIN = 22;
const TRADER_HEALTH = 0.65;
const TRADER_SPREAD = 4;
const MAXIMUM_TRADE_DISTANCE = 950;
const FOOD_SURPLUS_PER_PERSON = 3.2;
const FOOD_HUNGRY_PER_PERSON = 1.6;
const MATERIAL_TRADE_RESERVE = 14;
const METAL_TRADE_RESERVE = 4;
const ORE_TRADE_RESERVE = 6;

const TRADEABLE_GOODS: readonly ResourceKind[] = [
  "iron",
  "bronze",
  "copper",
  "ironOre",
  "tinOre",
  "copperOre",
  "pottery",
  "linen",
  "grain",
  "vegetables",
  "fruit",
  "fish",
  "meat",
  "berries",
  "stone",
  "wood",
];

interface TradeOffer {
  readonly amount: number;
  readonly resource: ResourceKind;
}

function carriedItemFor(resource: ResourceKind): CarriedItem {
  switch (resource) {
    case "berries":
      return "berries";
    case "clay":
    case "pottery":
      return "clay";
    case "copper":
    case "bronze":
    case "iron":
    case "copperOre":
    case "tinOre":
    case "ironOre":
      return "ore";
    case "fish":
      return "fish";
    case "fruit":
      return "fruit";
    case "grain":
    case "linen":
    case "vegetables":
      return "crops";
    case "meat":
      return "meat";
    case "stone":
      return "stone";
    default:
      return "wood";
  }
}

function spareAmount(tribe: Tribe, resource: ResourceKind): number {
  const held = tribe.stock[resource];

  if (isFoodKind(resource)) {
    const foodSurplus = totalFood(tribe.stock) - tribe.memberCount * FOOD_SURPLUS_PER_PERSON;

    if (foodSurplus < 4 || held < 4) {
      return 0;
    }

    return Math.min(8, Math.floor(Math.min(held * 0.4, foodSurplus * 0.45)));
  }

  const upcoming = upcomingTechnology(tribe);

  if (upcoming?.needs?.resource === resource) {
    const afterTech = held - upcoming.needs.amount - 2;

    return afterTech >= 2 ? Math.min(5, Math.floor(afterTech)) : 0;
  }

  const { group } = RESOURCES[resource];
  let reserve = MATERIAL_TRADE_RESERVE;

  if (group === "metal") {
    reserve = METAL_TRADE_RESERVE;
  } else if (group === "ore") {
    reserve = ORE_TRADE_RESERVE;
  }

  if (held <= reserve + 2) {
    return 0;
  }

  return Math.min(6, Math.floor((held - reserve) * 0.5));
}

function partnerNeedScore(partner: Tribe, resource: ResourceKind): number {
  const upcoming = upcomingTechnology(partner);

  if (upcoming?.needs?.resource === resource && partner.stock[resource] < upcoming.needs.amount) {
    return 10;
  }

  if (isFoodKind(resource)) {
    return totalFood(partner.stock) < partner.memberCount * FOOD_HUNGRY_PER_PERSON ? 6 : 1;
  }

  const { group } = RESOURCES[resource];

  if (group === "metal" && partner.stock[resource] < 2) {
    return 5;
  }

  if (group === "ore" && partner.stock[resource] < 4) {
    return 4;
  }

  return partner.stock[resource] < 12 ? 2.5 : 0;
}

function chooseOffer(sender: Tribe, partner: Tribe): TradeOffer | null {
  let best: TradeOffer | null = null;
  let bestScore = 0;

  for (const resource of TRADEABLE_GOODS) {
    const amount = spareAmount(sender, resource);

    if (amount < 2) {
      continue;
    }

    const score = partnerNeedScore(partner, resource) * amount;

    if (score > bestScore) {
      bestScore = score;
      best = { amount, resource };
    }
  }

  return best;
}

function returnGift(partner: Tribe, sender: Tribe, deliveredResource: ResourceKind): TradeOffer | null {
  for (const resource of TRADEABLE_GOODS) {
    if (resource === deliveredResource) {
      continue;
    }

    const amount = spareAmount(partner, resource);

    if (amount >= 2 && partnerNeedScore(sender, resource) > 0) {
      return { amount: Math.min(amount, 5), resource };
    }
  }

  return null;
}

function shareDiscoveryLore(sender: Tribe, partner: Tribe, context: SocietyContext): void {
  const senderGoal = upcomingTechnology(sender);

  if (senderGoal !== undefined && partner.technologies.has(senderGoal.id)) {
    learn(sender, TRADE_KNOWLEDGE_GAIN, context.rules);
  }

  const partnerGoal = upcomingTechnology(partner);

  if (partnerGoal !== undefined && sender.technologies.has(partnerGoal.id)) {
    learn(partner, TRADE_KNOWLEDGE_GAIN, context.rules);
  }
}

export function isTraderOnTheWay(traderId: number | null | undefined, context: SocietyContext): boolean {
  if (traderId === null || traderId === undefined) {
    return false;
  }

  const trader = context.people.findPerson(traderId);

  return trader?.isAlive === true && trader.job instanceof TraderJob;
}

export function considerTrade(relation: Relation, days: number, context: SocietyContext): void {
  const { day, season } = context.environment;

  if (
    relation.stance === "hostile" ||
    relation.stance === "wary" ||
    relation.standing < MINIMUM_TRADE_STANDING ||
    isTraderOnTheWay(relation.traderId, context) ||
    !isExpeditionSeason(season)
  ) {
    return;
  }

  const lastTrade = relation.lastTradeDay === undefined ? Number.NEGATIVE_INFINITY : relation.lastTradeDay;

  if (day - lastTrade < TRADE_COOLDOWN_DAYS) {
    return;
  }

  if (!context.rivalry.random.chance(1 - Math.exp(-TRADE_CHANCE_PER_DAY * days))) {
    return;
  }

  const first = context.people.findTribe(relation.first.tribeId);
  const second = context.people.findTribe(relation.second.tribeId);

  if (first === null || second === null || campDistance(first, second) > MAXIMUM_TRADE_DISTANCE) {
    return;
  }

  if (!context.navigation.isWithinWalk(campPoint(first), campPoint(second))) {
    return;
  }

  const firstOffer = chooseOffer(first, second);
  const secondOffer = chooseOffer(second, first);

  if (firstOffer !== null) {
    dispatchTrader(relation, first, second, firstOffer, context);

    return;
  }

  if (secondOffer !== null) {
    dispatchTrader(relation, second, first, secondOffer, context);
  }
}

function dispatchTrader(
  relation: Relation,
  sender: Tribe,
  partner: Tribe,
  offer: TradeOffer,
  context: SocietyContext
): void {
  const trader = context.people.membersOf(sender).find((person) => {
    return !(isChild(person) || isBusy(person) || isCarryingAnything(person)) && person.health > TRADER_HEALTH;
  });

  if (trader === undefined) {
    return;
  }

  const neededRations = rationsFor(campDistance(sender, partner), context.rules.life.hungerRate);

  if (totalFood(sender.stock) - (isFoodKind(offer.resource) ? offer.amount : 0) < neededRations + 2) {
    return;
  }

  sender.stock[offer.resource] -= offer.amount;
  relation.traderId = trader.id;
  takeUpJob(trader, sender, context, (tick) => {
    return new TraderJob(tick, partner, offer, Math.ceil(neededRations));
  });
}

function completeTrade(sender: Tribe, partner: Tribe, offer: TradeOffer, context: SocietyContext): void {
  const relation = context.rivalry.relations.find(sender.id, partner.id);

  partner.stock[offer.resource] += offer.amount;

  const reply = returnGift(partner, sender, offer.resource);

  if (reply !== null) {
    partner.stock[reply.resource] -= reply.amount;
    sender.stock[reply.resource] += reply.amount;
  }

  shareDiscoveryLore(sender, partner, context);

  if (relation !== null) {
    shiftStandingBy(relation, TRADE_STANDING_GAIN);
    relation.lastTradeDay = context.environment.day;
    relation.traderId = null;
  }

  const goodsName = RESOURCES[offer.resource].name.toLowerCase();
  const exchangeText =
    reply === null
      ? `${sender.name} brought ${goodsName} to trade with ${partner.name}`
      : `${sender.name} traded ${goodsName} for ${RESOURCES[reply.resource].name.toLowerCase()} with ${partner.name}`;

  context.chronicle.record({
    category: "gift",
    text: exchangeText,
    tribeId: sender.id,
    x: partner.campX,
    z: partner.campZ,
  });
}

class TraderJob implements Job {
  readonly carried: CarriedItem;
  readonly isExpedition = true;
  readonly kind = "trade";
  readonly #offer: TradeOffer;
  readonly #partnerId: number;
  #rations: number;

  constructor(tick: PersonTick, partner: Tribe, offer: TradeOffer, rations: number) {
    this.carried = carriedItemFor(offer.resource);
    this.#offer = offer;
    this.#partnerId = partner.id;
    this.#rations = rations;
    headTo(tick.person, nearCamp(partner, TRADER_SPREAD, tick.context.rivalry.random), tick.context);
  }

  cancel(tribe: Tribe): void {
    tribe.stock[this.#offer.resource] += this.#offer.amount;
  }

  update(tick: PersonTick): Job | null {
    const { person, tribe } = tick;
    const partner = tick.context.people.findTribe(this.#partnerId);

    if (partner === null) {
      this.cancel(tribe);

      return null;
    }

    const relation = tick.context.rivalry.relations.find(tribe.id, partner.id);

    if (relation !== null && relation.stance === "hostile") {
      this.cancel(tribe);

      return null;
    }

    this.#rations = eatRation(person, this.#rations);

    const speed = walkSpeed(person) * beliefTravelMultiplier(tribe);

    if (!walk(tick, speed)) {
      return this;
    }

    completeTrade(tribe, partner, this.#offer, tick.context);

    return null;
  }
}
