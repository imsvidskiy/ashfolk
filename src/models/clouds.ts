import type { Vector3 } from "three";
import { clamp, lerp, saturate, smoothstep } from "../shared/math.ts";
import { createVolumeNoise, type VolumeNoise } from "../shared/noise.ts";
import { createRandom } from "../shared/random.ts";
import { MeshBuilder } from "./mesh/mesh-builder.ts";
import type { MeshData } from "./mesh/mesh-data.ts";
import { computeSmoothNormals, type Shape, shapeVertexCount } from "./mesh/shape.ts";
import { blob } from "./mesh/shapes.ts";
import type { Triple } from "./mesh/transforms.ts";

export const CLOUD_ARCHETYPE_NAMES = [
  "cumulus",
  "congestus",
  "bank",
  "puff",
  "pair",
  "altocumulus",
  "thunderhead",
] as const;

const CLOUD_NOISE_SEED = 8191;
const DEFAULT_DETAIL = 2;
const DEFAULT_FREQUENCY = 1.32;
const DEFAULT_ROUGHNESS = 0.095;
const ELLIPSOID_NORMAL_BLEND = 0.42;
const ENCLOSING_PADDING = 1.025;
const MINIMUM_RADIUS = 0.01;
const MINIMUM_OCCLUSION = 0.2;
const CREVICE_INNER = 0.68;
const CREVICE_OUTER = 1.62;
const CREVICE_STRENGTH = 0.48;
const CREVICE_CAP = 0.72;
const CLOUD_HEIGHT_WEIGHT = 0.64;
const LOBE_HEIGHT_WEIGHT = 0.36;
const NOISE_OFFSET_STEP = 13.7;
const SMALLEST_LENGTH = 1e-5;

export type CloudArchetypeName = (typeof CLOUD_ARCHETYPE_NAMES)[number];

export interface CloudLobe {
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly radiusZ: number;
}

export interface CloudArchetype {
  readonly bottomY: number;
  readonly boundingCenter: Triple;
  readonly boundingRadius: number;
  readonly footprintRadius: number;
  readonly heightFraction: Float32Array;
  readonly isHighLayer: boolean;
  readonly lobes: readonly CloudLobe[];
  readonly mesh: MeshData;
  readonly name: CloudArchetypeName;
  readonly occlusion: Float32Array;
  readonly thickness: number;
  readonly topY: number;
}

interface LobeBlueprint {
  readonly center: Triple;
  readonly detail?: number;
  readonly frequency?: number;
  readonly radii: Triple;
  readonly roughness?: number;
}

interface ArchetypeBlueprint {
  readonly flatDepth: number;
  readonly flatLevel: number;
  readonly isHighLayer: boolean;
  readonly lobes: readonly LobeBlueprint[];
  readonly name: CloudArchetypeName;
  readonly thickness: number;
}

interface BuiltLobe {
  readonly lobe: CloudLobe;
  readonly maximumY: number;
  readonly minimumY: number;
  readonly shape: Shape;
}

const ARCHETYPE_BLUEPRINTS: readonly ArchetypeBlueprint[] = [
  {
    flatDepth: 0.21,
    flatLevel: 0.08,
    isHighLayer: false,
    lobes: [
      { center: [-1.32, 0.2, 0.12], radii: [0.84, 0.48, 0.74] },
      { center: [-0.54, 0.18, 0.74], radii: [0.8, 0.46, 0.7] },
      { center: [0.42, 0.18, 0.68], radii: [0.76, 0.44, 0.68] },
      { center: [1.28, 0.2, 0.08], radii: [0.82, 0.48, 0.72] },
      { center: [0.58, 0.2, -0.68], radii: [0.8, 0.48, 0.7] },
      { center: [-0.58, 0.2, -0.66], radii: [0.82, 0.48, 0.72] },
      { center: [-0.26, 0.68, -0.02], radii: [0.94, 0.64, 0.84] },
      { center: [0.68, 0.56, 0.12], radii: [0.78, 0.52, 0.68] },
      { center: [-0.88, 0.52, -0.18], radii: [0.7, 0.48, 0.64] },
      { center: [0.06, 0.16, 0.92], radii: [0.58, 0.36, 0.52] },
      { center: [-0.04, 0.58, 0.52], radii: [0.64, 0.46, 0.58] },
      { center: [0.22, 0.6, -0.48], radii: [0.66, 0.48, 0.6] },
      { center: [-0.46, 0.88, 0.06], radii: [0.58, 0.42, 0.52] },
    ],
    name: "cumulus",
    thickness: 0.86,
  },
  {
    flatDepth: 0.24,
    flatLevel: 0.09,
    isHighLayer: false,
    lobes: [
      { center: [-1.48, 0.22, 0.12], radii: [0.88, 0.52, 0.78] },
      { center: [-0.62, 0.2, 0.84], radii: [0.84, 0.5, 0.74] },
      { center: [0.54, 0.2, 0.78], radii: [0.82, 0.5, 0.72] },
      { center: [1.44, 0.22, 0.08], radii: [0.86, 0.52, 0.76] },
      { center: [0.66, 0.22, -0.82], radii: [0.84, 0.52, 0.74] },
      { center: [-0.66, 0.22, -0.78], radii: [0.86, 0.52, 0.76] },
      { center: [-0.86, 0.74, 0.2], radii: [0.86, 0.62, 0.78] },
      { center: [0.78, 0.7, 0.14], radii: [0.82, 0.6, 0.74] },
      { center: [0.06, 0.76, -0.58], radii: [0.82, 0.6, 0.74] },
      { center: [-0.08, 0.7, 0.62], radii: [0.72, 0.54, 0.66] },
      { center: [-0.42, 1.28, 0.04], radii: [0.92, 0.66, 0.84] },
      { center: [0.58, 1.14, 0.18], radii: [0.78, 0.58, 0.72] },
      { center: [-1.22, 0.9, -0.14], radii: [0.68, 0.52, 0.62] },
      { center: [0.16, 1.24, -0.32], radii: [0.7, 0.56, 0.64] },
      { center: [-0.14, 1.5, -0.04], radii: [0.74, 0.52, 0.68] },
    ],
    name: "congestus",
    thickness: 0.96,
  },
  {
    flatDepth: 0.21,
    flatLevel: 0.07,
    isHighLayer: false,
    lobes: [
      { center: [-2.42, 0.18, 0.3], radii: [0.74, 0.4, 0.64] },
      { center: [-1.62, 0.2, 0.06], radii: [0.84, 0.48, 0.74] },
      { center: [-0.76, 0.2, -0.12], radii: [0.9, 0.5, 0.8] },
      { center: [0.18, 0.2, -0.16], radii: [0.92, 0.5, 0.82] },
      { center: [1.08, 0.2, -0.02], radii: [0.86, 0.48, 0.76] },
      { center: [1.88, 0.2, 0.2], radii: [0.78, 0.44, 0.7] },
      { center: [2.52, 0.18, 0.38], radii: [0.64, 0.36, 0.58] },
      { center: [-0.34, 0.18, 0.56], radii: [0.8, 0.44, 0.68] },
      { center: [0.66, 0.18, 0.52], radii: [0.76, 0.42, 0.66] },
      { center: [-0.24, 0.2, -0.66], radii: [0.76, 0.44, 0.64] },
      { center: [-1.38, 0.56, -0.02], radii: [0.72, 0.48, 0.66] },
      { center: [-0.42, 0.74, -0.08], radii: [0.88, 0.6, 0.78] },
      { center: [0.56, 0.68, -0.04], radii: [0.84, 0.56, 0.74] },
      { center: [1.44, 0.52, 0.12], radii: [0.7, 0.46, 0.64] },
      { center: [-0.98, 0.44, 0.38], radii: [0.58, 0.4, 0.54] },
      { center: [0.06, 0.9, -0.06], radii: [0.68, 0.48, 0.62] },
    ],
    name: "bank",
    thickness: 0.84,
  },
  {
    flatDepth: 0.19,
    flatLevel: 0.06,
    isHighLayer: false,
    lobes: [
      { center: [-0.1, 0.5, -0.04], radii: [0.78, 0.56, 0.72] },
      { center: [-0.78, 0.2, 0.14], radii: [0.68, 0.44, 0.62] },
      { center: [0.24, 0.16, 0.48], radii: [0.58, 0.4, 0.54] },
      { center: [0.76, 0.2, -0.02], radii: [0.64, 0.42, 0.58] },
      { center: [-0.38, 0.2, -0.52], radii: [0.6, 0.42, 0.56] },
      { center: [0.38, 0.2, -0.5], radii: [0.58, 0.4, 0.54] },
      { center: [0.4, 0.44, 0.14], radii: [0.52, 0.38, 0.48] },
    ],
    name: "puff",
    thickness: 0.66,
  },
  {
    flatDepth: 0.19,
    flatLevel: 0.06,
    isHighLayer: false,
    lobes: [
      { center: [-1.54, 0.2, -0.04], radii: [0.7, 0.44, 0.64] },
      { center: [-0.8, 0.18, 0.48], radii: [0.7, 0.44, 0.62] },
      { center: [-0.2, 0.2, 0.06], radii: [0.58, 0.4, 0.54] },
      { center: [-0.84, 0.2, -0.5], radii: [0.68, 0.44, 0.6] },
      { center: [-0.88, 0.6, -0.02], radii: [0.82, 0.58, 0.74] },
      { center: [-0.36, 0.46, 0.14], radii: [0.54, 0.42, 0.5] },
      { center: [-1.26, 0.44, -0.18], radii: [0.56, 0.4, 0.52] },
      { center: [1.58, 0.26, 0.26], radii: [0.56, 0.36, 0.5] },
      { center: [1.24, 0.16, 0.34], radii: [0.4, 0.28, 0.38] },
      { center: [1.94, 0.16, 0.16], radii: [0.42, 0.26, 0.38] },
      { center: [1.56, 0.44, 0.22], radii: [0.4, 0.28, 0.36] },
    ],
    name: "pair",
    thickness: 0.76,
  },
  {
    flatDepth: 0.16,
    flatLevel: 0.05,
    isHighLayer: true,
    lobes: [
      { center: [-2.22, 0.15, -0.28], radii: [0.72, 0.29, 0.54], roughness: 0.08 },
      { center: [-1.38, 0.2, -0.08], radii: [0.86, 0.34, 0.64], roughness: 0.08 },
      { center: [-0.48, 0.23, 0.08], radii: [0.94, 0.38, 0.72], roughness: 0.085 },
      { center: [0.38, 0.21, 0.14], radii: [0.88, 0.36, 0.68], roughness: 0.08 },
      { center: [1.18, 0.18, 0.02], radii: [0.78, 0.31, 0.58], roughness: 0.08 },
      { center: [-0.94, 0.34, 0.04], radii: [0.64, 0.31, 0.5], roughness: 0.075 },
      { center: [0.02, 0.39, 0.12], radii: [0.72, 0.34, 0.56], roughness: 0.08 },
      { center: [0.74, 0.32, 0.1], radii: [0.6, 0.29, 0.46], roughness: 0.075 },
      { center: [-0.14, 0.17, -0.38], radii: [0.72, 0.28, 0.52], roughness: 0.075 },
      { center: [2.1, 0.15, -0.24], radii: [0.58, 0.25, 0.44], roughness: 0.075 },
      { center: [2.62, 0.13, -0.38], radii: [0.44, 0.2, 0.34], roughness: 0.075 },
    ],
    name: "altocumulus",
    thickness: 0.44,
  },
  {
    flatDepth: 0.26,
    flatLevel: 0.1,
    isHighLayer: false,
    lobes: [
      { center: [-2.18, 0.24, 0.16], radii: [0.98, 0.54, 0.88] },
      { center: [-1.18, 0.22, 1.08], radii: [0.96, 0.54, 0.86] },
      { center: [0.1, 0.22, 1.2], radii: [0.94, 0.52, 0.84] },
      { center: [1.26, 0.22, 0.96], radii: [0.94, 0.54, 0.86] },
      { center: [2.14, 0.24, 0.04], radii: [0.96, 0.54, 0.86] },
      { center: [1.18, 0.24, -1.04], radii: [0.98, 0.56, 0.88] },
      { center: [-0.2, 0.24, -1.16], radii: [0.96, 0.54, 0.86] },
      { center: [-1.32, 0.24, -0.94], radii: [0.96, 0.56, 0.86] },
      { center: [-1.42, 0.84, 0.22], radii: [0.98, 0.66, 0.88] },
      { center: [0.14, 0.82, 0.78], radii: [0.92, 0.64, 0.84] },
      { center: [1.38, 0.82, 0.18], radii: [0.96, 0.66, 0.86] },
      { center: [0.64, 0.86, -0.76], radii: [0.94, 0.66, 0.84] },
      { center: [-0.76, 0.88, -0.68], radii: [0.92, 0.64, 0.84] },
      { center: [-0.82, 1.46, 0.16], radii: [1.02, 0.72, 0.9] },
      { center: [0.76, 1.38, 0.1], radii: [0.96, 0.68, 0.86] },
      { center: [0.04, 1.48, -0.52], radii: [0.92, 0.66, 0.82] },
      { center: [-0.36, 1.98, 0.06], radii: [1.18, 0.68, 0.98] },
      { center: [0.98, 1.88, 0.14], radii: [1.0, 0.56, 0.84] },
    ],
    name: "thunderhead",
    thickness: 1,
  },
];

let cachedArchetypes: readonly CloudArchetype[] | null = null;

function flattenHeight(y: number, flatLevel: number, flatDepth: number): number {
  if (y >= flatLevel) {
    return y;
  }

  const below = flatLevel - y;

  return flatLevel - flatDepth * Math.tanh(below / flatDepth);
}

function measureEnclosingLobe(positions: Float32Array): {
  readonly lobe: CloudLobe;
  readonly maximumY: number;
  readonly minimumY: number;
} {
  let minimumX = Number.POSITIVE_INFINITY;
  let minimumY = Number.POSITIVE_INFINITY;
  let minimumZ = Number.POSITIVE_INFINITY;
  let maximumX = Number.NEGATIVE_INFINITY;
  let maximumY = Number.NEGATIVE_INFINITY;
  let maximumZ = Number.NEGATIVE_INFINITY;

  for (let offset = 0; offset < positions.length; offset += 3) {
    minimumX = Math.min(minimumX, positions[offset]);
    minimumY = Math.min(minimumY, positions[offset + 1]);
    minimumZ = Math.min(minimumZ, positions[offset + 2]);
    maximumX = Math.max(maximumX, positions[offset]);
    maximumY = Math.max(maximumY, positions[offset + 1]);
    maximumZ = Math.max(maximumZ, positions[offset + 2]);
  }

  const centerX = (minimumX + maximumX) / 2;
  const centerY = (minimumY + maximumY) / 2;
  const centerZ = (minimumZ + maximumZ) / 2;
  const halfX = Math.max((maximumX - minimumX) / 2, MINIMUM_RADIUS);
  const halfY = Math.max((maximumY - minimumY) / 2, MINIMUM_RADIUS);
  const halfZ = Math.max((maximumZ - minimumZ) / 2, MINIMUM_RADIUS);

  let widestRatio = 1;

  for (let offset = 0; offset < positions.length; offset += 3) {
    const ratio = Math.hypot(
      (positions[offset] - centerX) / halfX,
      (positions[offset + 1] - centerY) / halfY,
      (positions[offset + 2] - centerZ) / halfZ
    );

    widestRatio = Math.max(widestRatio, ratio);
  }

  const expansion = widestRatio * ENCLOSING_PADDING;

  return {
    lobe: {
      centerX,
      centerY,
      centerZ,
      radiusX: halfX * expansion,
      radiusY: halfY * expansion,
      radiusZ: halfZ * expansion,
    },
    maximumY,
    minimumY,
  };
}

function softenLobeNormals(positions: Float32Array, normals: Float32Array, lobe: CloudLobe): void {
  const inverseX = 1 / (lobe.radiusX * lobe.radiusX);
  const inverseY = 1 / (lobe.radiusY * lobe.radiusY);
  const inverseZ = 1 / (lobe.radiusZ * lobe.radiusZ);

  for (let offset = 0; offset < positions.length; offset += 3) {
    const radialX = (positions[offset] - lobe.centerX) * inverseX;
    const radialY = (positions[offset + 1] - lobe.centerY) * inverseY;
    const radialZ = (positions[offset + 2] - lobe.centerZ) * inverseZ;
    const radialLength = Math.hypot(radialX, radialY, radialZ);

    if (radialLength <= SMALLEST_LENGTH) {
      continue;
    }

    const blendedX = lerp(normals[offset], radialX / radialLength, ELLIPSOID_NORMAL_BLEND);
    const blendedY = lerp(normals[offset + 1], radialY / radialLength, ELLIPSOID_NORMAL_BLEND);
    const blendedZ = lerp(normals[offset + 2], radialZ / radialLength, ELLIPSOID_NORMAL_BLEND);
    const blendedLength = Math.hypot(blendedX, blendedY, blendedZ);

    if (blendedLength <= SMALLEST_LENGTH) {
      continue;
    }

    normals[offset] = blendedX / blendedLength;
    normals[offset + 1] = blendedY / blendedLength;
    normals[offset + 2] = blendedZ / blendedLength;
  }
}

function buildLobe(
  noise: VolumeNoise,
  blueprint: LobeBlueprint,
  flatLevel: number,
  flatDepth: number,
  seedIndex: number
): BuiltLobe {
  const detail = blueprint.detail === undefined ? DEFAULT_DETAIL : blueprint.detail;
  const frequency = blueprint.frequency === undefined ? DEFAULT_FREQUENCY : blueprint.frequency;
  const roughness = blueprint.roughness === undefined ? DEFAULT_ROUGHNESS : blueprint.roughness;
  const offset: Triple = [
    seedIndex * NOISE_OFFSET_STEP,
    seedIndex * (NOISE_OFFSET_STEP * 0.61) + 4.3,
    seedIndex * (NOISE_OFFSET_STEP * 0.83) - 9.1,
  ];

  const base = blob({ detail, frequency, noise, offset, radius: 1, roughness });
  const positions = new Float32Array(base.positions.length);
  const [centerX, centerY, centerZ] = blueprint.center;
  const [radiusX, radiusY, radiusZ] = blueprint.radii;

  for (let index = 0; index < positions.length; index += 3) {
    const worldX = centerX + base.positions[index] * radiusX;
    const rawY = centerY + base.positions[index + 1] * radiusY;
    const worldZ = centerZ + base.positions[index + 2] * radiusZ;

    positions[index] = worldX;
    positions[index + 1] = flattenHeight(rawY, flatLevel, flatDepth);
    positions[index + 2] = worldZ;
  }

  const normals = computeSmoothNormals(positions, base.indices);
  const measured = measureEnclosingLobe(positions);

  softenLobeNormals(positions, normals, measured.lobe);

  return {
    lobe: measured.lobe,
    maximumY: measured.maximumY,
    minimumY: measured.minimumY,
    shape: {
      along: base.along,
      around: base.around,
      indices: base.indices,
      normals,
      positions,
    },
  };
}

function liftBuiltLobe(built: BuiltLobe, liftY: number): BuiltLobe {
  const positions = new Float32Array(built.shape.positions);

  for (let offset = 1; offset < positions.length; offset += 3) {
    positions[offset] += liftY;
  }

  return {
    lobe: {
      ...built.lobe,
      centerY: built.lobe.centerY + liftY,
    },
    maximumY: built.maximumY + liftY,
    minimumY: built.minimumY + liftY,
    shape: {
      ...built.shape,
      positions,
    },
  };
}

function creviceOcclusionAt(
  position: Vector3,
  normal: Vector3,
  ownerIndex: number,
  lobes: readonly CloudLobe[]
): number {
  let openness = 1;

  for (let index = 0; index < lobes.length; index += 1) {
    if (index === ownerIndex) {
      continue;
    }

    const sibling = lobes[index];
    const ratio = Math.hypot(
      (position.x - sibling.centerX) / sibling.radiusX,
      (position.y - sibling.centerY) / sibling.radiusY,
      (position.z - sibling.centerZ) / sibling.radiusZ
    );
    const proximity = 1 - smoothstep(CREVICE_INNER, CREVICE_OUTER, ratio);

    if (proximity <= 0) {
      continue;
    }

    const towardX = sibling.centerX - position.x;
    const towardY = sibling.centerY - position.y;
    const towardZ = sibling.centerZ - position.z;
    const towardLength = Math.hypot(towardX, towardY, towardZ);

    const facing =
      towardLength > SMALLEST_LENGTH
        ? saturate(((normal.x * towardX + normal.y * towardY + normal.z * towardZ) / towardLength) * 0.5 + 0.58)
        : 1;
    const aboveWeight =
      towardLength > SMALLEST_LENGTH ? lerp(0.84, 1.2, saturate((towardY / towardLength) * 0.5 + 0.5)) : 1;
    const darkening = clamp(proximity * facing * aboveWeight * CREVICE_STRENGTH, 0, CREVICE_CAP);

    openness *= 1 - darkening;
  }

  const undersideSoftening = lerp(0.88, 1, saturate(normal.y * 0.5 + 0.55));

  return clamp(openness * undersideSoftening, MINIMUM_OCCLUSION, 1);
}

function measureFootprintAndSphere(positions: Float32Array): {
  readonly boundingCenter: Triple;
  readonly boundingRadius: number;
  readonly footprintRadius: number;
} {
  let minimumX = Number.POSITIVE_INFINITY;
  let minimumY = Number.POSITIVE_INFINITY;
  let minimumZ = Number.POSITIVE_INFINITY;
  let maximumX = Number.NEGATIVE_INFINITY;
  let maximumY = Number.NEGATIVE_INFINITY;
  let maximumZ = Number.NEGATIVE_INFINITY;
  let footprintRadius = 0;

  for (let offset = 0; offset < positions.length; offset += 3) {
    const x = positions[offset];
    const y = positions[offset + 1];
    const z = positions[offset + 2];

    minimumX = Math.min(minimumX, x);
    minimumY = Math.min(minimumY, y);
    minimumZ = Math.min(minimumZ, z);
    maximumX = Math.max(maximumX, x);
    maximumY = Math.max(maximumY, y);
    maximumZ = Math.max(maximumZ, z);
    footprintRadius = Math.max(footprintRadius, Math.hypot(x, z));
  }

  const centerX = (minimumX + maximumX) / 2;
  const centerY = (minimumY + maximumY) / 2;
  const centerZ = (minimumZ + maximumZ) / 2;

  let boundingRadius = 0;

  for (let offset = 0; offset < positions.length; offset += 3) {
    boundingRadius = Math.max(
      boundingRadius,
      Math.hypot(positions[offset] - centerX, positions[offset + 1] - centerY, positions[offset + 2] - centerZ)
    );
  }

  return {
    boundingCenter: [centerX, centerY, centerZ],
    boundingRadius: boundingRadius * ENCLOSING_PADDING,
    footprintRadius,
  };
}

function addBakedLobe(
  builder: MeshBuilder,
  built: BuiltLobe,
  lobeIndex: number,
  lobes: readonly CloudLobe[],
  totalHeight: number,
  heightFraction: Float32Array,
  occlusion: Float32Array,
  startIndex: number
): number {
  const lobeSpan = Math.max(built.maximumY - built.minimumY, MINIMUM_RADIUS);

  let writeIndex = startIndex;

  builder.add(built.shape, {
    style: {
      shade: (point) => {
        const cloudLevel = saturate(point.position.y / totalHeight);
        const lobeLevel = saturate((point.position.y - built.minimumY) / lobeSpan);
        const bakedOcclusion = creviceOcclusionAt(point.position, point.normal, lobeIndex, lobes);

        heightFraction[writeIndex] = cloudLevel * CLOUD_HEIGHT_WEIGHT + lobeLevel * LOBE_HEIGHT_WEIGHT;
        occlusion[writeIndex] = bakedOcclusion;
        writeIndex += 1;

        return bakedOcclusion;
      },
    },
  });

  return writeIndex;
}

function buildArchetype(noise: VolumeNoise, blueprint: ArchetypeBlueprint, archetypeIndex: number): CloudArchetype {
  const rawLobes = blueprint.lobes.map((lobeBlueprint, lobeIndex) => {
    return buildLobe(noise, lobeBlueprint, blueprint.flatLevel, blueprint.flatDepth, archetypeIndex * 31 + lobeIndex);
  });

  const lowestY = rawLobes.reduce((lowest, built) => {
    return Math.min(lowest, built.minimumY);
  }, Number.POSITIVE_INFINITY);
  const liftedLobes = rawLobes.map((built) => {
    return liftBuiltLobe(built, -lowestY);
  });
  const lobes = liftedLobes.map((built) => {
    return built.lobe;
  });
  const topY = liftedLobes.reduce((highest, built) => {
    return Math.max(highest, built.maximumY);
  }, 0);
  const totalHeight = Math.max(topY, MINIMUM_RADIUS);
  const totalVertices = liftedLobes.reduce((sum, built) => {
    return sum + shapeVertexCount(built.shape);
  }, 0);

  const heightFraction = new Float32Array(totalVertices);
  const occlusion = new Float32Array(totalVertices);
  const builder = new MeshBuilder();

  let cursor = 0;

  for (const [lobeIndex, built] of liftedLobes.entries()) {
    cursor = addBakedLobe(builder, built, lobeIndex, lobes, totalHeight, heightFraction, occlusion, cursor);
  }

  const mesh = builder.build();
  const sphere = measureFootprintAndSphere(mesh.positions);

  return {
    bottomY: mesh.bounds.minimum[1],
    boundingCenter: sphere.boundingCenter,
    boundingRadius: sphere.boundingRadius,
    footprintRadius: sphere.footprintRadius,
    heightFraction,
    isHighLayer: blueprint.isHighLayer,
    lobes,
    mesh,
    name: blueprint.name,
    occlusion,
    thickness: blueprint.thickness,
    topY: mesh.bounds.maximum[1],
  };
}

export function buildCloudArchetypes(): readonly CloudArchetype[] {
  if (cachedArchetypes !== null) {
    return cachedArchetypes;
  }

  const noise = createVolumeNoise(createRandom(CLOUD_NOISE_SEED));

  cachedArchetypes = ARCHETYPE_BLUEPRINTS.map((blueprint, index) => {
    return buildArchetype(noise, blueprint, index);
  });

  return cachedArchetypes;
}
