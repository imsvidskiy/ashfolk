import { faceTowards } from "../../agents/movement.ts";
import { beliefHealingMultiplier } from "../beliefs.ts";
import { type Person, sicknessOf, walkSpeed } from "../person.ts";
import type { PersonTick } from "../society-context.ts";
import { headTo, type Job, standStill, walk } from "./job.ts";

const PATIENT_REACH = 140;
const BEDSIDE_DISTANCE = 2.6;
const RETARGET_DISTANCE = 4;
const HEAL_SECONDS = 8;
const SICKNESS_THRESHOLD = 0.18;
const BASE_SICKNESS_RELIEF = 0.55;
const BASE_HEALTH_RELIEF = 0.28;
const HERB_COST = 0.4;
const HERB_STOCK_RESERVE = 4;
const HERB_BONUS = 1.25;

function isBeingTended(patientId: number, tick: PersonTick): boolean {
  return tick.context.people.membersOf(tick.tribe).some((member) => {
    return member.id !== tick.person.id && member.job instanceof HealJob && member.job.patientId === patientId;
  });
}

export function neediestPatient(tick: PersonTick): Person | null {
  const { person, tribe } = tick;

  let chosen: Person | null = null;
  let worstSickness = SICKNESS_THRESHOLD;

  for (const member of tick.context.people.membersOf(tribe)) {
    const severity = sicknessOf(member);

    if (
      member.id === person.id ||
      severity < worstSickness ||
      Math.hypot(member.mover.x - tribe.campX, member.mover.z - tribe.campZ) > PATIENT_REACH ||
      isBeingTended(member.id, tick)
    ) {
      continue;
    }

    worstSickness = severity;
    chosen = member;
  }

  return chosen;
}

export function findHealingWork(tick: PersonTick): HealJob | null {
  const patient = neediestPatient(tick);

  if (patient === null) {
    return null;
  }

  return new HealJob(tick, patient);
}

export class HealJob implements Job {
  readonly kind = "heal";
  readonly patientId: number;
  #goalX: number;
  #goalZ: number;
  #tendedSeconds = 0;

  constructor(tick: PersonTick, patient: Person) {
    this.patientId = patient.id;
    this.#goalX = patient.mover.x;
    this.#goalZ = patient.mover.z;
    headTo(tick.person, { x: this.#goalX, z: this.#goalZ }, tick.context);
  }

  update(tick: PersonTick): Job | null {
    const { person, tribe } = tick;
    const patient = tick.context.people.findPerson(this.patientId);

    if (patient === null || !patient.isAlive || sicknessOf(patient) <= 0.02) {
      return null;
    }

    const distance = Math.hypot(patient.mover.x - person.mover.x, patient.mover.z - person.mover.z);

    if (distance > BEDSIDE_DISTANCE) {
      if (Math.hypot(patient.mover.x - this.#goalX, patient.mover.z - this.#goalZ) > RETARGET_DISTANCE) {
        this.#goalX = patient.mover.x;
        this.#goalZ = patient.mover.z;
        headTo(person, { x: this.#goalX, z: this.#goalZ }, tick.context);
      }

      walk(tick, walkSpeed(person));

      return this;
    }

    standStill(person, "gather");
    faceTowards(person.mover, patient.mover.x, patient.mover.z);
    this.#tendedSeconds += tick.seconds;

    if (this.#tendedSeconds < HEAL_SECONDS) {
      return this;
    }

    let herbMultiplier = 1;

    if (tribe.stock.berries >= HERB_STOCK_RESERVE) {
      tribe.stock.berries -= HERB_COST;
      herbMultiplier = HERB_BONUS;
    }

    const potency = herbMultiplier * beliefHealingMultiplier(tribe);

    patient.sickness = Math.max(0, sicknessOf(patient) - BASE_SICKNESS_RELIEF * potency);
    patient.health = Math.min(1, patient.health + BASE_HEALTH_RELIEF * potency);

    return null;
  }
}
