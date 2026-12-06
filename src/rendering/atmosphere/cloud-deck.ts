import { type Ray, Vector3 } from "three/webgpu";
import type { CloudArchetype, CloudLobe } from "../../models/clouds.ts";
import { clamp, FULL_TURN, hashToUnit, lerp, saturate, smoothstep } from "../../shared/math.ts";
import { createRandom, shuffle } from "../../shared/random.ts";

export const CLOUD_FADE_MARGIN = 22;
export const CLOUD_FADE_BAND = 95;
export const CLOUD_FADE_REACH = CLOUD_FADE_MARGIN + CLOUD_FADE_BAND;
export const CLOUD_PICK_MINIMUM_VISIBILITY = 0.35;
export const CLOUD_MINIMUM_CLEARANCE = 140;
export const CLOUD_WRAP_FACTOR = 1.7;
export const CLOUD_DRAG_FACTOR = 1.75;
export const CLOUD_HIDDEN_SCALE = 0.04;

const REFERENCE_HALF_SIZE = 3200;
const MINIMUM_CLOUD_COUNT = 8;
const DECK_SEED_SALT = 61_331;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const EDGE_FADE_START_FACTOR = 1.38;
const CORE_CLOUD_SHARE = 0.14;
const FAIR_WEATHER_SHARE = 0.28;
const WEATHER_SMOOTH_RATE = 1.6;
const HIGH_LAYER_CLEARANCE = 180;
const TARGET_CLEARANCE_BUFFER = 20;
const FOOTPRINT_LOOKAHEAD = 1.12;
const ALTITUDE_RISE_RATE = 3;
const ALTITUDE_SETTLE_RATE = 1.15;

const LOWER_BASE_ALTITUDE_MINIMUM = 620;
const LOWER_BASE_ALTITUDE_MAXIMUM = 860;
const HIGH_BASE_ALTITUDE_MINIMUM = 940;
const HIGH_BASE_ALTITUDE_MAXIMUM = 1150;

const LOWER_SCALE_MINIMUM = 84;
const LOWER_SCALE_MAXIMUM = 132;
const HIGH_SCALE_MINIMUM = 96;
const HIGH_SCALE_MAXIMUM = 138;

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

const HOVER_HIGHLIGHT = 0.58;
const HELD_HIGHLIGHT = 1;
const HIGHLIGHT_RATE = 12;

const FOOTPRINT_DIRECTIONS: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_value, index) => {
  const angle = (index / 8) * FULL_TURN;

  return [Math.cos(angle), Math.sin(angle)];
});

const FAIR_WEATHER_ORDER = ["cumulus", "puff", "pair", "bank", "altocumulus", "congestus"] as const;
const WEIGHTED_ARCHETYPES = [
  "cumulus",
  "cumulus",
  "cumulus",
  "puff",
  "puff",
  "bank",
  "bank",
  "congestus",
  "congestus",
  "pair",
  "pair",
  "altocumulus",
  "altocumulus",
] as const;

export type TerrainHeightProbe = (x: number, z: number) => number;

export interface CloudDeckOptions {
  readonly archetypes: readonly CloudArchetype[];
  readonly baseCount: number;
  readonly halfSize: number;
  readonly heightAt: TerrainHeightProbe;
  readonly initialCloudCover: number;
  readonly initialStorm?: number;
  readonly seed: number;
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
  readonly isVisible: boolean;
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
  altitude: number;
  readonly appearFull: number;
  readonly appearStart: number;
  readonly archetypeIndex: number;
  readonly baseAltitude: number;
  readonly baseScaleX: number;
  readonly baseScaleY: number;
  readonly baseScaleZ: number;
  cameraVisibility: number;
  drawnY: number;
  readonly driftFactor: number;
  highlight: number;
  readonly id: number;
  isVisible: boolean;
  readonly phase: number;
  scaleFactor: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  readonly thickness: number;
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
  readonly planeY: number;
  targetX: number;
  targetZ: number;
}

function wrapCoordinate(value: number, limit: number): number {
  const span = limit * 2;

  return ((((value + limit) % span) + span) % span) - limit;
}

function appearanceBand(rank: number): { readonly full: number; readonly start: number } {
  if (rank < CORE_CLOUD_SHARE) {
    return { full: 0.08, start: -0.06 };
  }

  if (rank < FAIR_WEATHER_SHARE) {
    const share = (rank - CORE_CLOUD_SHARE) / (FAIR_WEATHER_SHARE - CORE_CLOUD_SHARE);
    const start = lerp(0.02, 0.09, share);

    return { full: start + 0.13, start };
  }

  const share = (rank - FAIR_WEATHER_SHARE) / (1 - FAIR_WEATHER_SHARE);
  const start = lerp(0.14, 0.84, share);

  return { full: Math.min(1, start + 0.18), start };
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
  readonly #wrapLimit: number;
  #breathClock = 0;
  #drag: ActiveDrag | null = null;
  #hoveredId: number | null = null;

  constructor(options: CloudDeckOptions) {
    const { archetypes, baseCount, halfSize, heightAt, initialCloudCover, initialStorm = 0, seed } = options;

    this.archetypes = archetypes;
    this.#halfSize = halfSize;
    this.#heightAt = heightAt;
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

  get hasMomentum(): boolean {
    if (this.#drag !== null) {
      return false;
    }

    return this.#clouds.some((cloud) => {
      return Math.hypot(cloud.velocityX, cloud.velocityZ) > MINIMUM_FLING_SPEED;
    });
  }

  setHovered(cloudId: number | null): void {
    this.#hoveredId = cloudId;
  }

  pick(ray: Ray, maximumDistance = Number.POSITIVE_INFINITY): CloudPick | null {
    let bestDistance = maximumDistance;
    let bestId: number | null = null;

    for (const cloud of this.#clouds) {
      if (!cloud.isVisible || cloud.cameraVisibility <= CLOUD_PICK_MINIMUM_VISIBILITY) {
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

    if (cloud === undefined || !cloud.isVisible || cloud.cameraVisibility <= CLOUD_PICK_MINIMUM_VISIBILITY) {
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
    this.#drag = {
      cloudId,
      grabOffsetX,
      grabOffsetZ,
      planeY,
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

    drag.targetX = clamp(planeHit[0] + drag.grabOffsetX, -this.#dragLimit, this.#dragLimit);
    drag.targetZ = clamp(planeHit[1] + drag.grabOffsetZ, -this.#dragLimit, this.#dragLimit);
  }

  endDrag(): void {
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

    this.#drag = null;
  }

  update(input: CloudDeckUpdate): void {
    const { cameraPosition, cloudCover, gameSeconds, realSeconds, storm, windX, windZ } = input;

    this.#breathClock += gameSeconds;

    const coverGrowth = lerp(0.84, 1.24, smoothstep(0.08, 0.95, cloudCover));
    const heightGrowth = lerp(0.92, 1.22, saturate(cloudCover * 0.65 + storm * 0.55));
    const weatherBlend = realSeconds > 0 ? 1 - Math.exp(-WEATHER_SMOOTH_RATE * realSeconds) : 0;
    const highlightBlend = realSeconds > 0 ? 1 - Math.exp(-HIGHLIGHT_RATE * realSeconds) : 1;

    for (const cloud of this.#clouds) {
      const isHeld = this.#drag !== null && this.#drag.cloudId === cloud.id;

      this.#advanceHorizontal(cloud, isHeld, gameSeconds, realSeconds, windX, windZ);

      const targetWeather = smoothstep(cloud.appearStart, cloud.appearFull, cloudCover);

      if (Math.abs(targetWeather - cloud.weatherFactor) > 1e-4 && weatherBlend > 0) {
        cloud.weatherFactor = lerp(cloud.weatherFactor, targetWeather, weatherBlend);
      } else if (Math.abs(targetWeather - cloud.weatherFactor) <= 1e-4) {
        cloud.weatherFactor = targetWeather;
      }

      this.#applyScales(cloud, coverGrowth, heightGrowth);
      this.#updateAltitude(cloud, isHeld, gameSeconds, realSeconds);

      const bob = Math.sin(this.#breathClock * BREATH_BOB_RATE + cloud.phase) * BREATH_BOB_AMPLITUDE;

      cloud.drawnY = cloud.altitude + bob;
      cloud.cameraVisibility = cloud.isVisible
        ? cloudCameraVisibility(cameraPosition, cloud, this.archetypes[cloud.archetypeIndex])
        : 1;

      const targetHighlight = this.#highlightFor(cloud.id, isHeld);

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
      const scale = archetype.isHighLayer
        ? random.between(HIGH_SCALE_MINIMUM, HIGH_SCALE_MAXIMUM)
        : random.between(LOWER_SCALE_MINIMUM, LOWER_SCALE_MAXIMUM);
      const baseScaleX = scale * random.between(0.9, 1.14);
      const baseScaleY = scale * random.between(0.88, 1.14);
      const baseScaleZ = scale * random.between(0.9, 1.12);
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

      const cloud: MutableCloud = {
        altitude: baseAltitude,
        appearFull: band.full,
        appearStart: band.start,
        archetypeIndex,
        baseAltitude,
        baseScaleX,
        baseScaleY,
        baseScaleZ,
        cameraVisibility: 1,
        drawnY: baseAltitude,
        driftFactor,
        highlight: 0,
        id,
        isVisible: false,
        phase,
        scaleFactor: 0,
        scaleX: 0,
        scaleY: 0,
        scaleZ: 0,
        thickness: clamp(archetype.thickness * random.between(0.9, 1.1), 0.25, 1),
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
    if (isFairWeather) {
      const share = (id + 0.45) / fairCount;
      const radius = Math.sqrt(share) * this.#halfSize * 1.12;
      const angle = baseAngle + id * GOLDEN_ANGLE + random.signed() * 0.24;
      const jitter = this.#halfSize * 0.08;

      return [
        clamp(Math.cos(angle) * radius + random.signed() * jitter, -this.#edgeFadeStart, this.#edgeFadeStart),
        clamp(Math.sin(angle) * radius + random.signed() * jitter, -this.#edgeFadeStart, this.#edgeFadeStart),
      ];
    }

    const index = id - fairCount;
    const remaining = Math.max(1, totalCount - fairCount);
    const share = (index + 0.5) / remaining;
    const radius = Math.sqrt(share) * this.#halfSize * 1.56;
    const angle = baseAngle + 1.1 + index * GOLDEN_ANGLE + random.signed() * 0.35;
    const jitter = this.#halfSize * 0.12;

    return [
      wrapCoordinate(Math.cos(angle) * radius + random.signed() * jitter, this.#wrapLimit),
      wrapCoordinate(Math.sin(angle) * radius + random.signed() * jitter, this.#wrapLimit),
    ];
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

    if (Math.abs(cloud.x) > this.#wrapLimit) {
      cloud.x = wrapCoordinate(cloud.x, this.#wrapLimit);
    }

    if (Math.abs(cloud.z) > this.#wrapLimit) {
      cloud.z = wrapCoordinate(cloud.z, this.#wrapLimit);
    }
  }

  #applyScales(cloud: MutableCloud, coverGrowth: number, heightGrowth: number): void {
    const farthestAxis = Math.max(Math.abs(cloud.x), Math.abs(cloud.z));
    const edgeScale = 1 - smoothstep(this.#edgeFadeStart, this.#wrapLimit, farthestAxis);
    const scaleFactor = cloud.weatherFactor * edgeScale;
    const breath = 1 + Math.sin(this.#breathClock * BREATH_SCALE_RATE + cloud.phase * 1.7) * BREATH_SCALE_AMPLITUDE;

    cloud.scaleFactor = scaleFactor;
    cloud.isVisible = scaleFactor > CLOUD_HIDDEN_SCALE;
    cloud.scaleX = cloud.baseScaleX * scaleFactor * coverGrowth * breath;
    cloud.scaleY = cloud.baseScaleY * scaleFactor * heightGrowth * breath;
    cloud.scaleZ = cloud.baseScaleZ * scaleFactor * coverGrowth * breath;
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

  #highlightFor(cloudId: number, isHeld: boolean): number {
    if (isHeld) {
      return HELD_HIGHLIGHT;
    }

    if (this.#drag === null && this.#hoveredId === cloudId) {
      return HOVER_HIGHLIGHT;
    }

    return 0;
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
