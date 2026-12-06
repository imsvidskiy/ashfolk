import { type Matrix4, Vector3 } from "three";
import { smoothstep } from "../../shared/math.ts";
import { alongPath, alongSections } from "../level-of-detail.ts";
import { MaterialSlot } from "../materials.ts";
import type { MeshBuilder } from "../mesh/mesh-builder.ts";
import { curveTube } from "../mesh/path-curves.ts";
import { deformShape, type Shape } from "../mesh/shape.ts";
import { type LoftSection, loft, sphere } from "../mesh/shapes.ts";
import { outermostHit } from "../mesh/surface-probe.ts";
import { combine, MIRROR_X, SIDES, type Side, sideMirror, type Triple, transformOf } from "../mesh/transforms.ts";
import { type TubePoint, tube } from "../mesh/tubes.ts";
import { rigidStyle } from "../rig/skin-weights.ts";
import type { HumanDetail } from "./human-detail.ts";
import { armStyle, FLEXIBLE_TORSO_STYLE, legStyle, TORSO_STYLE } from "./human-rigging.ts";
import { HumanBone } from "./human-skeleton.ts";

export const HEAD_CROWN = 1.753;

export const HEAD_SECTIONS: readonly LoftSection[] = [
  { centerZ: 0.052, radiusX: 0, radiusZ: 0, y: 1.512 },
  { centerZ: 0.054, radiusX: 0.03, radiusZ: 0.024, y: 1.521 },
  { centerZ: 0.03, radiusX: 0.062, radiusZ: 0.07, y: 1.545 },
  { centerZ: 0.013, radiusX: 0.083, radiusZ: 0.094, y: 1.58 },
  { centerZ: 0.003, radiusX: 0.093, radiusZ: 0.104, y: 1.62 },
  { centerZ: -0.006, radiusX: 0.096, radiusZ: 0.107, y: 1.66 },
  { centerZ: -0.012, radiusX: 0.088, radiusZ: 0.099, y: 1.7 },
  { centerZ: -0.014, radiusX: 0.066, radiusZ: 0.076, y: 1.732 },
  { centerZ: -0.012, radiusX: 0.035, radiusZ: 0.04, y: 1.748 },
  { centerZ: -0.01, radiusX: 0, radiusZ: 0, y: HEAD_CROWN },
];

export const HEAD_AXIS_Z = -0.01;

export const FOOT_SECTIONS: readonly LoftSection[] = [
  { centerZ: -0.035, radiusX: 0, radiusZ: 0, y: -0.064 },
  { centerZ: -0.037, radiusX: 0.028, radiusZ: 0.031, y: -0.054 },
  { centerZ: -0.045, radiusX: 0.035, radiusZ: 0.043, y: -0.02 },
  { centerZ: -0.034, radiusX: 0.041, radiusZ: 0.034, y: 0.04 },
  { centerZ: -0.026, radiusX: 0.045, radiusZ: 0.026, y: 0.1 },
  { centerZ: -0.021, radiusX: 0.042, radiusZ: 0.02, y: 0.148 },
  { centerZ: -0.019, radiusX: 0, radiusZ: 0, y: 0.172 },
];

const MALE_TORSO: readonly LoftSection[] = [
  { radiusX: 0, radiusZ: 0, y: 0.84 },
  { radiusX: 0.06, radiusZ: 0.05, y: 0.85 },
  { centerZ: -0.008, radiusX: 0.135, radiusZ: 0.095, y: 0.88 },
  { centerZ: -0.012, radiusX: 0.158, radiusZ: 0.108, y: 0.93 },
  { centerZ: -0.004, radiusX: 0.152, radiusZ: 0.1, y: 0.99 },
  { centerZ: 0.004, radiusX: 0.142, radiusZ: 0.094, y: 1.05 },
  { centerZ: 0.01, radiusX: 0.148, radiusZ: 0.098, y: 1.12 },
  { centerZ: 0.008, radiusX: 0.16, radiusZ: 0.104, y: 1.2 },
  { centerZ: 0.004, radiusX: 0.176, radiusZ: 0.11, y: 1.29 },
  { centerZ: -0.004, radiusX: 0.184, radiusZ: 0.106, y: 1.36 },
  { centerZ: -0.012, radiusX: 0.178, radiusZ: 0.095, y: 1.41 },
  { centerZ: -0.012, radiusX: 0.12, radiusZ: 0.072, y: 1.445 },
  { centerZ: -0.01, radiusX: 0.06, radiusZ: 0.055, y: 1.465 },
  { centerZ: -0.008, radiusX: 0, radiusZ: 0, y: 1.47 },
];

const FEMALE_TORSO: readonly LoftSection[] = [
  { radiusX: 0, radiusZ: 0, y: 0.84 },
  { radiusX: 0.06, radiusZ: 0.05, y: 0.85 },
  { centerZ: -0.012, radiusX: 0.145, radiusZ: 0.1, y: 0.88 },
  { centerZ: -0.016, radiusX: 0.17, radiusZ: 0.112, y: 0.93 },
  { centerZ: -0.006, radiusX: 0.16, radiusZ: 0.102, y: 0.99 },
  { centerZ: 0.004, radiusX: 0.128, radiusZ: 0.086, y: 1.06 },
  { centerZ: 0.01, radiusX: 0.135, radiusZ: 0.09, y: 1.13 },
  { centerZ: 0.014, radiusX: 0.148, radiusZ: 0.1, y: 1.21 },
  { centerZ: 0.024, radiusX: 0.158, radiusZ: 0.118, y: 1.28 },
  { centerZ: 0.016, radiusX: 0.162, radiusZ: 0.112, y: 1.34 },
  { centerZ: -0.008, radiusX: 0.16, radiusZ: 0.092, y: 1.4 },
  { centerZ: -0.012, radiusX: 0.11, radiusZ: 0.07, y: 1.44 },
  { centerZ: -0.01, radiusX: 0.055, radiusZ: 0.052, y: 1.465 },
  { centerZ: -0.008, radiusX: 0, radiusZ: 0, y: 1.47 },
];

const CHILD_TORSO: readonly LoftSection[] = [
  { radiusX: 0, radiusZ: 0, y: 0.84 },
  { radiusX: 0.06, radiusZ: 0.05, y: 0.85 },
  { centerZ: -0.006, radiusX: 0.13, radiusZ: 0.095, y: 0.88 },
  { centerZ: -0.008, radiusX: 0.145, radiusZ: 0.105, y: 0.93 },
  { centerZ: 0.006, radiusX: 0.145, radiusZ: 0.105, y: 1 },
  { centerZ: 0.014, radiusX: 0.15, radiusZ: 0.11, y: 1.08 },
  { centerZ: 0.008, radiusX: 0.15, radiusZ: 0.104, y: 1.18 },
  { centerZ: 0, radiusX: 0.155, radiusZ: 0.1, y: 1.28 },
  { centerZ: -0.006, radiusX: 0.16, radiusZ: 0.096, y: 1.37 },
  { centerZ: -0.012, radiusX: 0.15, radiusZ: 0.088, y: 1.415 },
  { centerZ: -0.012, radiusX: 0.1, radiusZ: 0.066, y: 1.445 },
  { centerZ: -0.01, radiusX: 0.055, radiusZ: 0.05, y: 1.465 },
  { centerZ: -0.008, radiusX: 0, radiusZ: 0, y: 1.47 },
];

const ARM: readonly TubePoint[] = [
  { radius: 0, x: 0.076, y: 1.426, z: -0.006 },
  { radius: 0.04, x: 0.148, y: 1.425, z: -0.005 },
  { radius: 0.053, x: 0.168, y: 1.42, z: -0.004 },
  { radius: 0.061, x: 0.183, y: 1.401, z: -0.002 },
  { radius: 0.059, x: 0.198, y: 1.336, z: -0.003 },
  { radius: 0.047, x: 0.205, y: 1.177, z: -0.005 },
  { radius: 0.046, x: 0.206, y: 1.13, z: -0.008 },
  { radius: 0.047, x: 0.209, y: 1.065, z: 0 },
  { radius: 0.03, x: 0.215, y: 0.9, z: 0.01 },
  { radius: 0.025, x: 0.215, y: 0.873, z: 0.014 },
  { radius: 0.033, x: 0.215, y: 0.848, z: 0.02 },
  { radius: 0.03, x: 0.215, y: 0.815, z: 0.024 },
  { radius: 0, x: 0.215, y: 0.785, z: 0.027 },
];

const LEG: readonly TubePoint[] = [
  { radius: 0.055, x: 0.092, y: 0.985, z: -0.005 },
  { radius: 0.095, x: 0.095, y: 0.93, z: 0 },
  { radius: 0.089, x: 0.097, y: 0.82, z: 0.005 },
  { radius: 0.062, x: 0.1, y: 0.6, z: 0.011 },
  { radius: 0.059, x: 0.1, y: 0.506, z: 0.015 },
  { radius: 0.056, x: 0.1, y: 0.44, z: -0.002 },
  { radius: 0.05, x: 0.1, y: 0.32, z: -0.008 },
  { radius: 0.035, x: 0.1, y: 0.17, z: -0.008 },
  { radius: 0.032, x: 0.1, y: 0.085, z: -0.012 },
  { radius: 0.028, x: 0.1, y: 0.044, z: -0.013 },
];

const NECK: readonly TubePoint[] = [
  { radius: 0.053, x: 0, y: 1.43, z: -0.008 },
  { radius: 0.048, x: 0, y: 1.5, z: -0.004 },
  { radius: 0.046, x: 0, y: 1.565, z: 0 },
];

const SKIN_SEAM = 0.035;
const FACE_SEAM = 0.012;
const NOSE_COLUMNS = [0.226, 0.274];
const NOSE_TIP: LoftSection = { centerZ: 0.009, radiusX: 0.088, radiusZ: 0.1, y: 1.598 };
const STROKE_DEPTH = 0.001;
const SKIN = { slot: MaterialSlot.Skin };

const BROW: readonly Triple[] = [
  [0.018, 1.653, 0.1],
  [0.035, 1.658, 0.1],
  [0.052, 1.652, 0.1],
];

export function footTransform(side: Side): Matrix4 {
  const placement = transformOf({ position: [0.1, 0, 0], rotation: [Math.PI / 2, 0, 0] });

  if (side === 1) {
    return placement;
  }

  return combine(MIRROR_X, placement);
}

export function forEachSide(add: (side: Side, mirror: Matrix4) => void): void {
  for (const side of SIDES) {
    add(side, sideMirror(side));
  }
}

function noseDepth(x: number, y: number): number {
  const ridge = smoothstep(1.583, NOSE_TIP.y, y) * smoothstep(1.655, 1.604, y);
  const width = 0.019 + 0.006 * ridge;

  return 0.021 * ridge * smoothstep(width, 0.004, Math.abs(x));
}

export function headShape(detail: HumanDetail): Shape {
  if (!detail.hasSmallParts) {
    return loft(alongPath(HEAD_SECTIONS, detail), detail.headSegments);
  }

  const sections = [...HEAD_SECTIONS, NOSE_TIP].toSorted((lower, upper) => {
    return lower.y - upper.y;
  });
  const head = loft(alongSections(sections, detail), detail.headSegments, NOSE_COLUMNS);

  const normal = new Vector3();
  const step = 0.005;

  for (let offset = 0; offset < head.positions.length; offset += 3) {
    const x = head.positions[offset];
    const y = head.positions[offset + 1];

    if (head.positions[offset + 2] < 0.07 || y < 1.58 || y > 1.66) {
      continue;
    }

    head.positions[offset + 2] += noseDepth(x, y);
    normal.fromArray(head.normals, offset);
    normal.x -= (normal.z * (noseDepth(x + step, y) - noseDepth(x - step, y))) / (2 * step);
    normal.y -= (normal.z * (noseDepth(x, y + step) - noseDepth(x, y - step))) / (2 * step);
    normal.normalize().toArray(head.normals, offset);
  }

  return head;
}

function onHead(head: Shape, point: Triple): Vector3 {
  const [x, y, z] = point;

  const hit = outermostHit(head, new Vector3(0, y, HEAD_AXIS_Z), new Vector3(x, 0, z - HEAD_AXIS_Z));

  if (hit === null) {
    return new Vector3(x, y, z);
  }

  return hit.point.addScaledVector(hit.normal, -STROKE_DEPTH);
}

export function headStroke(head: Shape, points: readonly Triple[], radius: number): TubePoint[] {
  return points.map((point) => {
    const surface = onHead(head, point);

    return { radius, x: surface.x, y: surface.y, z: surface.z };
  });
}

function addFace(builder: MeshBuilder, detail: HumanDetail, head: Shape): void {
  if (!detail.hasSmallParts) {
    return;
  }

  const style = rigidStyle(HumanBone.Head);
  const segments = Math.max(5, detail.headSegments / 2);
  const ear = sphere(0.028, segments, 5);

  forEachSide((_side, mirror) => {
    builder.add(ear, {
      seam: FACE_SEAM,
      style: { ...style, ...SKIN },
      transform: combine(mirror, transformOf({ position: [0.09, 1.622, -0.008], scale: [0.36, 1, 0.72] })),
    });
  });

  if (!detail.hasFineDetails) {
    return;
  }

  const eye = sphere(0.0125, 6, 4);
  const brow = tube(headStroke(head, BROW, 0.0045), { radialSegments: 4 });

  forEachSide((_side, mirror) => {
    builder.add(eye, {
      style: { ...style, slot: MaterialSlot.Eye },
      transform: combine(mirror, transformOf({ position: [0.034, 1.632, 0.094] })),
    });
    builder.add(brow, {
      style: { ...style, slot: MaterialSlot.Hair },
      transform: mirror,
    });
  });
}

function addHead(builder: MeshBuilder, detail: HumanDetail): void {
  const head = headShape(detail);

  builder.add(head, { seam: SKIN_SEAM, style: { ...rigidStyle(HumanBone.Head), ...SKIN } });
  builder.add(tube(curveTube(NECK, detail.curveSteps), { radialSegments: detail.limbSegments }), {
    seam: SKIN_SEAM,
    style: { ...TORSO_STYLE, ...SKIN },
  });
  addFace(builder, detail, head);
}

function addArms(builder: MeshBuilder, detail: HumanDetail): void {
  const shape = tube(alongPath(ARM, detail), { radialSegments: detail.limbSegments });
  const arm = deformShape(shape, ({ x, y, z }) => {
    const palm = smoothstep(0.88, 0.84, y);

    return [(0.215 - x) * 0.16 * palm, 0, (z - 0.02) * 0.27 * palm];
  });

  forEachSide((side, mirror) => {
    builder.add(arm, { seam: SKIN_SEAM, style: { ...armStyle(side), ...SKIN }, transform: mirror });
  });
}

function addLegs(builder: MeshBuilder, detail: HumanDetail): void {
  const leg = tube(alongPath(LEG, detail), { radialSegments: detail.limbSegments });
  const foot = loft(alongPath(FOOT_SECTIONS, detail), detail.limbSegments);

  forEachSide((side, mirror) => {
    const style = { ...legStyle(side), ...SKIN };

    builder.add(leg, {
      seam: SKIN_SEAM,
      style,
      transform: mirror,
    });
    builder.add(foot, {
      seam: SKIN_SEAM,
      style,
      transform: footTransform(side),
    });
  });
}

function addBody(builder: MeshBuilder, detail: HumanDetail, torso: readonly LoftSection[]): void {
  builder.add(loft(alongSections(torso, detail), detail.torsoSegments), {
    seam: SKIN_SEAM,
    style: { ...FLEXIBLE_TORSO_STYLE, ...SKIN },
  });
  addHead(builder, detail);
  addArms(builder, detail);
  addLegs(builder, detail);
}

export function addMaleBody(builder: MeshBuilder, detail: HumanDetail): void {
  addBody(builder, detail, MALE_TORSO);
}

export function addFemaleBody(builder: MeshBuilder, detail: HumanDetail): void {
  addBody(builder, detail, FEMALE_TORSO);
}

export function addChildBody(builder: MeshBuilder, detail: HumanDetail): void {
  addBody(builder, detail, CHILD_TORSO);
}
