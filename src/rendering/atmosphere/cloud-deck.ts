import { type Ray, Vector3 } from "three/webgpu";
import type { CloudArchetype, CloudArchetypeName, CloudLobe } from "../../models/clouds.ts";
import { clamp, FULL_TURN, hashToUnit, lerp, saturate, smoothstep } from "../../shared/math.ts";
import { createRandom, shuffle } from "../../shared/random.ts";
import type { IslandShapeKind } from "../../world/island-shape.ts";

export const CLOUD_FADE_MARGIN = 22;
export const CLOUD_FADE_BAND = 95;
export const CLOUD_FADE_REACH = CLOUD_FADE_MARGIN + CLOUD_FADE_BAND;
export const CLOUD_PICK_MINIMUM_VISIBILITY = 0.35;
export const CLOUD_MINIMUM_CLEARANCE = 140;
export const CLOUD_WRAP_FACTOR = 1.16;
export const CLOUD_DRAG_FACTOR = 1.08;
export const CLOUD_HIDDEN_SCALE = 0.04;
export const CLOUD_MAX_MERGE_MASS = 8;
export const CLOUD_ABSORB_DURATION = 0.28;
export const CLOUD_RESPAWN_DELAY = 50;

const REFERENCE_HALF_SIZE = 3200;
const MINIMUM_CLOUD_COUNT = 8;
const DECK_SEED_SALT = 61_331;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const EDGE_FADE_START_FACTOR = 0.94;
const FAIR_SPAWN_RADIUS_FACTOR = 0.84;
const OUTER_SPAWN_RADIUS_FACTOR = 0.96;
const SQUARE_CORNER_SPREAD = 0.55;
const CORE_CLOUD_SHARE = 0.2;
const FAIR_WEATHER_SHARE = 0.44;
const WEATHER_SMOOTH_RATE = 1.6;
const HIGH_LAYER_CLEARANCE = 180;
const TARGET_CLEARANCE_BUFFER = 20;
const FOOTPRINT_LOOKAHEAD = 1.12;
const ALTITUDE_RISE_RATE = 3;
const ALTITUDE_SETTLE_RATE = 1.15;

const LOWER_BASE_ALTITUDE_MINIMUM = 620;
const LOWER_BASE_ALTITUDE_MAXIMUM = 820;
const HIGH_BASE_ALTITUDE_MINIMUM = 890;
const HIGH_BASE_ALTITUDE_MAXIMUM = 1040;

const LOWER_SCALE_MINIMUM = 104;
const LOWER_SCALE_MAXIMUM = 174;
const THUNDERHEAD_SCALE_MINIMUM = 124;
const THUNDERHEAD_SCALE_MAXIMUM = 178;
const HIGH_SCALE_MINIMUM = 114;
const HIGH_SCALE_MAXIMUM = 166;

const LOWER_DRIFT_MINIMUM = 1.65;
const LOWER_DRIFT_MAXIMUM = 2.25;
const HIGH_DRIFT_MINIMUM = 2.3;
const HIGH_DRIFT_MAXIMUM = 2.95;

const BREATH_BOB_AMPLITUDE = 5.5;
const BREATH_BOB_RATE = 0.24;
const BREATH_SCALE_AMPLITUDE = 0.018;
const BREATH_SCALE_RATE = 0.31;

const DRAG_SPRING_RATE = 14;
const VELOCITY_SMOOTH_RATE = 10;
const FLING_DAMPING_RATE = 2.4;
const MAXIMUM_FLING_SPEED = 420;
const MINIMUM_FLING_SPEED = 0.5;
const MINIMUM_PLANE_SLOPE = 0.03;
const SNAP_MOVE_THRESHOLD = 30;

const MERGE_MINIMUM_SCALE = 0.22;
const MERGE_RADIUS_SCALE = 0.85;
const MERGE_MAX_ALTITUDE_GAP = 650;
const MERGE_PREVIEW_RATIO = 0.92;
const MERGE_DRAG_OVERLAP_RATIO = 0.56;
const MERGE_DROP_OVERLAP_RATIO = 0.74;
const MERGE_FLING_OVERLAP_RATIO = 0.62;
const MINIMUM_MERGE_FLING_SPEED = 18;
const MERGE_HORIZONTAL_EXPONENT = 0.34;
const MERGE_VERTICAL_EXPONENT = 0.3;
const MERGE_GROW_RATE = 7.5;
const MERGE_PULSE_DURATION = 0.42;
const MERGE_PULSE_HORIZONTAL = 0.14;
const MERGE_PULSE_VERTICAL = 0.22;
const MERGE_BASE_SCALE_BLEND = 0.55;
const MERGE_ALTITUDE_BLEND = 0.35;
const MERGE_THICKNESS_PER_MASS = 0.08;
const MERGE_MASS_SETTLE_EPSILON = 0.01;
const RESPAWN_JITTER_SECONDS = 18;
const RESPAWN_FADE_RATE = 0.7;
const RESPAWN_ANGLE_SPREAD = 1.08;
const ROUND_WRAP_CHORD_MARGIN = 0.96;
const ROUND_WRAP_ACROSS_LIMIT = 0.94;
const ROUND_WRAP_EPSILON = 0.01;
const TINY_VECTOR_LENGTH = 1e-4;

const HOVER_HIGHLIGHT = 0.58;
const MERGE_PREVIEW_HIGHLIGHT = 0.74;
const MERGE_FLASH_HIGHLIGHT = 0.68;
const MERGE_FLASH_RATE = 5.5;
const HELD_HIGHLIGHT = 1;
const HIGHLIGHT_RATE = 12;

const FOOTPRINT_DIRECTIONS: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_value, index) => {
  const angle = (index / 8) * FULL_TURN;

  return [Math.cos(angle), Math.sin(angle)];
});

const FAIR_WEATHER_ORDER: readonly CloudArchetypeName[] = [
  "cumulus",
  "congestus",
  "puff",
  "bank",
  "thunderhead",
  "pair",
  "cumulus",
  "altocumulus",
  "congestus",
  "puff",
] as const;

const WEIGHTED_ARCHETYPES: readonly CloudArchetypeName[] = [
  "cumulus",
  "cumulus",
  "cumulus",
  "congestus",
  "congestus",
  "congestus",
  "bank",
  "bank",
  "thunderhead",
  "thunderhead",
  "puff",
  "puff",
  "pair",
  "altocumulus",
  "altocumulus",
] as const;

const ARCHETYPE_TIER: Readonly<Record<CloudArchetypeName, number>> = {
  altocumulus: 0,
  bank: 2,
  congestus: 2,
  cumulus: 1,
  pair: 0,
  puff: 0,
  thunderhead: 3,
};

export type TerrainHeightProbe = (x: number, z: number) => number;

export interface CloudDeckOptions {
  readonly archetypes: readonly CloudArchetype[];
  readonly baseCount: number;
  readonly halfSize: number;
  readonly heightAt: TerrainHeightProbe;
  readonly initialCloudCover: number;
  readonly initialStorm?: number;
  readonly seed: number;
  readonly shape?: IslandShapeKind;
}

export interface CloudDeckUpdate {
  readonly cameraPosition: Vector3;
  readonly cloudCover: number;
  readonly gameSeconds: number;
  readonly realSeconds: number;
  readonly storm: number;
  readonly windX: number;
  readonly windZ: number;
}

export interface CloudPick {
  readonly distance: number;
  readonly id: number;
  readonly point: Vector3;
}

export interface CloudInstanceState {
  readonly altitude: number;
  readonly archetypeIndex: number;
  readonly baseAltitude: number;
  readonly baseScaleX: number;
  readonly baseScaleY: number;
  readonly baseScaleZ: number;
  readonly cameraVisibility: number;
  readonly drawnY: number;
  readonly highlight: number;
  readonly id: number;
  readonly isAbsorbing: boolean;
  readonly isVisible: boolean;
  readonly mass: number;
  readonly mergeCount: number;
  readonly phase: number;
  readonly scaleFactor: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly scaleZ: number;
  readonly thickness: number;
  readonly tint: number;
  readonly velocityX: number;
  readonly velocityZ: number;
  readonly x: number;
  readonly yaw: number;
  readonly z: number;
}

interface MutableCloud {
  absorbedById: number | null;
  absorbProgress: number;
  absorbStartScaleX: number;
  absorbStartScaleY: number;
  absorbStartScaleZ: number;
  absorbStartX: number;
  absorbStartY: number;
  absorbStartZ: number;
  altitude: number;
  readonly appearFull: number;
  readonly appearStart: number;
  archetypeIndex: number;
  baseAltitude: number;
  readonly baseArchetypeIndex: number;
  baseScaleX: number;
  baseScaleY: number;
  baseScaleZ: number;
  readonly baseThickness: number;
  cameraVisibility: number;
  displayedMass: number;
  drawnY: number;
  readonly driftFactor: number;
  highlight: number;
  readonly id: number;
  readonly initialBaseAltitude: number;
  readonly initialBaseScaleX: number;
  readonly initialBaseScaleY: number;
  readonly initialBaseScaleZ: number;
  isAbsorbing: boolean;
  isVisible: boolean;
  mass: number;
  mergeCount: number;
  mergeFlash: number;
  mergePulse: number;
  readonly phase: number;
  respawnCooldown: number;
  respawnScale: number;
  scaleFactor: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  thickness: number;
  readonly tint: number;
  velocityX: number;
  velocityZ: number;
  weatherFactor: number;
  x: number;
  readonly yaw: number;
  z: number;
}

interface ActiveDrag {
  readonly cloudId: number;
  readonly grabOffsetX: number;
  readonly grabOffsetZ: number;
  hasMoved: boolean;
  readonly originX: number;
  readonly originZ: number;
  readonly planeY: number;
  snapTargetId: number | null;
  targetX: number;
  targetZ: number;
}

function wrapCoordinate(value: number, limit: number): number {
  const span = limit * 2;

  return ((((value + limit) % span) + span) % span) - limit;
}

function shapeExtent(x: number, z: number, shape: IslandShapeKind): number {
  return shape === "round" ? Math.hypot(x, z) : Math.max(Math.abs(x), Math.abs(z));
}

function clampToShape(x: number, z: number, limit: number, shape: IslandShapeKind): readonly [number, number] {
  if (shape === "square") {
    return [clamp(x, -limit, limit), clamp(z, -limit, limit)];
  }

  const distance = Math.hypot(x, z);

  if (distance <= limit || distance <= TINY_VECTOR_LENGTH) {
    return [x, z];
  }

  const factor = limit / distance;

  return [x * factor, z * factor];
}

function wrapRoundPosition(
  x: number,
  z: number,
  windX: number,
  windZ: number,
  limit: number
): readonly [number, number] {
  const windSpeed = Math.hypot(windX, windZ);
  const distance = Math.hypot(x, z);
  const axisX = windSpeed > TINY_VECTOR_LENGTH ? windX / windSpeed : -x / Math.max(distance, TINY_VECTOR_LENGTH);
  const axisZ = windSpeed > TINY_VECTOR_LENGTH ? windZ / windSpeed : -z / Math.max(distance, TINY_VECTOR_LENGTH);
  const along = x * axisX + z * axisZ;

  let across = -x * axisZ + z * axisX;

  if (Math.abs(across) >= limit * ROUND_WRAP_CHORD_MARGIN) {
    across = wrapCoordinate(across, limit * ROUND_WRAP_ACROSS_LIMIT);
  }

  const halfChord = Math.sqrt(Math.max(1, limit * limit - across * across));
  const wrappedAlong = wrapCoordinate(along, halfChord);

  return clampToShape(
    wrappedAlong * axisX - across * axisZ,
    wrappedAlong * axisZ + across * axisX,
    limit - ROUND_WRAP_EPSILON,
    "round"
  );
}

function evolvedArchetypeName(
  hostName: CloudArchetypeName,
  guestName: CloudArchetypeName,
  mergedMass: number
): CloudArchetypeName {
  const highestTier = Math.max(ARCHETYPE_TIER[hostName], ARCHETYPE_TIER[guestName]);

  if (highestTier >= 3 || mergedMass >= 4 || hostName === "congestus" || guestName === "congestus") {
    return "thunderhead";
  }

  if (highestTier >= 1) {
    return mergedMass >= 3 ? "thunderhead" : "congestus";
  }

  if (hostName === "altocumulus" && guestName === "altocumulus") {
    return "bank";
  }

  return "cumulus";
}

function appearanceBand(rank: number): { readonly full: number; readonly start: number } {
  if (rank < CORE_CLOUD_SHARE) {
    return { full: 0.08, start: -0.06 };
  }

  if (rank < FAIR_WEATHER_SHARE) {
    const share = (rank - CORE_CLOUD_SHARE) / (FAIR_WEATHER_SHARE - CORE_CLOUD_SHARE);
    const start = lerp(0.045, 0.082, share);

    return { full: start + 0.095, start };
  }

  const share = (rank - FAIR_WEATHER_SHARE) / (1 - FAIR_WEATHER_SHARE);
  const start = lerp(0.14, 0.84, share);

  return { full: Math.min(1, start + 0.18), start };
}

function scaleRangeFor(archetype: CloudArchetype): readonly [number, number] {
  if (archetype.isHighLayer) {
    return [HIGH_SCALE_MINIMUM, HIGH_SCALE_MAXIMUM];
  }

  if (archetype.name === "thunderhead") {
    return [THUNDERHEAD_SCALE_MINIMUM, THUNDERHEAD_SCALE_MAXIMUM];
  }

  return [LOWER_SCALE_MINIMUM, LOWER_SCALE_MAXIMUM];
}

function isCloudActive(cloud: MutableCloud): boolean {
  return cloud.absorbedById === null && cloud.respawnCooldown <= 0;
}

function isCloudMergeable(cloud: MutableCloud): boolean {
  return isCloudActive(cloud) && cloud.isVisible && cloud.scaleFactor > MERGE_MINIMUM_SCALE;
}

function isCloudPickable(cloud: MutableCloud): boolean {
  return isCloudActive(cloud) && cloud.isVisible && cloud.cameraVisibility > CLOUD_PICK_MINIMUM_VISIBILITY;
}

function stepCloudFactors(
  cloud: MutableCloud,
  cloudCover: number,
  realSeconds: number,
  weatherBlend: number,
  growBlend: number,
  flashDecay: number,
  respawnBlend: number
): void {
  const targetWeather = smoothstep(cloud.appearStart, cloud.appearFull, cloudCover);

  if (Math.abs(targetWeather - cloud.weatherFactor) > TINY_VECTOR_LENGTH && weatherBlend > 0) {
    cloud.weatherFactor = lerp(cloud.weatherFactor, targetWeather, weatherBlend);
  } else if (Math.abs(targetWeather - cloud.weatherFactor) <= TINY_VECTOR_LENGTH) {
    cloud.weatherFactor = targetWeather;
  }

  if (Math.abs(cloud.mass - cloud.displayedMass) > TINY_VECTOR_LENGTH && growBlend > 0) {
    cloud.displayedMass = lerp(cloud.displayedMass, cloud.mass, growBlend);
  } else if (Math.abs(cloud.mass - cloud.displayedMass) <= TINY_VECTOR_LENGTH) {
    cloud.displayedMass = cloud.mass;
  }

  if (cloud.mergePulse > 0 && realSeconds > 0) {
    cloud.mergePulse = Math.max(0, cloud.mergePulse - realSeconds / MERGE_PULSE_DURATION);
  }

  if (cloud.mergeFlash > 0 && realSeconds > 0) {
    cloud.mergeFlash *= flashDecay;

    if (cloud.mergeFlash < TINY_VECTOR_LENGTH) {
      cloud.mergeFlash = 0;
    }
  }

  if (cloud.respawnScale < 1 && respawnBlend > 0) {
    cloud.respawnScale = lerp(cloud.respawnScale, 1, respawnBlend);

    if (1 - cloud.respawnScale < TINY_VECTOR_LENGTH) {
      cloud.respawnScale = 1;
    }
  }
}

function mergeRadiusOf(cloud: MutableCloud, archetype: CloudArchetype): number {
  return archetype.footprintRadius * ((cloud.scaleX + cloud.scaleZ) * 0.5) * MERGE_RADIUS_SCALE;
}

function isWithinMergeReach(
  first: MutableCloud,
  firstArchetype: CloudArchetype,
  second: MutableCloud,
  secondArchetype: CloudArchetype,
  ratio: number
): boolean {
  if (Math.abs(first.drawnY - second.drawnY) > MERGE_MAX_ALTITUDE_GAP) {
    return false;
  }

  const combined = mergeRadiusOf(first, firstArchetype) + mergeRadiusOf(second, secondArchetype);

  return Math.hypot(first.x - second.x, first.z - second.z) <= combined * ratio;
}

function archetypeIndexByName(archetypes: readonly CloudArchetype[], name: string): number {
  const found = archetypes.findIndex((archetype) => {
    return archetype.name === name;
  });

  return Math.max(found, 0);
}

function scaledCloudCount(baseCount: number, halfSize: number): number {
  const areaShare = (halfSize / REFERENCE_HALF_SIZE) ** 2;

  return Math.max(MINIMUM_CLOUD_COUNT, Math.round(baseCount * areaShare));
}

function toLocalHorizontal(worldX: number, worldZ: number, cosine: number, sine: number): readonly [number, number] {
  return [worldX * cosine - worldZ * sine, worldZ * cosine + worldX * sine];
}

function ellipsoidSurfaceDistance(
  localX: number,
  localY: number,
  localZ: number,
  lobe: CloudLobe,
  scaleX: number,
  scaleY: number,
  scaleZ: number
): number {
  const radiusX = lobe.radiusX * scaleX;
  const radiusY = lobe.radiusY * scaleY;
  const radiusZ = lobe.radiusZ * scaleZ;

  if (radiusX <= 0 || radiusY <= 0 || radiusZ <= 0) {
    return Number.POSITIVE_INFINITY;
  }

  const deltaX = localX - lobe.centerX * scaleX;
  const deltaY = localY - lobe.centerY * scaleY;
  const deltaZ = localZ - lobe.centerZ * scaleZ;

  const scaledX = deltaX / radiusX;
  const scaledY = deltaY / radiusY;
  const scaledZ = deltaZ / radiusZ;
  const ratio = Math.hypot(scaledX, scaledY, scaledZ);

  if (ratio <= 1) {
    return 0;
  }

  const gradient = Math.hypot(scaledX / radiusX, scaledY / radiusY, scaledZ / radiusZ);

  return gradient > 0 ? (ratio * (ratio - 1)) / gradient : 0;
}

function raySphereHit(ray: Ray, centerX: number, centerY: number, centerZ: number, radius: number): number | null {
  const offsetX = ray.origin.x - centerX;
  const offsetY = ray.origin.y - centerY;
  const offsetZ = ray.origin.z - centerZ;

  const halfB = offsetX * ray.direction.x + offsetY * ray.direction.y + offsetZ * ray.direction.z;
  const c = offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ - radius * radius;
  const discriminant = halfB * halfB - c;

  if (discriminant < 0) {
    return null;
  }

  const root = Math.sqrt(discriminant);
  const first = -halfB - root;

  if (first >= 0) {
    return first;
  }

  return -halfB + root >= 0 ? 0 : null;
}

function rayEllipsoidHit(
  originX: number,
  originY: number,
  originZ: number,
  directionX: number,
  directionY: number,
  directionZ: number,
  lobe: CloudLobe,
  scaleX: number,
  scaleY: number,
  scaleZ: number
): number | null {
  const radiusX = lobe.radiusX * scaleX;
  const radiusY = lobe.radiusY * scaleY;
  const radiusZ = lobe.radiusZ * scaleZ;

  if (radiusX <= 0 || radiusY <= 0 || radiusZ <= 0) {
    return null;
  }

  const fromX = (originX - lobe.centerX * scaleX) / radiusX;
  const fromY = (originY - lobe.centerY * scaleY) / radiusY;
  const fromZ = (originZ - lobe.centerZ * scaleZ) / radiusZ;

  const alongX = directionX / radiusX;
  const alongY = directionY / radiusY;
  const alongZ = directionZ / radiusZ;

  const a = alongX * alongX + alongY * alongY + alongZ * alongZ;
  const b = 2 * (fromX * alongX + fromY * alongY + fromZ * alongZ);
  const c = fromX * fromX + fromY * fromY + fromZ * fromZ - 1;
  const discriminant = b * b - 4 * a * c;

  if (discriminant < 0 || a <= 0) {
    return null;
  }

  const root = Math.sqrt(discriminant);
  const near = (-b - root) / (2 * a);

  if (near >= 0) {
    return near;
  }

  return (-b + root) / (2 * a) >= 0 ? 0 : null;
}

function intersectHorizontalPlane(ray: Ray, planeY: number): readonly [number, number] | null {
  if (Math.abs(ray.direction.y) < MINIMUM_PLANE_SLOPE) {
    return null;
  }

  const travel = (planeY - ray.origin.y) / ray.direction.y;

  if (travel <= 0) {
    return null;
  }

  return [ray.origin.x + ray.direction.x * travel, ray.origin.z + ray.direction.z * travel];
}

function peakTerrainUnder(
  heightAt: TerrainHeightProbe,
  halfSize: number,
  x: number,
  z: number,
  radius: number
): number {
  let highest = Number.NEGATIVE_INFINITY;

  if (Math.abs(x) <= halfSize && Math.abs(z) <= halfSize) {
    highest = heightAt(x, z);
  }

  for (const ringShare of [0.5, 1]) {
    const ringRadius = radius * ringShare;

    for (const [directionX, directionZ] of FOOTPRINT_DIRECTIONS) {
      const sampleX = x + directionX * ringRadius;
      const sampleZ = z + directionZ * ringRadius;

      if (Math.abs(sampleX) <= halfSize && Math.abs(sampleZ) <= halfSize) {
        highest = Math.max(highest, heightAt(sampleX, sampleZ));
      }
    }
  }

  return highest;
}

function clearanceFootprint(cloud: MutableCloud, archetype: CloudArchetype): number {
  return archetype.footprintRadius * Math.max(cloud.scaleX, cloud.scaleZ, cloud.baseScaleX * 0.5) * FOOTPRINT_LOOKAHEAD;
}

function clampVelocity(cloud: MutableCloud): void {
  const speed = Math.hypot(cloud.velocityX, cloud.velocityZ);

  if (speed > MAXIMUM_FLING_SPEED) {
    const factor = MAXIMUM_FLING_SPEED / speed;

    cloud.velocityX *= factor;
    cloud.velocityZ *= factor;
  }
}

export function cloudVolumeDistance(
  cameraPosition: Vector3,
  cloud: Pick<CloudInstanceState, "drawnY" | "scaleX" | "scaleY" | "scaleZ" | "x" | "yaw" | "z">,
  archetype: CloudArchetype
): number {
  const widestScale = Math.max(cloud.scaleX, cloud.scaleY, cloud.scaleZ);
  const cosine = Math.cos(cloud.yaw);
  const sine = Math.sin(cloud.yaw);
  const [centerLocalX, centerLocalY, centerLocalZ] = archetype.boundingCenter;
  const centerWorldX = cloud.x + centerLocalX * cloud.scaleX * cosine + centerLocalZ * cloud.scaleZ * sine;
  const centerWorldY = cloud.drawnY + centerLocalY * cloud.scaleY;
  const centerWorldZ = cloud.z + centerLocalZ * cloud.scaleZ * cosine - centerLocalX * cloud.scaleX * sine;
  const sphereDistance =
    Math.hypot(cameraPosition.x - centerWorldX, cameraPosition.y - centerWorldY, cameraPosition.z - centerWorldZ) -
    archetype.boundingRadius * widestScale;

  if (sphereDistance > CLOUD_FADE_REACH) {
    return sphereDistance;
  }

  const [localX, localZ] = toLocalHorizontal(cameraPosition.x - cloud.x, cameraPosition.z - cloud.z, cosine, sine);
  const localY = cameraPosition.y - cloud.drawnY;

  let nearest = Number.POSITIVE_INFINITY;

  for (const lobe of archetype.lobes) {
    const distance = ellipsoidSurfaceDistance(localX, localY, localZ, lobe, cloud.scaleX, cloud.scaleY, cloud.scaleZ);

    if (distance <= 0) {
      return 0;
    }

    nearest = Math.min(nearest, distance);
  }

  return nearest;
}

export function cloudCameraVisibility(
  cameraPosition: Vector3,
  cloud: Pick<CloudInstanceState, "drawnY" | "scaleX" | "scaleY" | "scaleZ" | "x" | "yaw" | "z">,
  archetype: CloudArchetype
): number {
  return smoothstep(CLOUD_FADE_MARGIN, CLOUD_FADE_REACH, cloudVolumeDistance(cameraPosition, cloud, archetype));
}

export class CloudDeck {
  readonly archetypes: readonly CloudArchetype[];
  readonly #clouds: MutableCloud[];
  readonly #dragLimit: number;
  readonly #edgeFadeStart: number;
  readonly #halfSize: number;
  readonly #heightAt: TerrainHeightProbe;
  readonly #seed: number;
  readonly #shape: IslandShapeKind;
  readonly #wrapLimit: number;
  #breathClock = 0;
  #drag: ActiveDrag | null = null;
  #hoveredId: number | null = null;
  #mergePreviewId: number | null = null;
  #respawnCounter = 0;

  constructor(options: CloudDeckOptions) {
    const {
      archetypes,
      baseCount,
      halfSize,
      heightAt,
      initialCloudCover,
      initialStorm = 0,
      seed,
      shape = "round",
    } = options;

    this.archetypes = archetypes;
    this.#halfSize = halfSize;
    this.#heightAt = heightAt;
    this.#seed = seed;
    this.#shape = shape;
    this.#wrapLimit = halfSize * CLOUD_WRAP_FACTOR;
    this.#dragLimit = halfSize * CLOUD_DRAG_FACTOR;
    this.#edgeFadeStart = halfSize * EDGE_FADE_START_FACTOR;

    const count = scaledCloudCount(baseCount, halfSize);

    this.#clouds = this.#createClouds(seed, count, initialCloudCover, initialStorm);
  }

  get clouds(): readonly CloudInstanceState[] {
    return this.#clouds;
  }

  get heldId(): number | null {
    return this.#drag === null ? null : this.#drag.cloudId;
  }

  get hoveredId(): number | null {
    return this.#hoveredId;
  }

  get mergePreviewId(): number | null {
    return this.#mergePreviewId;
  }

  get hasMomentum(): boolean {
    if (this.#drag !== null) {
      return false;
    }

    return this.#clouds.some((cloud) => {
      return (
        cloud.absorbedById !== null ||
        Math.abs(cloud.mass - cloud.displayedMass) > MERGE_MASS_SETTLE_EPSILON ||
        cloud.mergePulse > MERGE_MASS_SETTLE_EPSILON ||
        Math.hypot(cloud.velocityX, cloud.velocityZ) > MINIMUM_FLING_SPEED
      );
    });
  }

  setHovered(cloudId: number | null): void {
    this.#hoveredId = cloudId;
  }

  pick(ray: Ray, maximumDistance = Number.POSITIVE_INFINITY): CloudPick | null {
    let bestDistance = maximumDistance;
    let bestId: number | null = null;

    for (const cloud of this.#clouds) {
      if (!isCloudPickable(cloud)) {
        continue;
      }

      const hitDistance = this.#hitCloud(ray, cloud, bestDistance);

      if (hitDistance !== null && hitDistance < bestDistance) {
        bestDistance = hitDistance;
        bestId = cloud.id;
      }
    }

    if (bestId === null) {
      return null;
    }

    return {
      distance: bestDistance,
      id: bestId,
      point: ray.at(bestDistance, new Vector3()),
    };
  }

  beginDrag(cloudId: number, ray: Ray): boolean {
    const cloud = this.#clouds[cloudId];

    if (cloud === undefined || !isCloudPickable(cloud)) {
      return false;
    }

    const planeY = cloud.altitude;
    const planeHit = intersectHorizontalPlane(ray, planeY);

    let grabOffsetX = 0;
    let grabOffsetZ = 0;

    if (planeHit === null) {
      const lobeHit = this.#hitCloud(ray, cloud, Number.POSITIVE_INFINITY);

      if (lobeHit !== null) {
        grabOffsetX = cloud.x - (ray.origin.x + ray.direction.x * lobeHit);
        grabOffsetZ = cloud.z - (ray.origin.z + ray.direction.z * lobeHit);
      }
    } else {
      grabOffsetX = cloud.x - planeHit[0];
      grabOffsetZ = cloud.z - planeHit[1];
    }

    cloud.velocityX = 0;
    cloud.velocityZ = 0;
    this.#mergePreviewId = null;
    this.#drag = {
      cloudId,
      grabOffsetX,
      grabOffsetZ,
      hasMoved: false,
      originX: cloud.x,
      originZ: cloud.z,
      planeY,
      snapTargetId: null,
      targetX: cloud.x,
      targetZ: cloud.z,
    };

    return true;
  }

  moveDrag(ray: Ray): void {
    const drag = this.#drag;

    if (drag === null) {
      return;
    }

    const planeHit = intersectHorizontalPlane(ray, drag.planeY);

    if (planeHit === null) {
      return;
    }

    const rawX = planeHit[0] + drag.grabOffsetX;
    const rawZ = planeHit[1] + drag.grabOffsetZ;

    if (!drag.hasMoved && Math.hypot(rawX - drag.originX, rawZ - drag.originZ) > SNAP_MOVE_THRESHOLD) {
      drag.hasMoved = true;
    }

    const held = this.#clouds[drag.cloudId];

    if (drag.hasMoved && held !== undefined && isCloudMergeable(held) && held.mass < CLOUD_MAX_MERGE_MASS) {
      const snapTarget = this.#pickMergeTarget(ray, held);

      if (snapTarget !== null) {
        const [snappedX, snappedZ] = clampToShape(snapTarget.x, snapTarget.z, this.#dragLimit, this.#shape);

        drag.snapTargetId = snapTarget.id;
        drag.targetX = snappedX;
        drag.targetZ = snappedZ;

        return;
      }
    }

    const [clampedX, clampedZ] = clampToShape(rawX, rawZ, this.#dragLimit, this.#shape);

    drag.snapTargetId = null;
    drag.targetX = clampedX;
    drag.targetZ = clampedZ;
  }

  endDrag(): void {
    const drag = this.#drag;

    if (drag !== null) {
      const host = this.#clouds[drag.cloudId];

      if (host !== undefined && isCloudMergeable(host) && host.mass < CLOUD_MAX_MERGE_MASS) {
        this.#mergeAround(host, MERGE_DROP_OVERLAP_RATIO, false);
      }
    }

    this.#mergePreviewId = null;
    this.#drag = null;
  }

  cancelDrag(): void {
    const drag = this.#drag;

    if (drag === null) {
      return;
    }

    const cloud = this.#clouds[drag.cloudId];

    if (cloud !== undefined) {
      cloud.velocityX = 0;
      cloud.velocityZ = 0;
    }

    this.#mergePreviewId = null;
    this.#drag = null;
  }

  update(input: CloudDeckUpdate): void {
    const { cameraPosition, cloudCover, gameSeconds, realSeconds, storm, windX, windZ } = input;

    this.#breathClock += gameSeconds;

    const coverGrowth = lerp(0.84, 1.24, smoothstep(0.08, 0.95, cloudCover));
    const heightGrowth = lerp(0.92, 1.22, saturate(cloudCover * 0.65 + storm * 0.55));
    const weatherBlend = realSeconds > 0 ? 1 - Math.exp(-WEATHER_SMOOTH_RATE * realSeconds) : 0;
    const highlightBlend = realSeconds > 0 ? 1 - Math.exp(-HIGHLIGHT_RATE * realSeconds) : 1;
    const growBlend = realSeconds > 0 ? 1 - Math.exp(-MERGE_GROW_RATE * realSeconds) : 0;
    const flashDecay = realSeconds > 0 ? Math.exp(-MERGE_FLASH_RATE * realSeconds) : 1;
    const respawnBlend = gameSeconds > 0 ? 1 - Math.exp(-RESPAWN_FADE_RATE * gameSeconds) : 0;

    for (const cloud of this.#clouds) {
      if (cloud.absorbedById !== null) {
        continue;
      }

      if (cloud.respawnCooldown > 0) {
        this.#stepRespawn(cloud, gameSeconds, windX, windZ, coverGrowth, heightGrowth);
        continue;
      }

      const isHeld = this.#drag !== null && this.#drag.cloudId === cloud.id;

      this.#advanceHorizontal(cloud, isHeld, gameSeconds, realSeconds, windX, windZ);
      stepCloudFactors(cloud, cloudCover, realSeconds, weatherBlend, growBlend, flashDecay, respawnBlend);
      this.#applyScales(cloud, coverGrowth, heightGrowth);
      this.#updateAltitude(cloud, isHeld, gameSeconds, realSeconds);
      cloud.drawnY =
        cloud.altitude + Math.sin(this.#breathClock * BREATH_BOB_RATE + cloud.phase) * BREATH_BOB_AMPLITUDE;
    }

    this.#resolveMerges(coverGrowth, heightGrowth, gameSeconds, realSeconds);
    this.#mergePreviewId = this.#findMergePreview();

    for (const cloud of this.#clouds) {
      if (cloud.absorbedById !== null) {
        this.#stepAbsorbing(cloud, realSeconds, cameraPosition);
        continue;
      }

      if (cloud.respawnCooldown > 0) {
        continue;
      }

      const isHeld = this.#drag !== null && this.#drag.cloudId === cloud.id;

      cloud.cameraVisibility = cloud.isVisible
        ? cloudCameraVisibility(cameraPosition, cloud, this.archetypes[cloud.archetypeIndex])
        : 1;

      const targetHighlight = this.#highlightFor(cloud, isHeld);

      cloud.highlight = lerp(cloud.highlight, targetHighlight, highlightBlend);
    }
  }

  #createClouds(seed: number, count: number, initialCloudCover: number, initialStorm: number): MutableCloud[] {
    const random = createRandom(seed + DECK_SEED_SALT);
    const fairCount = Math.max(4, Math.round(count * FAIR_WEATHER_SHARE));
    const slots = Array.from({ length: count }, (_value, index) => {
      return index;
    });

    const outerSlots = slots.slice(fairCount);

    shuffle(random, outerSlots);

    const coverGrowth = lerp(0.84, 1.24, smoothstep(0.08, 0.95, initialCloudCover));
    const heightGrowth = lerp(0.92, 1.22, saturate(initialCloudCover * 0.65 + initialStorm * 0.55));
    const clouds: MutableCloud[] = [];
    const baseAngle = random.next() * FULL_TURN;

    for (let id = 0; id < count; id += 1) {
      const rank = id / count;
      const isFairWeather = id < fairCount;
      const positionSlot = isFairWeather ? id : outerSlots[id - fairCount];
      const position = this.#initialPosition(positionSlot, isFairWeather, fairCount, count, baseAngle, random);
      const archetypeName = isFairWeather
        ? FAIR_WEATHER_ORDER[id % FAIR_WEATHER_ORDER.length]
        : WEIGHTED_ARCHETYPES[random.integer(0, WEIGHTED_ARCHETYPES.length)];
      const archetypeIndex = archetypeIndexByName(this.archetypes, archetypeName);
      const archetype = this.archetypes[archetypeIndex];
      const [minimumScale, maximumScale] = scaleRangeFor(archetype);
      const scale = random.between(minimumScale, maximumScale);
      const baseScaleX = scale * random.between(0.95, 1.22);
      const baseScaleY = scale * random.between(0.76, 0.98);
      const baseScaleZ = scale * random.between(0.94, 1.2);
      const baseAltitude = archetype.isHighLayer
        ? random.between(HIGH_BASE_ALTITUDE_MINIMUM, HIGH_BASE_ALTITUDE_MAXIMUM)
        : random.between(LOWER_BASE_ALTITUDE_MINIMUM, LOWER_BASE_ALTITUDE_MAXIMUM);
      const driftFactor = archetype.isHighLayer
        ? random.between(HIGH_DRIFT_MINIMUM, HIGH_DRIFT_MAXIMUM)
        : random.between(LOWER_DRIFT_MINIMUM, LOWER_DRIFT_MAXIMUM);
      const band = appearanceBand(rank);
      const weatherFactor = smoothstep(band.start, band.full, initialCloudCover);
      const phase = hashToUnit(seed, id, 17) * FULL_TURN;
      const tint = hashToUnit(seed, id, 53);
      const baseThickness = clamp(archetype.thickness * random.between(0.92, 1.08), 0.25, 1);

      const cloud: MutableCloud = {
        absorbedById: null,
        absorbProgress: 0,
        absorbStartScaleX: 0,
        absorbStartScaleY: 0,
        absorbStartScaleZ: 0,
        absorbStartX: position[0],
        absorbStartY: baseAltitude,
        absorbStartZ: position[1],
        altitude: baseAltitude,
        appearFull: band.full,
        appearStart: band.start,
        archetypeIndex,
        baseAltitude,
        baseArchetypeIndex: archetypeIndex,
        baseScaleX,
        baseScaleY,
        baseScaleZ,
        baseThickness,
        cameraVisibility: 1,
        displayedMass: 1,
        drawnY: baseAltitude,
        driftFactor,
        highlight: 0,
        id,
        initialBaseAltitude: baseAltitude,
        initialBaseScaleX: baseScaleX,
        initialBaseScaleY: baseScaleY,
        initialBaseScaleZ: baseScaleZ,
        isAbsorbing: false,
        isVisible: false,
        mass: 1,
        mergeCount: 0,
        mergeFlash: 0,
        mergePulse: 0,
        phase,
        respawnCooldown: 0,
        respawnScale: 1,
        scaleFactor: 0,
        scaleX: 0,
        scaleY: 0,
        scaleZ: 0,
        thickness: baseThickness,
        tint,
        velocityX: 0,
        velocityZ: 0,
        weatherFactor,
        x: position[0],
        yaw: random.next() * FULL_TURN,
        z: position[1],
      };

      this.#applyScales(cloud, coverGrowth, heightGrowth);

      const settledAltitude = this.#settledAltitudeFor(cloud);

      cloud.altitude = settledAltitude;
      cloud.drawnY = settledAltitude + Math.sin(cloud.phase) * BREATH_BOB_AMPLITUDE;
      clouds.push(cloud);
    }

    return clouds;
  }

  #initialPosition(
    id: number,
    isFairWeather: boolean,
    fairCount: number,
    totalCount: number,
    baseAngle: number,
    random: ReturnType<typeof createRandom>
  ): readonly [number, number] {
    const share = isFairWeather
      ? (id + 0.45) / fairCount
      : (id - fairCount + 0.5) / Math.max(1, totalCount - fairCount);
    const limitFactor = isFairWeather ? FAIR_SPAWN_RADIUS_FACTOR : OUTER_SPAWN_RADIUS_FACTOR;
    const limit = this.#halfSize * limitFactor;
    const angleOffset = isFairWeather ? id * GOLDEN_ANGLE : 1.1 + (id - fairCount) * GOLDEN_ANGLE;
    const angle = baseAngle + angleOffset + random.signed() * (isFairWeather ? 0.24 : 0.32);
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const cornerBoost =
      this.#shape === "square" ? 1 / lerp(1, Math.max(Math.abs(cosine), Math.abs(sine)), SQUARE_CORNER_SPREAD) : 1;
    const radius = Math.sqrt(share) * limit * cornerBoost;
    const jitter = this.#halfSize * (isFairWeather ? 0.06 : 0.08);

    return clampToShape(
      cosine * radius + random.signed() * jitter,
      sine * radius + random.signed() * jitter,
      limit,
      this.#shape
    );
  }

  #advanceHorizontal(
    cloud: MutableCloud,
    isHeld: boolean,
    gameSeconds: number,
    realSeconds: number,
    windX: number,
    windZ: number
  ): void {
    const drag = this.#drag;

    if (isHeld && drag !== null) {
      const previousX = cloud.x;
      const previousZ = cloud.z;
      const blend = realSeconds > 0 ? 1 - Math.exp(-DRAG_SPRING_RATE * realSeconds) : 1;

      cloud.x += (drag.targetX - cloud.x) * blend;
      cloud.z += (drag.targetZ - cloud.z) * blend;

      if (realSeconds > 0) {
        const instantX = (cloud.x - previousX) / realSeconds;
        const instantZ = (cloud.z - previousZ) / realSeconds;
        const velocityBlend = 1 - Math.exp(-VELOCITY_SMOOTH_RATE * realSeconds);

        cloud.velocityX = lerp(cloud.velocityX, instantX, velocityBlend);
        cloud.velocityZ = lerp(cloud.velocityZ, instantZ, velocityBlend);
        clampVelocity(cloud);
      }

      return;
    }

    const speed = Math.hypot(cloud.velocityX, cloud.velocityZ);

    if (speed > MINIMUM_FLING_SPEED && realSeconds > 0) {
      cloud.x += cloud.velocityX * realSeconds;
      cloud.z += cloud.velocityZ * realSeconds;

      const damping = Math.exp(-FLING_DAMPING_RATE * realSeconds);

      cloud.velocityX *= damping;
      cloud.velocityZ *= damping;
    } else if (speed <= MINIMUM_FLING_SPEED) {
      cloud.velocityX = 0;
      cloud.velocityZ = 0;
    }

    if (gameSeconds > 0) {
      cloud.x += windX * cloud.driftFactor * gameSeconds;
      cloud.z += windZ * cloud.driftFactor * gameSeconds;
    }

    if (this.#shape === "round") {
      if (Math.hypot(cloud.x, cloud.z) > this.#wrapLimit) {
        const [wrappedX, wrappedZ] = wrapRoundPosition(cloud.x, cloud.z, windX, windZ, this.#wrapLimit);

        cloud.x = wrappedX;
        cloud.z = wrappedZ;
      }

      return;
    }

    if (Math.abs(cloud.x) > this.#wrapLimit) {
      cloud.x = wrapCoordinate(cloud.x, this.#wrapLimit);
    }

    if (Math.abs(cloud.z) > this.#wrapLimit) {
      cloud.z = wrapCoordinate(cloud.z, this.#wrapLimit);
    }
  }

  #stepRespawn(
    cloud: MutableCloud,
    gameSeconds: number,
    windX: number,
    windZ: number,
    coverGrowth: number,
    heightGrowth: number
  ): void {
    if (gameSeconds <= 0) {
      return;
    }

    cloud.respawnCooldown = Math.max(0, cloud.respawnCooldown - gameSeconds);

    if (cloud.respawnCooldown > 0) {
      return;
    }

    this.#respawnCounter += 1;

    const salt = cloud.id + this.#respawnCounter * 131;
    const windSpeed = Math.hypot(windX, windZ);
    const baseAngle =
      windSpeed > TINY_VECTOR_LENGTH ? Math.atan2(-windZ, -windX) : hashToUnit(this.#seed, salt, 71) * FULL_TURN;
    const angle = baseAngle + (hashToUnit(this.#seed, salt, 79) * 2 - 1) * RESPAWN_ANGLE_SPREAD;
    const radius = this.#halfSize * lerp(0.95, 1.08, hashToUnit(this.#seed, salt, 83));
    const [spawnX, spawnZ] = clampToShape(
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      this.#wrapLimit - 4,
      this.#shape
    );

    cloud.archetypeIndex = cloud.baseArchetypeIndex;
    cloud.baseAltitude = cloud.initialBaseAltitude;
    cloud.baseScaleX = cloud.initialBaseScaleX;
    cloud.baseScaleY = cloud.initialBaseScaleY;
    cloud.baseScaleZ = cloud.initialBaseScaleZ;
    cloud.thickness = cloud.baseThickness;
    cloud.mass = 1;
    cloud.displayedMass = 1;
    cloud.mergeCount = 0;
    cloud.mergeFlash = 0;
    cloud.mergePulse = 0;
    cloud.respawnScale = 0;
    cloud.velocityX = 0;
    cloud.velocityZ = 0;
    cloud.highlight = 0;
    cloud.x = spawnX;
    cloud.z = spawnZ;
    this.#applyScales(cloud, coverGrowth, heightGrowth);
    cloud.altitude = this.#settledAltitudeFor(cloud);
    cloud.drawnY = cloud.altitude + Math.sin(this.#breathClock * BREATH_BOB_RATE + cloud.phase) * BREATH_BOB_AMPLITUDE;
  }

  #resolveLiveHost(hostId: number): MutableCloud | null {
    let current = this.#clouds[hostId];
    let remaining = this.#clouds.length;

    while (remaining > 0) {
      remaining -= 1;

      if (current === undefined || current.respawnCooldown > 0) {
        return null;
      }

      if (current.absorbedById === null) {
        return current;
      }

      current = this.#clouds[current.absorbedById];
    }

    return null;
  }

  #finishAbsorption(cloud: MutableCloud): void {
    cloud.absorbedById = null;
    cloud.isAbsorbing = false;
    cloud.absorbProgress = 0;
    cloud.isVisible = false;
    cloud.scaleFactor = 0;
    cloud.scaleX = 0;
    cloud.scaleY = 0;
    cloud.scaleZ = 0;
    cloud.highlight = 0;
    cloud.cameraVisibility = 1;
    cloud.respawnCooldown = CLOUD_RESPAWN_DELAY + hashToUnit(this.#seed, cloud.id, 91) * RESPAWN_JITTER_SECONDS;
  }

  #stepAbsorbing(cloud: MutableCloud, realSeconds: number, cameraPosition: Vector3): void {
    if (cloud.absorbedById === null) {
      return;
    }

    if (realSeconds > 0) {
      cloud.absorbProgress = Math.min(1, cloud.absorbProgress + realSeconds / CLOUD_ABSORB_DURATION);
    }

    const host = this.#resolveLiveHost(cloud.absorbedById);

    if (host === null || cloud.absorbProgress >= 1) {
      this.#finishAbsorption(cloud);

      return;
    }

    const hostArchetype = this.archetypes[host.archetypeIndex];
    const hostCenterY = host.drawnY + hostArchetype.boundingCenter[1] * host.scaleY * 0.45;
    const pull = cloud.absorbProgress ** 1.6;
    const shrink = 1 - smoothstep(0.08, 1, cloud.absorbProgress);

    cloud.x = lerp(cloud.absorbStartX, host.x, pull);
    cloud.drawnY = lerp(cloud.absorbStartY, hostCenterY, pull);
    cloud.z = lerp(cloud.absorbStartZ, host.z, pull);
    cloud.scaleFactor = shrink;
    cloud.scaleX = cloud.absorbStartScaleX * shrink;
    cloud.scaleY = cloud.absorbStartScaleY * shrink;
    cloud.scaleZ = cloud.absorbStartScaleZ * shrink;
    cloud.isVisible = shrink > CLOUD_HIDDEN_SCALE;
    cloud.highlight = lerp(MERGE_FLASH_HIGHLIGHT, 0, cloud.absorbProgress);
    cloud.cameraVisibility = cloud.isVisible
      ? cloudCameraVisibility(cameraPosition, cloud, this.archetypes[cloud.archetypeIndex])
      : 1;
  }

  #resolveMerges(coverGrowth: number, heightGrowth: number, gameSeconds: number, realSeconds: number): void {
    const drag = this.#drag;

    if (drag !== null) {
      const held = this.#clouds[drag.cloudId];

      if (
        held !== undefined &&
        isCloudMergeable(held) &&
        held.mass < CLOUD_MAX_MERGE_MASS &&
        this.#mergeAround(held, MERGE_DRAG_OVERLAP_RATIO, true)
      ) {
        this.#applyScales(held, coverGrowth, heightGrowth);
        this.#updateAltitude(held, true, gameSeconds, realSeconds);
        held.drawnY = held.altitude + Math.sin(this.#breathClock * BREATH_BOB_RATE + held.phase) * BREATH_BOB_AMPLITUDE;
      }
    }

    for (const mover of this.#clouds) {
      if (drag !== null && drag.cloudId === mover.id) {
        continue;
      }

      if (!isCloudMergeable(mover) || Math.hypot(mover.velocityX, mover.velocityZ) <= MINIMUM_MERGE_FLING_SPEED) {
        continue;
      }

      const partner = this.#findOverlapFor(mover, MERGE_FLING_OVERLAP_RATIO);

      if (partner === null) {
        continue;
      }

      const host = this.#selectHost(mover, partner);
      const guest = host.id === mover.id ? partner : mover;

      if (host.mass >= CLOUD_MAX_MERGE_MASS) {
        continue;
      }

      this.#absorbCloud(host, guest, false);
      this.#applyScales(host, coverGrowth, heightGrowth);
      this.#updateAltitude(host, false, gameSeconds, realSeconds);
      host.drawnY = host.altitude + Math.sin(this.#breathClock * BREATH_BOB_RATE + host.phase) * BREATH_BOB_AMPLITUDE;
    }
  }

  #selectHost(first: MutableCloud, second: MutableCloud): MutableCloud {
    if (first.mass !== second.mass) {
      return first.mass > second.mass ? first : second;
    }

    const firstTier = ARCHETYPE_TIER[this.archetypes[first.archetypeIndex].name];
    const secondTier = ARCHETYPE_TIER[this.archetypes[second.archetypeIndex].name];

    if (firstTier !== secondTier) {
      return firstTier > secondTier ? first : second;
    }

    return first.baseScaleX >= second.baseScaleX ? first : second;
  }

  #findOverlapFor(source: MutableCloud, ratio: number): MutableCloud | null {
    const sourceArchetype = this.archetypes[source.archetypeIndex];

    let nearest: MutableCloud | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;

    for (const candidate of this.#clouds) {
      if (candidate.id === source.id || !isCloudMergeable(candidate)) {
        continue;
      }

      if (this.#drag !== null && this.#drag.cloudId === candidate.id) {
        continue;
      }

      const candidateArchetype = this.archetypes[candidate.archetypeIndex];

      if (!isWithinMergeReach(source, sourceArchetype, candidate, candidateArchetype, ratio)) {
        continue;
      }

      const distance = Math.hypot(source.x - candidate.x, source.z - candidate.z);

      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = candidate;
      }
    }

    return nearest;
  }

  #mergeAround(host: MutableCloud, ratio: number, isHostHeld: boolean): boolean {
    let hasMerged = false;

    for (const candidate of this.#clouds) {
      if (host.mass >= CLOUD_MAX_MERGE_MASS) {
        break;
      }

      if (candidate.id === host.id || !isCloudMergeable(candidate)) {
        continue;
      }

      const hostArchetype = this.archetypes[host.archetypeIndex];
      const candidateArchetype = this.archetypes[candidate.archetypeIndex];

      if (isWithinMergeReach(host, hostArchetype, candidate, candidateArchetype, ratio)) {
        this.#absorbCloud(host, candidate, isHostHeld);
        hasMerged = true;
      }
    }

    return hasMerged;
  }

  #absorbCloud(host: MutableCloud, guest: MutableCloud, isHostHeld: boolean): void {
    const combinedMass = host.mass + guest.mass;

    if (!isHostHeld && combinedMass > 0) {
      host.velocityX = (host.velocityX * host.mass + guest.velocityX * guest.mass) / combinedMass;
      host.velocityZ = (host.velocityZ * host.mass + guest.velocityZ * guest.mass) / combinedMass;
      clampVelocity(host);
    }

    const hostName = this.archetypes[host.archetypeIndex].name;
    const guestName = this.archetypes[guest.archetypeIndex].name;
    const nextMass = Math.min(CLOUD_MAX_MERGE_MASS, combinedMass);
    const nextName = evolvedArchetypeName(hostName, guestName, nextMass);

    host.mass = nextMass;
    host.mergeCount += guest.mergeCount + 1;
    host.archetypeIndex = archetypeIndexByName(this.archetypes, nextName);
    host.baseScaleX = lerp(host.baseScaleX, Math.max(host.baseScaleX, guest.baseScaleX), MERGE_BASE_SCALE_BLEND);
    host.baseScaleY = lerp(host.baseScaleY, Math.max(host.baseScaleY, guest.baseScaleY), MERGE_BASE_SCALE_BLEND);
    host.baseScaleZ = lerp(host.baseScaleZ, Math.max(host.baseScaleZ, guest.baseScaleZ), MERGE_BASE_SCALE_BLEND);
    host.baseAltitude = lerp(host.baseAltitude, guest.baseAltitude, MERGE_ALTITUDE_BLEND);
    host.thickness = clamp(Math.max(host.thickness, guest.thickness) + MERGE_THICKNESS_PER_MASS * guest.mass, 0.25, 1);
    host.mergePulse = 1;
    host.mergeFlash = MERGE_FLASH_HIGHLIGHT;

    guest.absorbedById = host.id;
    guest.isAbsorbing = true;
    guest.absorbProgress = 0;
    guest.absorbStartX = guest.x;
    guest.absorbStartY = guest.drawnY;
    guest.absorbStartZ = guest.z;
    guest.absorbStartScaleX = guest.scaleX;
    guest.absorbStartScaleY = guest.scaleY;
    guest.absorbStartScaleZ = guest.scaleZ;
    guest.velocityX = 0;
    guest.velocityZ = 0;

    if (this.#drag !== null && this.#drag.snapTargetId === guest.id) {
      this.#drag.snapTargetId = null;
    }

    if (this.#hoveredId === guest.id) {
      this.#hoveredId = null;
    }
  }

  #pickMergeTarget(ray: Ray, held: MutableCloud): MutableCloud | null {
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestCloud: MutableCloud | null = null;

    for (const cloud of this.#clouds) {
      if (cloud.id === held.id || !isCloudMergeable(cloud) || cloud.cameraVisibility <= CLOUD_PICK_MINIMUM_VISIBILITY) {
        continue;
      }

      if (Math.abs(cloud.drawnY - held.drawnY) > MERGE_MAX_ALTITUDE_GAP) {
        continue;
      }

      const hitDistance = this.#hitCloud(ray, cloud, bestDistance);

      if (hitDistance !== null && hitDistance < bestDistance) {
        bestDistance = hitDistance;
        bestCloud = cloud;
      }
    }

    return bestCloud;
  }

  #findMergePreview(): number | null {
    const drag = this.#drag;

    if (drag === null) {
      return null;
    }

    const held = this.#clouds[drag.cloudId];

    if (held === undefined || !isCloudMergeable(held) || held.mass >= CLOUD_MAX_MERGE_MASS) {
      return null;
    }

    if (drag.snapTargetId !== null) {
      const snapped = this.#clouds[drag.snapTargetId];

      if (snapped !== undefined && isCloudMergeable(snapped)) {
        return snapped.id;
      }

      drag.snapTargetId = null;
    }

    const candidate = this.#findOverlapFor(held, MERGE_PREVIEW_RATIO);

    return candidate === null ? null : candidate.id;
  }

  #applyScales(cloud: MutableCloud, coverGrowth: number, heightGrowth: number): void {
    const extent = shapeExtent(cloud.x, cloud.z, this.#shape);
    const edgeScale = 1 - smoothstep(this.#edgeFadeStart, this.#wrapLimit, extent);
    const scaleFactor = cloud.weatherFactor * edgeScale * cloud.respawnScale;
    const breath = 1 + Math.sin(this.#breathClock * BREATH_SCALE_RATE + cloud.phase * 1.7) * BREATH_SCALE_AMPLITUDE;
    const mergeHorizontal = cloud.displayedMass ** MERGE_HORIZONTAL_EXPONENT;
    const mergeVertical = cloud.displayedMass ** MERGE_VERTICAL_EXPONENT;
    const pulseProgress = 1 - cloud.mergePulse;
    const pulse = cloud.mergePulse > 0 ? Math.sin(pulseProgress * Math.PI) * (1 - pulseProgress * 0.35) : 0;

    cloud.scaleFactor = scaleFactor;
    cloud.isVisible = scaleFactor > CLOUD_HIDDEN_SCALE;
    cloud.scaleX =
      cloud.baseScaleX * scaleFactor * coverGrowth * breath * mergeHorizontal * (1 + pulse * MERGE_PULSE_HORIZONTAL);
    cloud.scaleY =
      cloud.baseScaleY * scaleFactor * heightGrowth * breath * mergeVertical * (1 + pulse * MERGE_PULSE_VERTICAL);
    cloud.scaleZ =
      cloud.baseScaleZ * scaleFactor * coverGrowth * breath * mergeHorizontal * (1 + pulse * MERGE_PULSE_HORIZONTAL);
  }

  #settledAltitudeFor(cloud: MutableCloud): number {
    const archetype = this.archetypes[cloud.archetypeIndex];
    const footprint = clearanceFootprint(cloud, archetype);
    const peak = peakTerrainUnder(this.#heightAt, this.#halfSize, cloud.x, cloud.z, footprint);

    if (!Number.isFinite(peak)) {
      return cloud.baseAltitude;
    }

    const minimumClearance = archetype.isHighLayer ? HIGH_LAYER_CLEARANCE : CLOUD_MINIMUM_CLEARANCE;

    return Math.max(cloud.baseAltitude, peak + minimumClearance + BREATH_BOB_AMPLITUDE + TARGET_CLEARANCE_BUFFER);
  }

  #updateAltitude(cloud: MutableCloud, isHeld: boolean, gameSeconds: number, realSeconds: number): void {
    const archetype = this.archetypes[cloud.archetypeIndex];
    const footprint = clearanceFootprint(cloud, archetype);
    const peak = peakTerrainUnder(this.#heightAt, this.#halfSize, cloud.x, cloud.z, footprint);
    const minimumClearance = archetype.isHighLayer ? HIGH_LAYER_CLEARANCE : CLOUD_MINIMUM_CLEARANCE;
    const hardFloor = Number.isFinite(peak) ? peak + minimumClearance + BREATH_BOB_AMPLITUDE : cloud.baseAltitude;
    const target = Number.isFinite(peak)
      ? Math.max(cloud.baseAltitude, hardFloor + TARGET_CLEARANCE_BUFFER)
      : cloud.baseAltitude;

    const isMoving = isHeld || Math.hypot(cloud.velocityX, cloud.velocityZ) > MINIMUM_FLING_SPEED;
    const isBelowTarget = target > cloud.altitude + 0.5;
    const stepSeconds = isMoving || isBelowTarget ? Math.max(gameSeconds, realSeconds) : gameSeconds;

    if (stepSeconds <= 0) {
      return;
    }

    const rate = target > cloud.altitude ? ALTITUDE_RISE_RATE : ALTITUDE_SETTLE_RATE;
    const blend = 1 - Math.exp(-rate * stepSeconds);

    cloud.altitude = Math.max(lerp(cloud.altitude, target, blend), hardFloor);
  }

  #highlightFor(cloud: MutableCloud, isHeld: boolean): number {
    if (isHeld) {
      return HELD_HIGHLIGHT;
    }

    if (this.#mergePreviewId === cloud.id) {
      return Math.max(MERGE_PREVIEW_HIGHLIGHT, cloud.mergeFlash);
    }

    if (this.#drag === null && this.#hoveredId === cloud.id) {
      return Math.max(HOVER_HIGHLIGHT, cloud.mergeFlash);
    }

    return cloud.mergeFlash;
  }

  #hitCloud(ray: Ray, cloud: MutableCloud, limit: number): number | null {
    const archetype = this.archetypes[cloud.archetypeIndex];
    const widestScale = Math.max(cloud.scaleX, cloud.scaleY, cloud.scaleZ);
    const cosine = Math.cos(cloud.yaw);
    const sine = Math.sin(cloud.yaw);
    const [centerLocalX, centerLocalY, centerLocalZ] = archetype.boundingCenter;
    const centerWorldX = cloud.x + centerLocalX * cloud.scaleX * cosine + centerLocalZ * cloud.scaleZ * sine;
    const centerWorldY = cloud.drawnY + centerLocalY * cloud.scaleY;
    const centerWorldZ = cloud.z + centerLocalZ * cloud.scaleZ * cosine - centerLocalX * cloud.scaleX * sine;
    const sphereHit = raySphereHit(
      ray,
      centerWorldX,
      centerWorldY,
      centerWorldZ,
      archetype.boundingRadius * widestScale
    );

    if (sphereHit === null || sphereHit >= limit) {
      return null;
    }

    const [originX, originZ] = toLocalHorizontal(ray.origin.x - cloud.x, ray.origin.z - cloud.z, cosine, sine);
    const originY = ray.origin.y - cloud.drawnY;
    const [directionX, directionZ] = toLocalHorizontal(ray.direction.x, ray.direction.z, cosine, sine);
    const directionY = ray.direction.y;

    let nearest: number | null = null;

    for (const lobe of archetype.lobes) {
      const hit = rayEllipsoidHit(
        originX,
        originY,
        originZ,
        directionX,
        directionY,
        directionZ,
        lobe,
        cloud.scaleX,
        cloud.scaleY,
        cloud.scaleZ
      );

      if (hit !== null && hit < limit && (nearest === null || hit < nearest)) {
        nearest = hit;
      }
    }

    return nearest;
  }
}
