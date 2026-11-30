import { clamp } from "../../shared/math.ts";
import { type DeathCause, isChild, NEED_SECONDS, type Person, sicknessOf, YEARS_PER_DAY } from "./person.ts";
import type { PersonTick } from "./society-context.ts";
import { chillPerDay, isSheltered } from "./warmth.ts";

const CHILD_HUNGER_RATE = 0.75;
const ADULT_HUNGER_RATE = 0.95;
const SLEEP_RECOVERY_PER_DAY = 2.8;
const TIREDNESS_PER_DAY = 1;
const FIRESIDE_WARMING = 3;
const NATURAL_WARMING = 1;
const STARVING = 0.95;
const STARVATION_DAMAGE = 0.9;
const FREEZING = 0.06;
const FREEZING_DAMAGE_PER_DAY = 0.8;
const WELL_FED = 0.7;
const WARM_ENOUGH = 0.3;
const HEALING_PER_DAY = 0.5;
const BURNING_GROUND = 0.2;
const BURN_DAMAGE_PER_SECOND = 0.12;
const SICKNESS_RECOVERY_PER_DAY = 0.26;
const SICKNESS_WORSENING_PER_DAY = 0.16;
const SEVERE_SICKNESS = 0.42;
const SICKNESS_DAMAGE_PER_DAY = 0.6;

export function updateNeeds(tick: PersonTick, days: number): DeathCause | null {
  const { person } = tick;

  const needSeconds = tick.context.environment.isTimeFrozen ? 0 : tick.seconds;

  const isAsleep = person.pose === "sleep";
  const hungerRate = isChild(person) ? CHILD_HUNGER_RATE : ADULT_HUNGER_RATE;

  const hungerGain = (needSeconds / NEED_SECONDS) * hungerRate * tick.context.rules.life.hungerRate;
  const energyChange = days * (isAsleep ? SLEEP_RECOVERY_PER_DAY : -TIREDNESS_PER_DAY);

  person.hunger = Math.min(1, person.hunger + hungerGain);
  person.energy = clamp(person.energy + energyChange, 0, 1);
  updateWarmth(tick, days, isAsleep);
  updateHealth(person, needSeconds, days);
  sufferFlames(tick);
  person.age += days * YEARS_PER_DAY;

  return causeOfDeath(person);
}

function updateWarmth(tick: PersonTick, days: number, isAsleep: boolean): void {
  const { person } = tick;

  const chill = chillPerDay(tick);

  if (chill <= 0) {
    person.warmth = Math.min(1, person.warmth + days * NATURAL_WARMING);

    return;
  }

  if (isSheltered(tick, isAsleep)) {
    person.warmth = Math.min(1, person.warmth + days * FIRESIDE_WARMING);

    return;
  }

  person.warmth = Math.max(0, person.warmth - days * chill);
}

function updateHealth(person: Person, needSeconds: number, days: number): void {
  if (person.hunger > STARVING) {
    person.health -= (needSeconds / NEED_SECONDS) * STARVATION_DAMAGE;
  }

  if (person.warmth < FREEZING) {
    person.health -= days * FREEZING_DAMAGE_PER_DAY;
  }

  const sickness = sicknessOf(person);

  if (sickness > 0) {
    if (person.hunger < 0.55 && person.warmth > 0.45) {
      person.sickness = Math.max(0, sickness - days * SICKNESS_RECOVERY_PER_DAY);
    } else if (sickness >= 0.25) {
      person.sickness = Math.min(1, sickness + days * SICKNESS_WORSENING_PER_DAY);
    }

    if (person.sickness > SEVERE_SICKNESS) {
      const severity = (person.sickness - SEVERE_SICKNESS) / (1 - SEVERE_SICKNESS);

      person.health -= days * SICKNESS_DAMAGE_PER_DAY * severity;
    }
  }

  if (person.hunger < WELL_FED && person.warmth > WARM_ENOUGH && sicknessOf(person) <= SEVERE_SICKNESS) {
    person.health = Math.min(1, person.health + days * HEALING_PER_DAY);
  }
}

function sufferFlames(tick: PersonTick): void {
  const fire = fireUnder(tick);

  if (fire <= BURNING_GROUND) {
    return;
  }

  tick.person.health -= tick.seconds * BURN_DAMAGE_PER_SECOND * (0.5 + fire);
}

export function isStandingInFire(tick: PersonTick): boolean {
  return fireUnder(tick) > BURNING_GROUND;
}

function fireUnder(tick: PersonTick): number {
  const { world } = tick.context;

  const cell = world.grid.cellAt(tick.person.mover.x, tick.person.mover.z);

  if (cell < 0) {
    return 0;
  }

  return world.fields.fire[cell];
}

function causeOfDeath(person: Person): DeathCause | null {
  if (person.health <= 0) {
    return weakestNeed(person);
  }

  if (person.age > person.lifespan) {
    return "age";
  }

  return null;
}

function weakestNeed(person: Person): DeathCause {
  if (person.hunger > STARVING) {
    return "hunger";
  }

  if (person.warmth < FREEZING) {
    return "cold";
  }

  if (sicknessOf(person) >= SEVERE_SICKNESS) {
    return "sickness";
  }

  return "fire";
}
