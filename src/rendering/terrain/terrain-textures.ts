import { uniform } from "three/tsl";
import { Color, type DataTexture, RedFormat, RGBAFormat, RGFormat, type WebGPURenderer } from "three/webgpu";
import { Ground, isPoolGround } from "../../content/grounds.ts";
import type { WorldMirror } from "../../game/world-mirror.ts";
import { lerp, smoothstep } from "../../shared/math.ts";
import type { CellRegion, RowRun } from "../../world/change-tracking.ts";
import { measureWaterShores } from "../../world/shore-depth.ts";
import { sampleCells } from "../../world/terrain-sampling.ts";
import { POND_SHORE_SLOPE } from "../../world/water.ts";
import { byteTexture, floatDataTexture } from "../data-textures.ts";
import { CaveOutlets } from "../water/cave-outlets.ts";
import {
  buildShoreField,
  SHORE_CHANNELS,
  ShoreChannel,
  type ShoreSource,
  updateShoreDepths,
  updateShoreField,
} from "../water/shore-field.ts";
import { CONTOUR_RANGE, WaterContours } from "../water/water-contours.ts";
import type { WorldChanges } from "../world-changes.ts";
import { FieldPlan } from "./field-plan.ts";
import { bloomFor } from "./fireweed.ts";
import { GroundAlbedo } from "./ground-albedo.ts";
import { IslandOutline } from "./island-outline.ts";
import { LavaField } from "./lava-field.ts";
import { PATCH_CELLS, PATCH_STEPS } from "./terrain-patches.ts";

const SEASON_STEP = 0.01;
const BYTE = 255;
const WETLAND_CHANNELS = 2;
const LAKE_SHARE_EDGE = 0.02;

export class TerrainTextures {
  readonly bloom = uniform(0);
  readonly caveOutlets: CaveOutlets;
  readonly daylight = uniform(1);
  readonly fields: FieldPlan;
  readonly groundAlbedo: GroundAlbedo;
  readonly height: DataTexture;
  readonly lava: LavaField;
  readonly outline: IslandOutline;
  readonly patchSteps: DataTexture;
  readonly patchesPerSide: number;
  readonly shore: DataTexture;
  readonly skyColor = uniform(new Color(0x9c_c0_e0));
  readonly surface: DataTexture;
  readonly water: DataTexture;
  readonly waterContours: WaterContours;
  readonly wetland: DataTexture;
  readonly #mirror: WorldMirror;
  readonly #patchStepData: Float32Array;
  readonly #shapedDepths: Float32Array;
  readonly #shoreData: Float32Array;
  readonly #shoreSource: ShoreSource;
  readonly #wetlandData: Uint8Array;
  #albedoSeason = Number.NEGATIVE_INFINITY;

  constructor(mirror: WorldMirror) {
    const size = mirror.grid.cellsPerSide;

    this.#mirror = mirror;
    this.caveOutlets = new CaveOutlets(mirror.grid, mirror.water.springs);
    this.height = floatDataTexture(mirror.terrain.height, size, size, RedFormat);
    this.lava = new LavaField(size);
    this.outline = new IslandOutline(mirror);
    this.patchesPerSide = Math.ceil(size / PATCH_CELLS);
    this.#patchStepData = new Float32Array(this.patchesPerSide * this.patchesPerSide).fill(1);
    this.patchSteps = floatDataTexture(this.#patchStepData, this.patchesPerSide, this.patchesPerSide, RedFormat);
    this.water = floatDataTexture(mirror.terrain.waterSurface, size, size, RedFormat);
    this.#shoreData = new Float32Array(size * size * SHORE_CHANNELS);
    this.#shapedDepths = new Float32Array(size * size);
    this.#shoreSource = {
      cellSize: mirror.grid.cellSize,
      heights: mirror.terrain.height,
      levels: mirror.terrain.waterSurface,
      shapedDepths: this.#shapedDepths,
      size,
    };
    this.shore = floatDataTexture(this.#shoreData, size, size, RGBAFormat);
    this.waterContours = new WaterContours(mirror);
    this.#buildShore(false);
    this.surface = byteTexture(mirror.surface, size, RGBAFormat);
    this.#wetlandData = new Uint8Array(size * size * WETLAND_CHANNELS);
    this.#paintWetland({ firstRow: 0, rowCount: size });
    this.wetland = byteTexture(this.#wetlandData, size, RGFormat);
    this.groundAlbedo = new GroundAlbedo(mirror);
    this.fields = new FieldPlan(mirror);
  }

  shoreDepthAt(x: number, z: number): number {
    const contourDepth = this.waterContours.reachAtPoint(x, z) * POND_SHORE_SLOPE;
    const unshaped = this.waterContours.unshapedAtPoint(x, z);

    if (unshaped <= 0) {
      return contourDepth;
    }

    const bankDepth = sampleCells(this.#shoreData, this.#mirror.grid, x, z, SHORE_CHANNELS, ShoreChannel.Depth);
    const lakeShare = smoothstep(0, LAKE_SHARE_EDGE, unshaped);

    return Math.max(contourDepth, lerp(-CONTOUR_RANGE, bankDepth, lakeShare));
  }

  followPatchLevels(levels: Readonly<Int8Array>): void {
    let hasChanged = false;

    for (const [patch, level] of levels.entries()) {
      const step = level < 0 ? 1 : PATCH_STEPS[level];

      if (this.#patchStepData[patch] !== step) {
        this.#patchStepData[patch] = step;
        hasChanged = true;
      }
    }

    if (hasChanged) {
      this.patchSteps.needsUpdate = true;
    }
  }

  update(renderer: WebGPURenderer, season: number, changes: WorldChanges): void {
    this.bloom.value = bloomFor(season);

    if (changes.heightRegion !== null) {
      this.height.needsUpdate = true;
      this.fields.heightsChanged(changes.heightRegion);
    }

    if (changes.hasWaterChanged || changes.waterLevelRegion !== null) {
      this.water.needsUpdate = true;
    }

    if (changes.hasWaterChanged) {
      this.#buildShore(true);
      this.caveOutlets.rebuild(this.#mirror.water.springs);
    } else {
      this.#updateShore(changes.waterLevelRegion, changes.heightRegion);
    }

    if (changes.surfaceRuns.length > 0) {
      this.surface.needsUpdate = true;
    }

    if (changes.groundRuns.length > 0) {
      this.groundAlbedo.groundChanged();
      this.fields.groundChanged(changes.groundRuns);

      for (const run of changes.groundRuns) {
        this.#paintWetland(run);
      }

      this.wetland.needsUpdate = true;
    }

    const hasSeasonChanged = Math.abs(season - this.#albedoSeason) >= SEASON_STEP;

    if (hasSeasonChanged || changes.groundRuns.length > 0) {
      this.groundAlbedo.paint(renderer, season, changes.groundRuns);
      this.#albedoSeason = season;
    }
  }

  dispose(): void {
    this.groundAlbedo.dispose();
    this.caveOutlets.dispose();
    this.fields.dispose();
    this.outline.dispose();
    this.height.dispose();
    this.lava.dispose();
    this.patchSteps.dispose();
    this.surface.dispose();
    this.water.dispose();
    this.waterContours.dispose();
    this.shore.dispose();
    this.wetland.dispose();
  }

  #paintWetland({ firstRow, rowCount }: RowRun): void {
    const { grid, terrain } = this.#mirror;

    const firstCell = firstRow * grid.cellsPerSide;
    const lastCell = (firstRow + rowCount) * grid.cellsPerSide;

    for (let cell = firstCell; cell < lastCell; cell += 1) {
      const ground = terrain.ground[cell];
      const isPool = isPoolGround(ground);

      this.#wetlandData[cell * WETLAND_CHANNELS] = isPool || ground === Ground.Swamp ? BYTE : 0;
      this.#wetlandData[cell * WETLAND_CHANNELS + 1] = isPool ? BYTE : 0;
    }
  }

  #buildShore(shouldRebuildContours: boolean): void {
    if (shouldRebuildContours) {
      this.waterContours.rebuild(this.#mirror);
    }

    measureWaterShores(this.#mirror.grid, this.#mirror.water, this.#shapedDepths);
    buildShoreField(this.#shoreSource, this.#shoreData);
    this.waterContours.applyFlow(this.#shoreData);
    this.shore.needsUpdate = true;
  }

  #updateShore(levelRegion: CellRegion | null, heightRegion: CellRegion | null): void {
    if (levelRegion !== null) {
      updateShoreField(this.#shoreSource, levelRegion, this.#shoreData);
      this.waterContours.updateRegion(
        levelRegion,
        this.#mirror.terrain.waterSurface,
        this.#mirror.terrain.riverStrength
      );
      this.waterContours.applyFlow(this.#shoreData);
      this.shore.needsUpdate = true;
    }

    if (heightRegion !== null) {
      updateShoreDepths(this.#shoreSource, heightRegion, this.#shoreData);
      this.waterContours.applyFlow(this.#shoreData);
      this.shore.needsUpdate = true;
    }
  }
}
