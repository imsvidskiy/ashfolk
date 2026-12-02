import type { AnimalPose } from "../../world/agent-poses.ts";
import { alongPath, segmentsAtLeast, segmentsUpTo } from "../level-of-detail.ts";
import { MaterialSlot, type MaterialSlotIndex } from "../materials.ts";
import type { MeshBuilder, SurfacePoint, VertexStyle } from "../mesh/mesh-builder.ts";
import type { BodySection } from "../mesh/shapes.ts";
import { combine, SIDES, sideMirror, transformOf } from "../mesh/transforms.ts";
import { type TubePoint, tube } from "../mesh/tubes.ts";
import { degrees, wave } from "../rig/curves.ts";
import type { Pose } from "../rig/pose.ts";
import { chainStyle, createChain, rigidStyle } from "../rig/skin-weights.ts";
import type { AnimalDetail } from "./animal-detail.ts";
import type { GaitStyle } from "./quadruped-clips.ts";
import { addLegs, addMuzzleFace, bodyShape, legPath } from "./quadruped-parts.ts";
import { tailStyle } from "./quadruped-rigging.ts";
import { FIRST_EXTRA_BONE, type LegEnd, QuadrupedBone, type QuadrupedFrame } from "./quadruped-skeleton.ts";

export const HARE_FRAME: QuadrupedFrame = {
  bodyContacts: [
    { bone: QuadrupedBone.Chest, position: [0, 0.11, 0.08] },
    { bone: QuadrupedBone.Pelvis, position: [0, 0.09, -0.16] },
    { bone: QuadrupedBone.Chest, position: [0.075, 0.21, 0.08] },
    { bone: QuadrupedBone.Chest, position: [-0.075, 0.21, 0.08] },
    { bone: QuadrupedBone.Pelvis, position: [0.1, 0.21, -0.16] },
    { bone: QuadrupedBone.Pelvis, position: [-0.1, 0.21, -0.16] },
    { bone: QuadrupedBone.Head, position: [0.045, 0.31, 0.21] },
    { bone: QuadrupedBone.Head, position: [-0.045, 0.31, 0.21] },
  ],
  chest: [0, 0.2, 0.09],
  extraBones: [{ joint: [0, 0.34, 0.185], name: "ears", parent: QuadrupedBone.Head }],
  frontHoof: [0.045, 0, 0.14],
  frontLeg: [
    [0.045, 0.17, 0.12],
    [0.045, 0.1, 0.125],
    [0.045, 0.035, 0.13],
  ],
  head: [0, 0.3, 0.18],
  hindHoof: [0.075, 0, -0.13],
  hindLeg: [
    [0.07, 0.19, -0.15],
    [0.075, 0.1, -0.085],
    [0.075, 0.045, -0.2],
  ],
  neck: [0, 0.25, 0.14],
  pelvis: [0, 0.2, -0.15],
  spine: [0, 0.21, -0.03],
  tail: [0, 0.24, -0.27],
};

export const HARE_GAIT: GaitStyle = {
  deadHeadRoll: -degrees(20),
  grazeReach: degrees(42),
  headBob: degrees(5),
  leap: 1.5,
  lowerFlex: degrees(60),
  runKind: "hop",
  runSwing: degrees(52),
  tailSwish: degrees(4),
  walkSwing: degrees(24),
};

const EARS_BONE = FIRST_EXTRA_BONE;

const BODY: readonly BodySection[] = [
  { centerY: 0.21, halfHeight: 0, halfWidth: 0, z: -0.295 },
  { centerY: 0.205, halfHeight: 0.07, halfWidth: 0.06, z: -0.282 },
  { centerY: 0.198, halfHeight: 0.115, halfWidth: 0.103, z: -0.235 },
  { centerY: 0.196, halfHeight: 0.125, halfWidth: 0.112, z: -0.16 },
  { centerY: 0.21, halfHeight: 0.105, halfWidth: 0.085, z: -0.05 },
  { centerY: 0.205, halfHeight: 0.1, halfWidth: 0.08, z: 0.05 },
  { centerY: 0.225, halfHeight: 0.093, halfWidth: 0.067, z: 0.096 },
  { centerY: 0.25, halfHeight: 0.083, halfWidth: 0.055, z: 0.128 },
  { centerY: 0.289, halfHeight: 0.072, halfWidth: 0.05, z: 0.152 },
  { centerY: 0.316, halfHeight: 0.066, halfWidth: 0.05, z: 0.18 },
  { centerY: 0.313, halfHeight: 0.059, halfWidth: 0.047, z: 0.212 },
  { centerY: 0.302, halfHeight: 0.045, halfWidth: 0.036, z: 0.248 },
  { centerY: 0.295, halfHeight: 0.029, halfWidth: 0.024, z: 0.272 },
  { centerY: 0.293, halfHeight: 0, halfWidth: 0, z: 0.284 },
];

const LEGS: Readonly<Record<LegEnd, readonly TubePoint[]>> = {
  front: legPath(0.045, [
    [0, 0.211, 0.103, 0.018],
    [0.027, 0.182, 0.113, 0.005],
    [0.03, 0.15, 0.12],
    [0.022, 0.1, 0.125],
    [0.017, 0.06, 0.13],
    [0.016, 0.03, 0.132],
    [0.016, 0.017, 0.143],
    [0.012, 0.012, 0.161],
    [0, 0.013, 0.173],
  ]),
  hind: legPath(0.07, [
    [0, 0.264, -0.174, 0.033],
    [0.046, 0.219, -0.158, 0.017],
    [0.053, 0.173, -0.143, 0.008],
    [0.046, 0.128, -0.115, 0.004],
    [0.039, 0.106, -0.106],
    [0.032, 0.09, -0.12],
    [0.024, 0.06, -0.18],
    [0.019, 0.045, -0.196],
    [0.019, 0.028, -0.181],
    [0.019, 0.018, -0.137],
    [0.014, 0.014, -0.066],
    [0, 0.016, -0.044],
  ]),
};

const EAR: readonly TubePoint[] = [
  { radius: 0.015, x: 0, y: -0.01, z: 0 },
  { radius: 0.025, x: 0, y: 0.06, z: 0 },
  { radius: 0.025, x: 0, y: 0.13, z: 0 },
  { radius: 0.017, x: 0, y: 0.19, z: 0 },
  { radius: 0, x: 0, y: 0.215, z: 0 },
];

const TAIL: readonly TubePoint[] = [
  { radius: 0.022, x: 0, y: 0.235, z: -0.265 },
  { radius: 0.038, x: 0, y: 0.245, z: -0.29 },
  { radius: 0.03, x: 0, y: 0.25, z: -0.315 },
  { radius: 0, x: 0, y: 0.252, z: -0.33 },
];

const EAR_TIP_HEIGHT = 0.5;
const BELLY_HEIGHT = 0.13;
const MUZZLE_DEPTH = 0.25;
const BODY_SEAM = 0.03;
const LEG_SEAM = 0.035;
const EAR_SEAM = 0.008;
const TAIL_SEAM = 0.015;
const BLEND = 0.02;

const BODY_STYLE = chainStyle(
  createChain(
    [QuadrupedBone.Pelvis, QuadrupedBone.Spine, QuadrupedBone.Chest, QuadrupedBone.Neck, QuadrupedBone.Head],
    [
      { axis: [0, 0, 1], blend: 0.05, position: HARE_FRAME.spine },
      { axis: [0, 0, 1], blend: 0.04, position: HARE_FRAME.chest },
      { axis: [0, 1, 1], blend: 0.032, position: HARE_FRAME.neck },
      { axis: [0, 1, 1], blend: 0.025, position: HARE_FRAME.head },
    ]
  )
);

function coatSlot(point: SurfacePoint): MaterialSlotIndex {
  const { y, z } = point.position;

  const isBelly = y < BELLY_HEIGHT && z > -0.22 && z < 0.13;

  const isMuzzle = y < 0.3 && z > MUZZLE_DEPTH;

  return isBelly || isMuzzle ? MaterialSlot.CoatLight : MaterialSlot.Coat;
}

function addEars(builder: MeshBuilder, detail: AnimalDetail): void {
  const ear = tube(alongPath(EAR, detail), { radialSegments: segmentsUpTo(detail, 6) });
  const style: VertexStyle = {
    ...rigidStyle(EARS_BONE),
    slot: (point) => {
      return point.position.y > EAR_TIP_HEIGHT ? MaterialSlot.Hoof : MaterialSlot.Coat;
    },
  };

  for (const side of SIDES) {
    builder.add(ear, {
      seam: EAR_SEAM,
      style,
      transform: combine(
        sideMirror(side),
        transformOf({ position: [0.022, 0.335, 0.185], rotation: [-0.32, 0, -0.16], scale: [1, 1, 0.42] })
      ),
    });
  }
}

export function addHareBody(builder: MeshBuilder, detail: AnimalDetail): void {
  const shape = bodyShape(BODY, detail);

  builder.add(shape, { seam: BODY_SEAM, style: { ...BODY_STYLE, slot: coatSlot } });
  addMuzzleFace(builder, shape, detail, {
    eyes: { direction: [1, 0.4, 0.2], origin: [0, 0.33, 0.2], radius: 0.015, sink: 0.4 },
    nose: [0, 0.298, 0.278],
    noseRadius: 0.01,
  });
  addEars(builder, detail);
  addLegs(builder, {
    blend: BLEND,
    detail,
    frame: HARE_FRAME,
    paths: LEGS,
    seam: LEG_SEAM,
    segments: segmentsAtLeast(detail, 4, detail.segments - 2),
    slot: (point) => {
      return point.position.y < 0.027 ? MaterialSlot.CoatLight : MaterialSlot.Coat;
    },
  });
  builder.add(tube(alongPath(TAIL, detail), { radialSegments: segmentsAtLeast(detail, 4, detail.segments - 2) }), {
    seam: TAIL_SEAM,
    style: { ...tailStyle(HARE_FRAME, 0.02), slot: MaterialSlot.CoatLight },
  });
}

export function moveHareEars(pose: Pose, clip: AnimalPose, phase: number): void {
  if (clip === "run" || clip === "charge") {
    pose.rotate(EARS_BONE, -degrees(55), 0, 0);

    return;
  }

  if (clip === "dead" || clip === "fall") {
    pose.rotate(EARS_BONE, -degrees(70), 0, 0);

    return;
  }

  if (clip === "walk") {
    pose.rotate(EARS_BONE, -degrees(18) + degrees(4) * wave(phase), 0, 0);

    return;
  }

  pose.rotate(EARS_BONE, -degrees(35) + degrees(6) * wave(phase * 4), degrees(5) * wave(phase * 3, 0.3), 0);
}
