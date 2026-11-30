import {
  attribute,
  cos,
  Fn,
  float,
  int,
  mix,
  normalize,
  normalLocal,
  normalWorld,
  positionLocal,
  sin,
  smoothstep,
  textureLoad,
  varying,
  vec3,
} from "three/tsl";
import {
  BufferGeometry,
  type Frustum,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  type Node,
  type PerspectiveCamera,
  Sphere,
  Vector3,
} from "three/webgpu";
import type { WorldMirror } from "../../game/world-mirror.ts";
import {
  buildFallenLogs,
  CROSSING_DETAIL_LEVELS,
  FALLEN_LOG_LENGTHS,
  FALLEN_LOG_ROOT_RADIUS,
  fallenLogVariant,
} from "../../models/structures/crossings.ts";
import { crossingLength, crossingMiddle, type Ford, fallenLog, type LogBridge } from "../../world/crossings.ts";
import type { WorldGrid } from "../../world/world-grid.ts";
import { geometryFromMeshData, InstanceBatch } from "../instancing.ts";
import { rotateAroundUp, SNOW_COLOR, slotColorTable, snowCoverNode } from "../node-helpers.ts";
import { markOutlined } from "../outlines.ts";
import { cellAtNode } from "../terrain/height-sampling.ts";
import type { TerrainTextures } from "../terrain/terrain-textures.ts";
import { assignSphereLevels, HIDDEN_LEVEL } from "../view-input.ts";
import { sampleWaterSurface } from "../water/water-surface.ts";
import { type BarPoint, layFordBed } from "./ford-layout.ts";
import { createBarGeometry, createBarMaterial } from "./ford-materials.ts";

const LEVEL_DISTANCES: readonly number[] = [150, 650, 3600];
const SHADOW_LEVEL_COUNT = 2;
const BOUNDS_MARGIN = 4;

const LOG_CHANNELS = ["shade", "slot"] as const;
const LOG_FIELDS = [
  { name: "crossingPlacement", size: 4 },
  { name: "crossingShape", size: 4 },
  { name: "crossingShade", size: 1 },
] as const;

interface PlacedLog {
  readonly bounds: Sphere;
  readonly data: readonly number[];
  level: number;
  readonly variant: number;
}

function pitched(vector: Node<"vec3">, angle: Node<"float">): Node<"vec3"> {
  const cosine = cos(angle);
  const sine = sin(angle);

  return vec3(vector.x.mul(cosine).sub(vector.y.mul(sine)), vector.x.mul(sine).add(vector.y.mul(cosine)), vector.z);
}

function createLogMaterial(textures: TerrainTextures, grid: WorldGrid): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const placement = attribute("crossingPlacement", "vec4");
  const shape = attribute("crossingShape", "vec4");
  const slot = int(attribute("slot", "float").add(0.5));
  const shade = attribute("shade", "float").mul(attribute("crossingShade", "float"));

  material.positionNode = Fn(() => {
    normalLocal.assign(normalize(rotateAroundUp(pitched(normalLocal.div(shape.xyz), shape.w), placement.w)));

    return rotateAroundUp(pitched(positionLocal.mul(shape.xyz), shape.w), placement.w).add(placement.xyz);
  })();

  const cell = cellAtNode(grid, placement.xz);
  const snow = varying(snowCoverNode(textureLoad(textures.surface, cell)), "logSnow");
  const bark = varying(slotColorTable().element(slot).mul(shade), "logColor");

  material.colorNode = mix(bark, SNOW_COLOR, snow.mul(smoothstep(0.3, 0.8, normalWorld.y)));
  material.roughnessNode = float(0.88);

  markOutlined(material);

  return material;
}

function placeLog(mirror: WorldMirror, bridge: LogBridge): PlacedLog {
  const log = fallenLog(bridge);
  const horizontal = Math.hypot(log.tipX - log.rootX, log.tipZ - log.rootZ);
  const rise = log.tipBottom - log.rootBottom;
  const variant = fallenLogVariant(horizontal, bridge.seed);
  const radius = log.rootRadius / FALLEN_LOG_ROOT_RADIUS;
  const middle = crossingMiddle(bridge);

  return {
    bounds: new Sphere(
      new Vector3(middle.x, mirror.heightAt(middle.x, middle.z), middle.z),
      crossingLength(bridge) / 2 + BOUNDS_MARGIN
    ),
    data: [
      log.rootX,
      log.rootBottom,
      log.rootZ,
      Math.atan2(-(log.tipZ - log.rootZ), log.tipX - log.rootX),
      Math.hypot(horizontal, rise) / FALLEN_LOG_LENGTHS[variant % FALLEN_LOG_LENGTHS.length],
      radius,
      radius,
      Math.atan2(rise, horizontal),
      0.92 + 0.16 * bridge.seed,
    ],
    level: HIDDEN_LEVEL,
    variant,
  };
}

export class CrossingView {
  readonly group = new Group();
  readonly #all: readonly InstanceBatch[];
  readonly #batches: readonly (readonly InstanceBatch[])[];
  readonly #bar: Mesh<BufferGeometry, MeshStandardNodeMaterial>;
  readonly #logMaterial: MeshStandardNodeMaterial;
  readonly #mirror: WorldMirror;
  readonly #textures: TerrainTextures;
  #isDirty = true;
  #logs: PlacedLog[] = [];

  constructor(mirror: WorldMirror, textures: TerrainTextures) {
    this.#mirror = mirror;
    this.#textures = textures;
    this.#logMaterial = createLogMaterial(textures, mirror.grid);

    this.#batches = CROSSING_DETAIL_LEVELS.map((level, levelIndex) => {
      return buildFallenLogs(level).map((model) => {
        const batch = new InstanceBatch(geometryFromMeshData(model, LOG_CHANNELS), this.#logMaterial, LOG_FIELDS, 16);

        batch.mesh.castShadow = levelIndex < SHADOW_LEVEL_COUNT;
        batch.mesh.receiveShadow = true;
        this.group.add(batch.mesh);

        return batch;
      });
    });
    this.#all = this.#batches.flat();

    this.#bar = new Mesh(new BufferGeometry(), createBarMaterial(textures, mirror.grid));
    this.#bar.receiveShadow = true;
    this.group.add(this.#bar);

    this.rebuild();
  }

  rebuild(): void {
    const bars: BarPoint[][][] = [];

    this.#logs = [];
    for (const crossing of this.#mirror.crossings) {
      if (crossing.kind === "log") {
        this.#logs.push(placeLog(this.#mirror, crossing));
      } else {
        const bed = this.#fordBed(crossing);

        if (bed.length > 0) {
          bars.push(bed);
        }
      }
    }

    this.#bar.geometry.dispose();
    this.#bar.geometry = createBarGeometry(bars);
    this.#bar.visible = bars.length > 0;
    this.#isDirty = true;
  }

  update(camera: PerspectiveCamera, frustum: Frustum, detail: number): void {
    const hasNewLevels = assignSphereLevels(this.#logs, camera, frustum, LEVEL_DISTANCES, detail);

    if (!(hasNewLevels || this.#isDirty)) {
      return;
    }

    this.#isDirty = false;
    for (const batch of this.#all) {
      batch.begin();
    }

    for (const log of this.#logs) {
      if (log.level !== HIDDEN_LEVEL) {
        this.#batches[log.level][log.variant].add(log.data);
      }
    }

    for (const batch of this.#all) {
      batch.commit();
    }
  }

  dispose(): void {
    for (const batch of this.#all) {
      batch.dispose();
    }

    this.#logMaterial.dispose();
    this.#bar.geometry.dispose();
    this.#bar.material.dispose();
  }

  #fordBed(ford: Ford): BarPoint[][] {
    const mirror = this.#mirror;

    return layFordBed(ford, {
      heightAt: (x, z) => {
        return mirror.heightAt(x, z);
      },
      shoreDepthAt: (x, z) => {
        return this.#textures.shoreDepthAt(x, z);
      },
      waterLevelAt: (x, z) => {
        return mirror.waterLevelAt(x, z);
      },
      waterSurfaceAt: (x, z) => {
        return sampleWaterSurface(mirror.terrain, mirror.grid, x, z);
      },
    });
  }
}
