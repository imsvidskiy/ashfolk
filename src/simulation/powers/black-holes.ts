import { Ground } from "../../content/grounds.ts";
import { isTreeSpecies } from "../../content/plants.ts";
import { lerp } from "../../shared/math.ts";
import { NO_PLANT } from "../../world/vegetation-store.ts";
import type { Mover } from "../agents/movement.ts";
import {
  BLACK_HOLE_CORE_SHARE,
  type BlackHoleEffect,
  type BlackHoleInflowEffect,
  INFLOW_MATERIALS,
} from "../effects.ts";
import type { WorldState } from "../world/world-state.ts";
import { BlackHoleFaults, visitBlackHoleFaults } from "./black-hole-faults.ts";
import { BlackHoleInflow } from "./black-hole-inflow.ts";
import type { PowerServices } from "./power-handler.ts";

const FELLING_FRINGE = 0.18;
const OPENING_SHARE = 0.28;
const EROSION_STAGES = 5;

const EDGE_PULL_PER_SECOND = 0.55;
const CORE_PULL_PER_SECOND = 1.3;

export interface BlackHole {
  capturedPeople?: number;
  effect: BlackHoleEffect;
  hasFractured?: boolean;
  inflow?: BlackHoleInflowEffect;
  remaining: number;
  strippedShare?: number;
  terrainDuration?: number;
  wellId?: number;
}

type ActiveHole = BlackHole & { terrainDuration: number; wellId: number };

function pull(mover: Mover, hole: BlackHoleEffect, seconds: number): boolean {
  const deltaX = hole.x - mover.x;
  const deltaZ = hole.z - mover.z;
  const distance = Math.hypot(deltaX, deltaZ);
  const speed = hole.radius * lerp(CORE_PULL_PER_SECOND, EDGE_PULL_PER_SECOND, distance / hole.radius);
  const travel = Math.min(distance, speed * seconds);
  const share = travel / Math.max(0.001, distance);

  mover.hop = null;
  mover.x += deltaX * share;
  mover.z += deltaZ * share;

  return distance - travel <= hole.radius * BLACK_HOLE_CORE_SHARE;
}

function attract(hole: BlackHoleEffect, seconds: number, services: PowerServices): number {
  const { fauna, people } = services;
  const { radius, x, z } = hole;
  let captured = 0;

  for (const person of people.livingWithin(x, z, radius)) {
    if (pull(person.mover, hole, seconds)) {
      people.kill(person, "gravity", "collective");
      captured += 1;
    }
  }

  for (const animal of fauna.livingWithin(x, z, radius)) {
    if (pull(animal.mover, hole, seconds)) {
      fauna.kill(animal, "gravity");
    }
  }

  return captured;
}

function consumeCell(services: PowerServices, samples: BlackHoleInflow, cell: number): void {
  const { environment, fire, world } = services;
  const { vegetation } = world;

  for (let plant = vegetation.firstPlantInCell(cell); plant !== NO_PLANT; plant = vegetation.nextPlantInCell(plant)) {
    samples.plant(plant);
  }

  world.clearPlants(cell);
  fire.douse(cell, 1);

  if (!(world.isWater(cell) || world.isPool(cell))) {
    world.setGround(cell, Ground.Rock);
  }

  world.fields.fuel[cell] = 0;
  world.fields.snow[cell] = 0;
  world.markSurfaceCell(cell);
  world.markDisturbed(cell, environment.day);
}

function hasLooseMaterial(world: WorldState, cell: number): boolean {
  return (
    world.vegetation.hasPlantsInCell(cell) ||
    world.isBurning(cell) ||
    world.fields.fuel[cell] > 0 ||
    world.fields.snow[cell] > 0 ||
    !(world.terrain.ground[cell] === Ground.Rock || world.isWater(cell) || world.isPool(cell))
  );
}

function stripGround(hole: ActiveHole, progress: number, services: PowerServices): void {
  const { buildings, environment, world } = services;
  const { vegetation } = world;
  const { effect, strippedShare } = hole;
  const samples = new BlackHoleInflow(world);
  const minimum = world.grid.cellSize * Math.SQRT1_2;

  const reach = Math.max(minimum, effect.radius * Math.min(1, progress + FELLING_FRINGE));

  visitBlackHoleFaults(world, effect, reach, (cell, x, z, distance, frontRadius) => {
    const cleared = Math.max(minimum, frontRadius * progress);

    if (distance > cleared + effect.radius * FELLING_FRINGE) {
      return;
    }

    const building = buildings.find(world.occupancy[cell]);

    if (building !== null) {
      samples.building(building);
      buildings.remove(building, "swallowed");
    }

    if (distance <= cleared) {
      if (strippedShare === undefined || distance > Math.max(minimum, frontRadius * strippedShare)) {
        samples.ground(cell, x, z);
      } else if (!hasLooseMaterial(world, cell)) {
        return;
      }

      consumeCell(services, samples, cell);

      return;
    }

    for (let plant = vegetation.firstPlantInCell(cell); plant !== NO_PLANT; plant = vegetation.nextPlantInCell(plant)) {
      if (vegetation.isAlive(plant) && isTreeSpecies(vegetation.species[plant])) {
        world.fellPlant(
          plant,
          environment.day,
          Math.atan2(effect.x - vegetation.x[plant], effect.z - vegetation.z[plant])
        );
        world.markDisturbed(cell, environment.day);
      }
    }
  });

  hole.strippedShare = progress;
  const interval = effect.durationSeconds / (EROSION_STAGES + 1);
  const inflow = samples.effect(
    effect,
    hole.wellId,
    effect.durationSeconds - hole.remaining,
    Math.min(hole.remaining, interval)
  );

  if (inflow !== null) {
    hole.inflow = inflow;
    services.effects.add(inflow);
  }
}

function erosionProgress(remaining: number, duration: number): number {
  const stage = Math.min(EROSION_STAGES, Math.floor((1 - Math.max(0, remaining) / duration) * (EROSION_STAGES + 1)));

  return lerp(OPENING_SHARE, 1, stage / EROSION_STAGES);
}

function collapse(hole: ActiveHole, services: PowerServices): void {
  const { effect, capturedPeople = 0 } = hole;
  const { x, z } = effect;

  services.effects.add({ kind: "black-hole-collapse", wellId: hole.wellId });

  const losses = capturedPeople === 1 ? "1 person" : `${capturedPeople} people`;
  const text =
    capturedPeople > 0
      ? `The black hole swallowed ${losses} and left a hollow in the island`
      : "The black hole collapsed, leaving a hollow in the island";

  services.chronicle.record({ category: "warning", text, tribeId: null, x, z });
}

export class BlackHoleSystem {
  readonly #holes: ActiveHole[] = [];
  readonly #faults = new WeakMap<ActiveHole, BlackHoleFaults>();

  get isActive(): boolean {
    return this.#holes.length > 0;
  }

  snapshot(): BlackHole[] {
    return structuredClone(this.#holes);
  }

  restore(holes: readonly BlackHole[], { effects, identifiers }: PowerServices): void {
    this.#holes.length = 0;

    for (const { wellId = 0 } of holes) {
      if (wellId >= identifiers.upcoming) {
        identifiers.restore(wellId + 1);
      }
    }

    for (const saved of holes) {
      const hole = structuredClone(saved);
      const { terrainDuration = hole.remaining, wellId = identifiers.next() } = hole;

      const elapsedSeconds = hole.effect.durationSeconds - hole.remaining;

      this.#holes.push({ ...hole, terrainDuration, wellId });
      effects.add({ ...hole.effect, elapsedSeconds, wellId });

      if (hole.inflow !== undefined) {
        hole.inflow.sources = hole.inflow.sources.filter((source) => {
          return INFLOW_MATERIALS.includes(source.material);
        });

        const age = elapsedSeconds - hole.inflow.startedAt;

        if (age < hole.inflow.durationSeconds && hole.inflow.sources.length > 0) {
          effects.add({ ...hole.inflow, elapsedSeconds: age, wellId });
        }
      }
    }
  }

  open(effect: BlackHoleEffect, services: PowerServices): void {
    const wellId = services.identifiers.next();
    const hole = {
      capturedPeople: 0,
      effect,
      remaining: effect.durationSeconds,
      terrainDuration: effect.durationSeconds,
      wellId,
    };

    this.#holes.push(hole);
    services.effects.add({ ...effect, wellId });
    stripGround(hole, OPENING_SHARE, services);
  }

  update(seconds: number, services: PowerServices): void {
    for (let index = this.#holes.length - 1; index >= 0; index -= 1) {
      const hole = this.#holes[index];
      const { capturedPeople = 0, effect, remaining } = hole;

      hole.capturedPeople = capturedPeople + attract(effect, Math.min(seconds, remaining), services);
      hole.remaining -= seconds;

      const progress = erosionProgress(hole.remaining, effect.durationSeconds);

      if (hole.strippedShare === undefined || hole.strippedShare < progress) {
        stripGround(hole, progress, services);
      }

      let faults = this.#faults.get(hole);

      if (faults === undefined) {
        faults = new BlackHoleFaults(services.world, hole.effect, hole.hasFractured === true);
        this.#faults.set(hole, faults);
      }

      faults.advance(services.world, remaining, hole.remaining, hole.terrainDuration);

      if (hole.remaining <= 0) {
        collapse(hole, services);
        this.#holes.splice(index, 1);

        if (!this.isActive) {
          services.world.finishHeightEdit();
        }
      }
    }
  }
}
