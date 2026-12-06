import type { WorldMirror } from "../../game/world-mirror.ts";
import { Pose } from "../../models/rig/pose.ts";
import type { SkeletonPoser } from "../../models/rig/skeleton-poser.ts";
import { smoothstep } from "../../shared/math.ts";
import type { GrabTarget } from "../../simulation/hand/grab-target.ts";
import type { Inspection } from "../../simulation/inspection.ts";
import { footingOn } from "../../world/crossings.ts";
import type { HandMotion, HandPose } from "../hand-motion.ts";
import type { ViewInput } from "../view-input.ts";
import type { AgentMarkers } from "./agent-markers.ts";
import type { AgentMotion } from "./agent-motion.ts";
import type { AgentPalette } from "./agent-palette.ts";

export const NO_SELECTION = -1;
export const ANIMAL_WADING_DEPTH = 1.2;
export const PERSON_WADING_DEPTH = 1.1;

const ANKLE_DEPTH = 0.18;

export interface AgentViewInput extends ViewInput {
  readonly gameSeconds: number;
  readonly hand: HandMotion;
  readonly highlighted: GrabTarget | null;
  readonly markers: AgentMarkers;
  readonly realSeconds: number;
  readonly secondsSinceTick: number;
}

export function selectedAgentId(inspection: Inspection | null, kind: "animal" | "person"): number {
  if (inspection?.kind !== kind) {
    return NO_SELECTION;
  }

  return inspection.id;
}

export function liftOf(pose: HandPose | null): number {
  if (pose === null) {
    return 0;
  }

  return pose.lift;
}

export function holdFigure(
  palette: AgentPalette,
  row: number,
  heading: number,
  pose: HandPose | null,
  isHighlighted: boolean
): void {
  if (pose !== null) {
    palette.tiltToward(row, heading, pose.tiltX, pose.tiltZ);
  }

  if (isHighlighted) {
    palette.highlightRow.value = row;
  }
}

export function forgetUnseen<Visual>(visuals: Map<number, Visual>, seen: ReadonlySet<number>): void {
  for (const id of visuals.keys()) {
    if (!seen.has(id)) {
      visuals.delete(id);
    }
  }
}

export function slopeLean(mirror: WorldMirror, x: number, z: number, heading: number, reach: number): number {
  const stepX = Math.sin(heading) * reach;
  const stepZ = Math.cos(heading) * reach;

  const front = mirror.heightAt(x + stepX, z + stepZ);
  const back = mirror.heightAt(x - stepX, z - stepZ);
  const crossing = mirror.crossingAt(x, z);
  const rise =
    crossing === null
      ? front - back
      : footingOn(crossing, x + stepX, z + stepZ, front) - footingOn(crossing, x - stepX, z - stepZ, back);

  return Math.atan2(rise, reach * 2);
}

export function standingHeight(mirror: WorldMirror, x: number, z: number, wadingDepth: number): number {
  const ground = mirror.heightAt(x, z);
  const crossing = mirror.crossingAt(x, z);

  if (crossing !== null) {
    return footingOn(crossing, x, z, ground);
  }

  if (mirror.isBrookAt(x, z)) {
    return Math.max(ground, mirror.surfaceAt(x, z) - ANKLE_DEPTH);
  }

  return Math.max(ground, mirror.surfaceAt(x, z) - wadingDepth);
}

export class PoseBlender {
  readonly #blended: Pose;
  readonly #current: Pose;
  readonly #previous: Pose;

  constructor(boneCount: number) {
    this.#current = new Pose(boneCount);
    this.#previous = new Pose(boneCount);
    this.#blended = new Pose(boneCount);
  }

  write(
    motion: AgentMotion,
    sample: (pose: Pose, clip: number, phase: number) => void,
    poser: SkeletonPoser,
    scales: Float32Array,
    palette: AgentPalette,
    row: number
  ): void {
    sample(this.#current, motion.clip, motion.phase);

    let target = this.#current;

    if (motion.blend < 1) {
      sample(this.#previous, motion.previousClip, motion.previousPhase);
      this.#blended.blendBetween(this.#previous, this.#current, smoothstep(0, 1, motion.blend));
      target = this.#blended;
    }

    poser.pose(target, scales);
    poser.writePalette(palette.data, palette.rowOffset(row));
  }
}
