import { hashToUnit } from "../../shared/math.ts";
import { housingCapacity } from "./housing.ts";
import { type Person, sicknessOf } from "./person.ts";
import type { SocietyContext } from "./society-context.ts";
import type { Tribe } from "./tribe.ts";

const CONTAGION_DISTANCE = 16;
const CONTAGION_PER_DAY = 0.28;
const OUTBREAK_PER_DAY = 0.16;
const INFECTIOUS_LEVEL = 0.3;
const INITIAL_CONTAGION = 0.34;
const INITIAL_OUTBREAK = 0.48;
const OUTBREAK_SALT = 41.7;
const CONTAGION_SALT = 83.3;

function campHardship(tribe: Tribe, members: readonly Person[], context: SocietyContext): number {
  if (members.length === 0) {
    return 0;
  }

  let chilled = 0;
  let hungry = 0;

  for (const person of members) {
    if (person.warmth < 0.5) {
      chilled += 1;
    }

    if (person.hunger > 0.65) {
      hungry += 1;
    }
  }

  const capacity = housingCapacity(tribe, context.buildings);
  const overcrowding = Math.max(0, members.length - Math.max(8, capacity + 3)) * 0.12;
  const dampChill = context.environment.precipitation > 0.35 && context.environment.airTemperatureOffset < 2 ? 0.25 : 0;

  return (chilled / members.length) * 0.9 + (hungry / members.length) * 0.7 + overcrowding + dampChill;
}

export function updateCampSickness(
  tribe: Tribe,
  members: readonly Person[],
  days: number,
  context: SocietyContext
): void {
  const rate = context.rules.life.sickness;

  if (rate <= 0 || members.length === 0) {
    return;
  }

  const step = Math.floor(context.environment.day * 4);
  const infectious = members.filter((person) => {
    return sicknessOf(person) >= INFECTIOUS_LEVEL;
  });

  if (infectious.length > 0) {
    const chance = 1 - Math.exp(-CONTAGION_PER_DAY * days * rate);

    for (const person of members) {
      if (sicknessOf(person) > 0.05) {
        continue;
      }

      const isClose = infectious.some((carrier) => {
        return Math.hypot(carrier.mover.x - person.mover.x, carrier.mover.z - person.mover.z) <= CONTAGION_DISTANCE;
      });

      if (isClose && hashToUnit(person.id, step, CONTAGION_SALT) < chance) {
        person.sickness = INITIAL_CONTAGION;
      }
    }

    return;
  }

  const hardship = campHardship(tribe, members, context);

  if (hardship <= 0.12) {
    return;
  }

  const outbreakChance = 1 - Math.exp(-OUTBREAK_PER_DAY * hardship * days * rate);

  if (hashToUnit(tribe.id, step, OUTBREAK_SALT) >= outbreakChance) {
    return;
  }

  const patient = members.reduce((weakest, candidate) => {
    const candidateStrain = candidate.hunger + (1 - candidate.warmth);
    const weakestStrain = weakest.hunger + (1 - weakest.warmth);

    return candidateStrain > weakestStrain ? candidate : weakest;
  });

  patient.sickness = Math.max(sicknessOf(patient), INITIAL_OUTBREAK);
  context.chronicle.record({
    category: "warning",
    text: `Illness broke out among ${tribe.name}`,
    tribeId: tribe.id,
    x: tribe.campX,
    z: tribe.campZ,
  });
}
