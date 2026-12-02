import { HUMAN_CLIPS } from "../models/people/human-clips.ts";
import { fractionalPart } from "../shared/math.ts";
import { PERSON_STRIDE, PersonField } from "../world/agent-buffers.ts";
import { PERSON_POSES, type PersonPose } from "../world/agent-poses.ts";
import type { HearingView } from "./hearing-view.ts";
import { SOUNDS, type SoundDefinition } from "./sound-catalog.ts";
import type { SoundEngine, SoundPoint } from "./sound-engine.ts";

const HEARING_VIEW_DISTANCE = 350;
const HEARING_REACH = 120;
const LOUDEST_WORKERS = 3;

interface Strike {
  readonly at: number;
  readonly cycleSeconds: number;
  readonly sound: SoundDefinition;
}

const STRIKES: ReadonlyMap<PersonPose, Strike> = new Map([
  ["brawl", strike(SOUNDS.fight, "brawl", 0.5)],
  ["build", strike(SOUNDS.workBuild, "build", 0.64)],
  ["chop", strike(SOUNDS.workChop, "chop", 0.5)],
  ["dig", strike(SOUNDS.workDig, "dig", 0.55)],
  ["mine", strike(SOUNDS.workMine, "mine", 0.56)],
  ["thrust", strike(SOUNDS.fight, "thrust", 0.5)],
]);

interface Worker {
  readonly distanceSquared: number;
  readonly id: number;
  phase: number;
  readonly strike: Strike;
  readonly x: number;
  readonly z: number;
}

function strike(sound: SoundDefinition, pose: PersonPose, at: number): Strike {
  const { timing } = HUMAN_CLIPS[pose];

  return { at, cycleSeconds: timing.kind === "stride" ? 1 : timing.cycleSeconds, sound };
}

export function nearestWorkers(people: Float32Array, count: number, view: HearingView): Worker[] {
  const workers: Worker[] = [];

  for (let index = 0; index < count; index += 1) {
    const offset = index * PERSON_STRIDE;
    const pose = PERSON_POSES[people[offset + PersonField.Pose]];
    const found = pose === undefined ? undefined : STRIKES.get(pose);

    if (found === undefined) {
      continue;
    }

    const x = people[offset + PersonField.X];
    const z = people[offset + PersonField.Z];
    const distanceSquared = (x - view.focusX) ** 2 + (z - view.focusZ) ** 2;

    if (distanceSquared > HEARING_REACH ** 2) {
      continue;
    }

    workers.push({
      distanceSquared,
      id: people[offset + PersonField.Id],
      phase: fractionalPart(people[offset + PersonField.Phase]),
      strike: found,
      x,
      z,
    });
  }

  return workers
    .sort((first, second) => {
      return first.distanceSquared - second.distanceSquared;
    })
    .slice(0, LOUDEST_WORKERS);
}

export class WorkSounds {
  readonly #engine: SoundEngine;
  readonly #groundPoint: (x: number, z: number) => SoundPoint;
  #workers: Worker[] = [];

  constructor(engine: SoundEngine, groundPoint: (x: number, z: number) => SoundPoint) {
    this.#engine = engine;
    this.#groundPoint = groundPoint;
  }

  listen(people: Float32Array, count: number, view: HearingView): void {
    if (view.viewDistance > HEARING_VIEW_DISTANCE) {
      this.#workers = [];

      return;
    }

    const previous = this.#workers;

    this.#workers = nearestWorkers(people, count, view);

    for (const worker of this.#workers) {
      const playing = previous.find((candidate) => {
        return candidate.id === worker.id;
      });

      if (playing !== undefined) {
        worker.phase = playing.phase;
      }
    }
  }

  update(gameSeconds: number): void {
    if (gameSeconds <= 0) {
      return;
    }

    for (const worker of this.#workers) {
      const nextPhase = worker.phase + gameSeconds / worker.strike.cycleSeconds;
      const nextStrike = worker.phase < worker.strike.at ? worker.strike.at : worker.strike.at + 1;

      worker.phase = nextPhase % 1;

      if (nextPhase >= nextStrike) {
        this.#engine.play(worker.strike.sound, this.#groundPoint(worker.x, worker.z));
      }
    }
  }
}
