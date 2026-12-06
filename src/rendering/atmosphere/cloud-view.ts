import { BufferAttribute, Group, type MeshStandardNodeMaterial, type Ray, type Vector3 } from "three/webgpu";
import { buildCloudArchetypes, type CloudArchetype } from "../../models/clouds.ts";
import type { IslandShapeKind } from "../../world/island-shape.ts";
import { geometryFromMeshData, InstanceBatch, writeVec4 } from "../instancing.ts";
import { CloudDeck, type TerrainHeightProbe } from "./cloud-deck.ts";
import { CloudLook, createCloudMaterial } from "./cloud-material.ts";
import type { SkyPalette } from "./sky-palette.ts";

const FLOATS_PER_INSTANCE = 12;
const INITIAL_BATCH_CAPACITY = 8;

const CLOUD_FIELDS = [
  { name: "cloudPlacement", size: 4 },
  { name: "cloudScale", size: 4 },
  { name: "cloudLook", size: 4 },
] as const;

export interface CloudViewOptions {
  readonly baseCount: number;
  readonly halfSize: number;
  readonly heightAt: TerrainHeightProbe;
  readonly initialCloudCover: number;
  readonly initialStorm: number;
  readonly seed: number;
  readonly shape: IslandShapeKind;
}

export interface CloudViewUpdate {
  readonly cameraPosition: Vector3;
  readonly cloudCover: number;
  readonly daylight: number;
  readonly flash: number;
  readonly gameSeconds: number;
  readonly gloom: number;
  readonly lightDirection: Vector3;
  readonly overcast: number;
  readonly palette: SkyPalette;
  readonly realSeconds: number;
  readonly storm: number;
  readonly windX: number;
  readonly windZ: number;
}

function createArchetypeBatch(archetype: CloudArchetype, material: MeshStandardNodeMaterial): InstanceBatch {
  const geometry = geometryFromMeshData(archetype.mesh, []);

  geometry.setAttribute("cloudHeight", new BufferAttribute(archetype.heightFraction, 1));
  geometry.setAttribute("cloudOcclusion", new BufferAttribute(archetype.occlusion, 1));

  const batch = new InstanceBatch(geometry, material, CLOUD_FIELDS, INITIAL_BATCH_CAPACITY);

  batch.mesh.castShadow = true;
  batch.mesh.receiveShadow = false;

  return batch;
}

export class CloudView {
  readonly group = new Group();
  readonly #batches: readonly InstanceBatch[];
  readonly #deck: CloudDeck;
  readonly #instance = new Float32Array(FLOATS_PER_INSTANCE);
  readonly #look = new CloudLook();
  readonly #material: MeshStandardNodeMaterial;

  constructor(options: CloudViewOptions) {
    const archetypes = buildCloudArchetypes();

    this.#material = createCloudMaterial(this.#look);
    this.#batches = archetypes.map((archetype) => {
      return createArchetypeBatch(archetype, this.#material);
    });
    this.#deck = new CloudDeck({
      archetypes,
      baseCount: options.baseCount,
      halfSize: options.halfSize,
      heightAt: options.heightAt,
      initialCloudCover: options.initialCloudCover,
      initialStorm: options.initialStorm,
      seed: options.seed,
      shape: options.shape,
    });
    this.group.add(
      ...this.#batches.map((batch) => {
        return batch.mesh;
      })
    );
  }

  get hasMovingClouds(): boolean {
    return this.#deck.hasMomentum;
  }

  highlight(cloudId: number | null): void {
    this.#deck.setHovered(cloudId);
  }

  pick(ray: Ray, maximumDistance: number): number | null {
    const hit = this.#deck.pick(ray, maximumDistance);

    return hit === null ? null : hit.id;
  }

  beginDrag(cloudId: number, ray: Ray): boolean {
    return this.#deck.beginDrag(cloudId, ray);
  }

  moveDrag(ray: Ray): void {
    this.#deck.moveDrag(ray);
  }

  endDrag(): void {
    this.#deck.endDrag();
  }

  cancelDrag(): void {
    this.#deck.cancelDrag();
  }

  update(input: CloudViewUpdate): void {
    this.#paint(input);
    this.#deck.update({
      cameraPosition: input.cameraPosition,
      cloudCover: input.cloudCover,
      gameSeconds: input.gameSeconds,
      realSeconds: input.realSeconds,
      storm: input.storm,
      windX: input.windX,
      windZ: input.windZ,
    });

    for (const batch of this.#batches) {
      batch.begin();
    }

    const instance = this.#instance;

    for (const cloud of this.#deck.clouds) {
      if (!cloud.isVisible) {
        continue;
      }

      writeVec4(instance, 0, cloud.x, cloud.drawnY, cloud.z, cloud.yaw);
      writeVec4(instance, 4, cloud.scaleX, cloud.scaleY, cloud.scaleZ, cloud.phase);
      writeVec4(instance, 8, cloud.cameraVisibility, cloud.highlight, cloud.thickness, cloud.tint);
      this.#batches[cloud.archetypeIndex].add(instance);
    }

    for (const batch of this.#batches) {
      batch.commit();
    }
  }

  dispose(): void {
    for (const batch of this.#batches) {
      batch.dispose();
    }

    this.#material.dispose();
  }

  #paint(input: CloudViewUpdate): void {
    const look = this.#look;
    const { palette } = input;

    look.ambientSkyColor.value.setHex(palette.ambientSky);
    look.horizonColor.value.setHex(palette.horizon);
    look.sunlightColor.value.setHex(palette.sunlight);
    look.zenithColor.value.setHex(palette.zenith);
    look.lightDirection.value.copy(input.lightDirection);
    look.daylight.value = input.daylight;
    look.overcast.value = input.overcast;
    look.gloom.value = input.gloom;
    look.storm.value = input.storm;
    look.flash.value = input.flash;
  }
}
