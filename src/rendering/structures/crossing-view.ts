import { attribute, float, int, mix, normalWorld, positionWorld, smoothstep, textureLoad, varying } from "three/tsl";
import {
  Box3,
  type BufferGeometry,
  type Frustum,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  type PerspectiveCamera,
  Sphere,
} from "three/webgpu";
import type { WorldMirror } from "../../game/world-mirror.ts";
import { buildFootbridge } from "../../models/structures/footbridge.ts";
import type { StructureLevel } from "../../models/structures/structure-parts.ts";
import { type CellRegion, regionsOverlap } from "../../world/change-tracking.ts";
import type { Crossing } from "../../world/crossings.ts";
import type { WorldGrid } from "../../world/world-grid.ts";
import { geometryFromMeshData } from "../instancing.ts";
import { SNOW_COLOR, slotColorTable, snowCoverNode } from "../node-helpers.ts";
import { markOutlined } from "../outlines.ts";
import { cellAtNode } from "../terrain/height-sampling.ts";
import type { TerrainTextures } from "../terrain/terrain-textures.ts";
import { assignSphereLevels, HIDDEN_LEVEL } from "../view-input.ts";

const LEVEL_DISTANCES: readonly number[] = [150, 650, 3600];
const SHADOW_LEVEL_COUNT = 2;
const WOOD_CHANNELS = ["shade", "slot"] as const;

interface PlacedBridge {
  readonly bounds: Sphere;
  readonly far: BufferGeometry;
  level: number;
  readonly mesh: Mesh<BufferGeometry, MeshStandardNodeMaterial>;
  readonly near: BufferGeometry;
}

function createBridgeMaterial(textures: TerrainTextures, grid: WorldGrid): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const slot = int(attribute("slot", "float").add(0.5));
  const wood = varying(slotColorTable().element(slot).mul(attribute("shade", "float")));
  const snow = varying(snowCoverNode(textureLoad(textures.surface, cellAtNode(grid, positionWorld.xz))));

  material.colorNode = mix(wood, SNOW_COLOR, snow.mul(smoothstep(0.3, 0.8, normalWorld.y)));
  material.roughnessNode = float(0.9);
  markOutlined(material);

  return material;
}

function bridgeGeometry(mirror: WorldMirror, crossing: Crossing, level: StructureLevel): BufferGeometry {
  const model = buildFootbridge(
    crossing,
    (x, z) => {
      return mirror.heightAt(x, z);
    },
    level
  );
  const geometry = geometryFromMeshData(model, WOOD_CHANNELS);
  geometry.instanceCount = 1;

  return geometry;
}

function removeBridge(bridge: PlacedBridge): void {
  bridge.mesh.removeFromParent();
  bridge.near.dispose();
  bridge.far.dispose();
}

export class CrossingView {
  readonly group = new Group();
  readonly #bridges: PlacedBridge[] = [];
  readonly #material: MeshStandardNodeMaterial;
  readonly #mirror: WorldMirror;

  constructor(mirror: WorldMirror, textures: TerrainTextures) {
    this.#mirror = mirror;
    this.#material = createBridgeMaterial(textures, mirror.grid);

    this.rebuild();
  }

  rebuild(region: CellRegion | null = null): void {
    const { crossings, grid } = this.#mirror;

    if (region === null) {
      this.#clearBridges();

      for (const crossing of crossings) {
        this.#bridges.push(this.#placeBridge(crossing));
      }

      return;
    }

    for (const [index, bridge] of this.#bridges.entries()) {
      const { center, radius } = bridge.bounds;
      if (regionsOverlap(region, grid.circleBounds(center.x, center.z, radius + grid.cellSize))) {
        removeBridge(bridge);
        this.#bridges[index] = this.#placeBridge(crossings[index]);
      }
    }
  }

  update(camera: PerspectiveCamera, frustum: Frustum, detail: number): void {
    if (!assignSphereLevels(this.#bridges, camera, frustum, LEVEL_DISTANCES, detail)) {
      return;
    }

    for (const bridge of this.#bridges) {
      bridge.mesh.visible = bridge.level !== HIDDEN_LEVEL;
      bridge.mesh.castShadow = bridge.mesh.visible && bridge.level < SHADOW_LEVEL_COUNT;
      bridge.mesh.geometry = bridge.level === 0 ? bridge.near : bridge.far;
    }
  }

  dispose(): void {
    this.#clearBridges();
    this.#material.dispose();
  }

  #placeBridge(crossing: Crossing): PlacedBridge {
    const near = bridgeGeometry(this.#mirror, crossing, "high");
    const far = bridgeGeometry(this.#mirror, crossing, "low");
    const mesh = new Mesh(near, this.#material);

    mesh.position.set(crossing.startX, 0, crossing.startZ);
    mesh.rotation.y = -Math.atan2(crossing.endZ - crossing.startZ, crossing.endX - crossing.startX);
    mesh.visible = false;
    mesh.receiveShadow = true;

    const bounds = new Box3().setFromObject(mesh).getBoundingSphere(new Sphere());
    this.group.add(mesh);

    return { bounds, far, level: HIDDEN_LEVEL, mesh, near };
  }

  #clearBridges(): void {
    for (const bridge of this.#bridges) {
      removeBridge(bridge);
    }
    this.#bridges.length = 0;
  }
}
