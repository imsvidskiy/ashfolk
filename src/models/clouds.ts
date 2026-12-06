import type { Vector3 } from "three";
import { clamp, lerp, saturate, smoothstep } from "../shared/math.ts";
import { createVolumeNoise, type VolumeNoise } from "../shared/noise.ts";
import { createRandom } from "../shared/random.ts";
import { MeshBuilder } from "./mesh/mesh-builder.ts";
import type { MeshData } from "./mesh/mesh-data.ts";
import { computeSmoothNormals, type Shape, shapeVertexCount } from "./mesh/shape.ts";
import { blob } from "./mesh/shapes.ts";
import type { Triple } from "./mesh/transforms.ts";

export const CLOUD_ARCHETYPE_NAMES = ["cumulus", "congestus", "bank", "puff", "pair", "altocumulus"] as const;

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

type CloudArchetypeName = (typeof CLOUD_ARCHETYPE_NAMES)[number];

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
    flatDepth: 0.2,
    flatLevel: 0.08,
    isHighLayer: false,
    lobes: [
      { center: [-1.04, 0.18, 0.08], radii: [0.68, 0.46, 0.6] },
      { center: [-0.42, 0.16, 0.56], radii: [0.64, 0.44, 0.56] },
      { center: [0.32, 0.16, 0.54], radii: [0.6, 0.42, 0.54] },
      { center: [1.02, 0.19, 0.06], radii: [0.66, 0.45, 0.58] },
      { center: [0.46, 0.18, -0.54], radii: [0.64, 0.45, 0.56] },
      { center: [-0.46, 0.18, -0.52], radii: [0.66, 0.46, 0.58] },
      { center: [-0.2, 0.68, -0.02], radii: [0.76, 0.68, 0.7] },
      { center: [0.54, 0.52, 0.1], radii: [0.58, 0.52, 0.54] },
      { center: [-0.62, 0.48, -0.18], radii: [0.52, 0.48, 0.5] },
      { center: [0.06, 0.14, 0.72], radii: [0.44, 0.34, 0.42] },
    ],
    name: "cumulus",
    thickness: 0.84,
  },
  {
    flatDepth: 0.22,
    flatLevel: 0.08,
    isHighLayer: false,
    lobes: [
      { center: [-1.08, 0.2, 0.1], radii: [0.7, 0.48, 0.64] },
      { center: [-0.46, 0.18, 0.66], radii: [0.68, 0.46, 0.62] },
      { center: [0.4, 0.18, 0.62], radii: [0.66, 0.46, 0.6] },
      { center: [1.08, 0.2, 0.06], radii: [0.68, 0.48, 0.62] },
      { center: [0.48, 0.2, -0.64], radii: [0.68, 0.48, 0.6] },
      { center: [-0.5, 0.2, -0.62], radii: [0.7, 0.48, 0.62] },
      { center: [-0.54, 0.72, 0.14], radii: [0.66, 0.64, 0.62] },
      { center: [0.5, 0.7, 0.12], radii: [0.64, 0.62, 0.6] },
      { center: [0.04, 0.74, -0.44], radii: [0.64, 0.62, 0.58] },
      { center: [-0.14, 1.32, 0.02], radii: [0.74, 0.72, 0.68] },
      { center: [0.44, 1.08, 0.18], radii: [0.54, 0.56, 0.52] },
      { center: [-0.92, 0.82, -0.14], radii: [0.48, 0.48, 0.46] },
    ],
    name: "congestus",
    thickness: 1,
  },
  {
    flatDepth: 0.19,
    flatLevel: 0.06,
    isHighLayer: false,
    lobes: [
      { center: [-2.12, 0.16, 0.28], radii: [0.62, 0.36, 0.54] },
      { center: [-1.42, 0.18, 0.06], radii: [0.7, 0.44, 0.62] },
      { center: [-0.66, 0.18, -0.1], radii: [0.74, 0.46, 0.66] },
      { center: [0.14, 0.18, -0.14], radii: [0.76, 0.46, 0.68] },
      { center: [0.92, 0.18, -0.02], radii: [0.72, 0.44, 0.64] },
      { center: [1.62, 0.18, 0.18], radii: [0.66, 0.4, 0.58] },
      { center: [2.2, 0.16, 0.36], radii: [0.54, 0.32, 0.48] },
      { center: [-0.28, 0.16, 0.44], radii: [0.66, 0.4, 0.54] },
      { center: [0.56, 0.16, 0.42], radii: [0.62, 0.38, 0.52] },
      { center: [-1.2, 0.52, -0.02], radii: [0.58, 0.46, 0.52] },
      { center: [-0.36, 0.66, -0.08], radii: [0.7, 0.58, 0.62] },
      { center: [0.46, 0.6, -0.04], radii: [0.66, 0.54, 0.58] },
      { center: [1.24, 0.48, 0.1], radii: [0.56, 0.44, 0.5] },
      { center: [-0.88, 0.38, 0.32], radii: [0.46, 0.36, 0.44] },
    ],
    name: "bank",
    thickness: 0.78,
  },
  {
    flatDepth: 0.18,
    flatLevel: 0.06,
    isHighLayer: false,
    lobes: [
      { center: [-0.08, 0.48, -0.06], radii: [0.64, 0.58, 0.58] },
      { center: [-0.66, 0.18, 0.12], radii: [0.56, 0.42, 0.5] },
      { center: [0.2, 0.14, 0.38], radii: [0.46, 0.36, 0.42] },
      { center: [0.64, 0.18, -0.02], radii: [0.52, 0.4, 0.48] },
      { center: [-0.32, 0.18, -0.44], radii: [0.48, 0.38, 0.44] },
      { center: [0.3, 0.18, -0.42], radii: [0.46, 0.36, 0.42] },
    ],
    name: "puff",
    thickness: 0.62,
  },
  {
    flatDepth: 0.18,
    flatLevel: 0.06,
    isHighLayer: false,
    lobes: [
      { center: [-1.42, 0.18, -0.04], radii: [0.58, 0.4, 0.52] },
      { center: [-0.74, 0.16, 0.42], radii: [0.58, 0.4, 0.5] },
      { center: [-0.14, 0.18, 0.06], radii: [0.54, 0.38, 0.48] },
      { center: [-0.78, 0.18, -0.44], radii: [0.56, 0.4, 0.5] },
      { center: [-0.82, 0.58, -0.02], radii: [0.66, 0.58, 0.6] },
      { center: [-0.3, 0.44, 0.14], radii: [0.46, 0.42, 0.44] },
      { center: [-1.14, 0.42, -0.18], radii: [0.44, 0.38, 0.42] },
      { center: [1.46, 0.24, 0.26], radii: [0.44, 0.34, 0.4] },
      { center: [1.14, 0.14, 0.34], radii: [0.34, 0.25, 0.32] },
      { center: [1.78, 0.14, 0.16], radii: [0.32, 0.24, 0.3] },
    ],
    name: "pair",
    thickness: 0.72,
  },
  {
    flatDepth: 0.16,
    flatLevel: 0.05,
    isHighLayer: true,
    lobes: [
      { center: [-2.05, 0.15, -0.26], radii: [0.64, 0.3, 0.46], roughness: 0.08 },
      { center: [-1.28, 0.21, -0.08], radii: [0.76, 0.36, 0.56], roughness: 0.08 },
      { center: [-0.46, 0.24, 0.08], radii: [0.84, 0.41, 0.62], roughness: 0.085 },
      { center: [0.34, 0.22, 0.14], radii: [0.78, 0.38, 0.58], roughness: 0.08 },
      { center: [1.06, 0.18, 0.02], radii: [0.68, 0.32, 0.5], roughness: 0.08 },
      { center: [-0.86, 0.36, 0.04], radii: [0.56, 0.33, 0.42], roughness: 0.075 },
      { center: [0.02, 0.41, 0.12], radii: [0.62, 0.36, 0.46], roughness: 0.08 },
      { center: [0.66, 0.33, 0.1], radii: [0.5, 0.3, 0.38], roughness: 0.075 },
      { center: [1.96, 0.15, -0.24], radii: [0.5, 0.26, 0.36], roughness: 0.075 },
      { center: [2.46, 0.13, -0.36], radii: [0.36, 0.21, 0.28], roughness: 0.075 },
    ],
    name: "altocumulus",
    thickness: 0.4,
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
