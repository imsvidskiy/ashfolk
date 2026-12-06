import {
  Frustum,
  Matrix4,
  type PerspectiveCamera,
  type Ray,
  Scene,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from "three/webgpu";
import type { GroundPoint } from "../game/camera/god-camera.ts";
import type { WorldMirror } from "../game/world-mirror.ts";
import { lerp } from "../shared/math.ts";
import type { SimulationEffect } from "../simulation/effects.ts";
import type { GrabTarget } from "../simulation/hand/grab-target.ts";
import { NO_PLANT } from "../world/vegetation-store.ts";
import { AgentMarkers } from "./agents/agent-markers.ts";
import type { AgentViewInput } from "./agents/agent-view-input.ts";
import { AnimalView } from "./agents/animal-view.ts";
import { PeopleView } from "./agents/people-view.ts";
import { Atmosphere } from "./atmosphere/atmosphere.ts";
import { CloudView } from "./atmosphere/cloud-view.ts";
import { BackgroundPipelines } from "./background-pipelines.ts";
import { largestTextureSize } from "./create-graphics.ts";
import { CameraAxes } from "./effects/billboards.ts";
import { EffectView } from "./effects/effect-view.ts";
import { FireGlow } from "./effects/fire-glow.ts";
import { FireView } from "./effects/fire-view.ts";
import { GroundRing, NO_FLOOR } from "./effects/ground-ring.ts";
import { RainSplashes } from "./effects/rain-splashes.ts";
import {
  type Precipitation,
  precipitationOf,
  precipitationStrength,
  WeatherParticles,
} from "./effects/weather-particles.ts";
import { HandMotion } from "./hand-motion.ts";
import { filmedQuality, type RenderFilming } from "./render-filming.ts";
import { createRenderOutput, type RenderOutput } from "./render-output.ts";
import type { RenderQuality } from "./render-quality.ts";
import { type WarmUpClock, warmUpScene } from "./scene-warm-up.ts";
import { BuildingView } from "./structures/building-view.ts";
import { CrossingView } from "./structures/crossing-view.ts";
import { IslandBase } from "./terrain/island-base.ts";
import { islandPlinthHeight } from "./terrain/island-base-geometry.ts";
import { TerrainTextures } from "./terrain/terrain-textures.ts";
import { TerrainView } from "./terrain/terrain-view.ts";
import { TribeLooks } from "./tribe-looks.ts";
import { CropField } from "./vegetation/crop-field.ts";
import { GrassField } from "./vegetation/grass-field.ts";
import { UnderstoryField } from "./vegetation/understory-field.ts";
import { VegetationView } from "./vegetation/vegetation-view.ts";
import { areSpringsShapedBy, SpringView } from "./water/spring-view.ts";
import { WaterView } from "./water/water-view.ts";
import { WaterfallView } from "./water/waterfall-view.ts";
import { WorldChangeReader, type WorldChanges } from "./world-changes.ts";

const NIGHT_SPRITE_BRIGHTNESS = 0.25;
const NIGHT_SMOKE_BRIGHTNESS = 0.3;
const SMOKE_LEANING_WIND = 5;
const STRONGEST_SMOKE_LEAN = 1.5;
const SELECTION_COLOR = 0xff_f2_c8;
const HELD_RING_RADIUS = 2.5;
const PLACEABLE_COLOR = 0xff_ff_ff;
const BLOCKED_COLOR = 0xff_4a_3a;
const HOVER_OPACITY = 0.55;
const RING_SHARE_OF_DISTANCE = 0.02;
const RING_WIDTH_SHARE_OF_DISTANCE = 0.004;
const PLANT_RING_SHARE = 0.3;
const NIGHT_MARKER_BRIGHTNESS = 0.8;
const LONGEST_WARM_UP_MILLISECONDS = 15_000;

const AGENT_RING_RADIUS = { animal: 2.2, person: 1.4 } as const;

const SELECTION_RADIUS: Readonly<Record<"animal" | "building" | "cell" | "person", number>> = {
  animal: 2.6,
  building: 5.5,
  cell: 5,
  person: 1.3,
};

const ANIMATION_FRAMES: WarmUpClock = {
  nextFrame: () => {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  },
  now: () => {
    return performance.now();
  },
};

interface RenderView {
  readonly camera: PerspectiveCamera;
  readonly effects: readonly SimulationEffect[];
  readonly focus: Vector3;
  readonly now: number;
  readonly realSeconds: number;
  readonly viewDistance: number;
}

type ShakeListener = (amount: number, x: number, z: number) => void;

interface WorldRendererOptions {
  readonly camera: PerspectiveCamera;
  readonly mirror: WorldMirror;
  readonly onShake: ShakeListener;
  readonly quality: RenderQuality;
  readonly renderer: WebGPURenderer;
}

export class WorldRenderer {
  readonly cursor: GroundRing;
  readonly scene = new Scene();
  readonly #animals = new AnimalView();
  readonly #atmosphere: Atmosphere;
  readonly #axes = new CameraAxes();
  readonly #baseQuality: RenderQuality;
  readonly #buildings: BuildingView;
  readonly #changes: WorldChangeReader;
  readonly #clouds: CloudView;
  readonly #crops: CropField;
  readonly #crossings: CrossingView;
  readonly #effects: EffectView;
  readonly #fire: FireView;
  readonly #fireGlow: FireGlow;
  readonly #frustum = new Frustum();
  readonly #grass: GrassField | null;
  readonly #hand = new HandMotion();
  readonly #heldRing: GroundRing;
  readonly #islandBase: IslandBase;
  readonly #markers: AgentMarkers;
  readonly #matrix = new Matrix4();
  readonly #mirror: WorldMirror;
  readonly #output: RenderOutput;
  readonly #people: PeopleView;
  readonly #pipelines: BackgroundPipelines;
  readonly #plinth: number;
  readonly #renderer: WebGPURenderer;
  readonly #ringCenter = new Vector3();
  readonly #selectionRing: GroundRing;
  readonly #splashes: RainSplashes;
  readonly #springs = new SpringView();
  readonly #terrain: TerrainView;
  readonly #textures: TerrainTextures;
  readonly #tribes = new TribeLooks();
  readonly #understory: UnderstoryField | null;
  readonly #vegetation: VegetationView;
  readonly #viewport = new Vector2();
  readonly #water: WaterView;
  readonly #waterfalls = new WaterfallView();
  readonly #weather: WeatherParticles;
  #highlighted: GrabTarget | null = null;
  #quality: RenderQuality;

  constructor({ camera, mirror, onShake, quality, renderer }: WorldRendererOptions) {
    this.#mirror = mirror;
    this.#baseQuality = quality;
    this.#quality = quality;
    this.#renderer = renderer;
    this.#changes = new WorldChangeReader(mirror);
    this.#textures = new TerrainTextures(mirror);
    this.#plinth = islandPlinthHeight(mirror, this.#textures.outline);
    this.#fireGlow = new FireGlow(mirror.grid);
    this.#terrain = new TerrainView(mirror, this.#textures, this.#plinth, this.#fireGlow, renderer);
    this.#islandBase = new IslandBase(mirror, this.#textures, this.#plinth);
    this.#water = new WaterView(mirror, this.#textures);
    this.#waterfalls.rebuild(this.#textures, mirror.water.waterfalls, this.#plinth);
    this.#springs.rebuild(mirror);
    this.#vegetation = new VegetationView(mirror, this.#textures, this.#fireGlow);
    this.#crops = new CropField(mirror, this.#vegetation.weather, this.#textures.fields);
    this.#crossings = new CrossingView(mirror, this.#textures);
    this.#people = new PeopleView(this.#tribes);
    this.#buildings = new BuildingView(this.#tribes, this.#textures, mirror.grid);

    if (quality.grassClumpsPerSide > 0) {
      this.#understory = new UnderstoryField(mirror);
      this.#grass = new GrassField({
        clumpsPerSide: quality.grassClumpsPerSide,
        grid: mirror.grid,
        textures: this.#textures,
        understory: this.#understory.texture,
        weather: this.#vegetation.weather,
      });
    } else {
      this.#understory = null;
      this.#grass = null;
    }

    this.cursor = new GroundRing(this.#textures, mirror.grid);
    this.#selectionRing = new GroundRing(this.#textures, mirror.grid);
    this.#heldRing = new GroundRing(this.#textures, mirror.grid);
    this.#fire = new FireView({ axes: this.#axes, chunks: this.#vegetation.chunks });
    this.#markers = new AgentMarkers(this.#axes, mirror);
    this.#weather = new WeatherParticles(this.#axes, this.#textures, mirror.grid);
    this.#splashes = new RainSplashes(this.#axes, this.#textures, mirror.grid);

    this.#output = createRenderOutput(renderer, this.scene, camera, quality);
    this.#effects = new EffectView({
      axes: this.#axes,
      createRing: () => {
        return new GroundRing(this.#textures, mirror.grid);
      },
      outline: this.#textures.outline,
      sceneColor: this.#output.sceneColor,
      shake: onShake,
      surface: mirror,
    });

    this.#atmosphere = new Atmosphere(this.scene, {
      islandHalfSize: mirror.grid.halfSize,
      shadowMapSize: quality.shadowMapSize,
    });
    this.#clouds = new CloudView({
      baseCount: quality.cloudCount,
      halfSize: mirror.grid.halfSize,
      heightAt: (x, z) => {
        return mirror.heightAt(x, z);
      },
      initialCloudCover: mirror.frame.weather.cloudCover,
      initialStorm: mirror.frame.weather.storm,
      seed: mirror.seed,
      shape: mirror.shape,
    });

    this.scene.add(
      this.#clouds.group,
      this.#terrain.group,
      this.#islandBase.mesh,
      this.#water.group,
      this.#waterfalls.mesh,
      this.#springs.mesh,
      this.#vegetation.group,
      this.#crops.group,
      this.#crossings.group,
      this.#people.group,
      this.#animals.group,
      this.#markers.group,
      this.#buildings.group,
      this.cursor.mesh,
      this.#selectionRing.mesh,
      this.#heldRing.mesh,
      this.#fire.group,
      this.#effects.group,
      this.#splashes.mesh,
      this.#weather.group
    );

    if (this.#grass !== null) {
      this.scene.add(this.#grass.mesh);
    }

    this.#pipelines = new BackgroundPipelines(renderer, this.scene);
  }

  get hasMovingClouds(): boolean {
    return this.#clouds.hasMovingClouds;
  }

  drawnHeading(kind: "animal" | "person", id: number): number | null {
    return kind === "person" ? this.#people.drawnHeading(id) : this.#animals.drawnHeading(id);
  }

  highlight(target: GrabTarget | null): void {
    this.#highlighted = target;
  }

  highlightCloud(cloudId: number | null): void {
    this.#clouds.highlight(cloudId);
  }

  pickCloud(ray: Ray, maximumDistance: number): number | null {
    return this.#clouds.pick(ray, maximumDistance);
  }

  beginCloudDrag(cloudId: number, ray: Ray): boolean {
    return this.#clouds.beginDrag(cloudId, ray);
  }

  moveCloudDrag(ray: Ray): void {
    this.#clouds.moveDrag(ray);
  }

  endCloudDrag(): void {
    this.#clouds.endDrag();
  }

  cancelCloudDrag(): void {
    this.#clouds.cancelDrag();
  }

  plantsNear(spots: readonly GroundPoint[], radius: number): number[] {
    return this.#vegetation.chunks.plantsNear(spots, radius);
  }

  setOutlinesShown(areShown: boolean): void {
    this.#output.setOutlinesShown(areShown);
  }

  setFilming(filming: RenderFilming): void {
    this.#quality = filmedQuality(this.#baseQuality, filming, largestTextureSize(this.#renderer));
    this.#atmosphere.setShadows(this.#quality.shadowMapSize, filming.hasFarShadows);
    this.#vegetation.setReach(filming);
    this.#markers.setHidden(filming.areMarkersHidden);
  }

  async warmUp(): Promise<void> {
    await warmUpScene(
      this.scene,
      () => {
        this.#output.render();
      },
      ANIMATION_FRAMES
    );
    await this.#pipelines.settle(LONGEST_WARM_UP_MILLISECONDS);
  }

  render(view: RenderView): void {
    const { frame } = this.#mirror;

    const changes = this.#changes.take();

    this.#textures.update(this.#renderer, frame.calendar.season, changes);
    this.#fireGlow.update(frame);
    this.#textures.lava.update(frame.lava);

    this.#applyChanges(changes);

    const gameSeconds = frame.isPaused ? 0 : view.realSeconds * frame.speed;
    const metersPerSecond = (frame.weather.windSpeed * 1000) / 3600;
    const windX = frame.weather.windX * metersPerSecond;
    const windZ = frame.weather.windZ * metersPerSecond;
    const form = this.#precipitationAt(view.focus);
    const strength = precipitationStrength(frame.weather.precipitation);
    const rainfall = form === "rain" ? strength : 0;

    this.#atmosphere.update(
      {
        cloudCover: frame.weather.cloudCover,
        flash: this.#effects.flash,
        fog: frame.weather.fog,
        hours: frame.calendar.hours,
        precipitation: frame.weather.precipitation,
        season: frame.calendar.season,
        snowfall: form === "snow" ? frame.weather.precipitation : 0,
        storm: frame.weather.storm,
      },
      view.camera.position,
      view.focus,
      view.viewDistance
    );
    this.#clouds.update({
      cameraPosition: view.camera.position,
      cloudCover: frame.weather.cloudCover,
      daylight: this.#atmosphere.daylight,
      flash: this.#effects.flash,
      gameSeconds,
      gloom: this.#atmosphere.gloom,
      lightDirection: this.#atmosphere.lightDirection,
      overcast: this.#atmosphere.overcast,
      palette: this.#atmosphere.palette,
      realSeconds: view.realSeconds,
      storm: frame.weather.storm,
      windX,
      windZ,
    });

    this.#paintWater(strength, rainfall);
    this.#vegetation.weather.blow(frame.weather.windX, frame.weather.windZ, metersPerSecond, view.realSeconds);
    view.camera.updateMatrixWorld();
    this.#frustum.setFromProjectionMatrix(
      this.#matrix.multiplyMatrices(view.camera.projectionMatrix, view.camera.matrixWorldInverse)
    );
    this.#terrain.update(view.camera, this.#frustum, this.#quality.terrainDetail);
    this.#water.update(view.camera, this.#frustum, this.#quality.terrainDetail, this.#terrain.patchLevels);
    this.#hand.update(frame.held, view.realSeconds);
    this.#vegetation.hold(this.#hand);
    this.#vegetation.highlightPlant(this.#highlightedPlant());
    this.#vegetation.update(
      view.camera,
      this.#frustum,
      this.#atmosphere.sun,
      this.#quality.vegetationDetail,
      frame.calendar.season
    );
    this.#crops.update(view.camera, this.#frustum, this.#quality.vegetationDetail);
    this.#crossings.update(view.camera, this.#frustum, this.#quality.vegetationDetail);
    this.#grass?.update(view.camera, view.viewDistance);
    this.#updateAgents(view, gameSeconds);
    this.#markSelection();
    this.#markHeld(view.camera);
    this.#updateEffects(view, gameSeconds, form, rainfall, { metersPerSecond, windX, windZ });
    this.#output.render();
  }

  dispose(): void {
    this.#pipelines.dispose();
    this.#fire.dispose();
    this.#effects.dispose();
    this.#weather.dispose();
    this.#splashes.dispose();
    this.cursor.dispose();
    this.#selectionRing.dispose();
    this.#heldRing.dispose();
    this.#people.dispose();
    this.#animals.dispose();
    this.#markers.dispose();
    this.#buildings.dispose();
    this.#crossings.dispose();
    this.#vegetation.dispose();
    this.#crops.dispose();
    this.#grass?.dispose();
    this.#understory?.dispose();
    this.#water.dispose();
    this.#waterfalls.dispose();
    this.#springs.dispose();
    this.#terrain.dispose();
    this.#islandBase.dispose();
    this.#textures.dispose();
    this.#fireGlow.dispose();
    this.#clouds.dispose();
    this.#atmosphere.dispose();
    this.#output.dispose();
  }

  #applyChanges(changes: WorldChanges): void {
    if (changes.heightRegion !== null) {
      this.#terrain.heightsChanged(changes.heightRegion);
      this.#vegetation.heightsChanged(changes.heightRegion);
      this.#understory?.heightsChanged(changes.heightRegion);
      this.#crops.heightsChanged(changes.heightRegion);
    }

    if (changes.groundRuns.length > 0) {
      this.#crops.groundChanged(changes.groundRuns);
    }

    if (changes.heightRegion !== null || changes.hasWaterChanged) {
      this.#crossings.rebuild(changes.hasWaterChanged ? null : changes.heightRegion);
    }

    if (changes.vegetationIndices.length > 0) {
      this.#vegetation.plantsChanged(changes.vegetationIndices);
      this.#understory?.plantsChanged(changes.vegetationIndices);
    }

    if (changes.hasWaterChanged) {
      this.#water.waterChanged(null);
    } else if (changes.waterLevelRegion !== null) {
      this.#water.waterChanged(changes.waterLevelRegion);
    }

    if (changes.hasWaterChanged || this.#waterfalls.isShapedBy(this.#mirror.grid, changes.heightRegion)) {
      this.#waterfalls.rebuild(this.#textures, this.#mirror.water.waterfalls, this.#plinth);
    }

    if (changes.hasWaterChanged || areSpringsShapedBy(this.#mirror, changes.heightRegion)) {
      this.#springs.rebuild(this.#mirror);
    }
  }

  #paintWater(precipitation: number, rainfall: number): void {
    const { look } = this.#water;
    const { palette } = this.#atmosphere;

    this.#textures.skyColor.value.setHex(palette.horizon);
    this.#textures.daylight.value = this.#atmosphere.daylight;
    look.horizonColor.value.setHex(palette.horizon);
    look.zenithColor.value.setHex(palette.zenith);
    look.daylight.value = this.#atmosphere.daylight;
    look.precipitation.value = precipitation;
    look.rainfall.value = rainfall;
  }

  #updateAgents(view: RenderView, gameSeconds: number): void {
    const mirror = this.#mirror;
    const { frame } = mirror;
    const { camera } = view;

    const input: AgentViewInput = {
      camera,
      detail: this.#quality.agentDetail,
      frustum: this.#frustum,
      gameSeconds,
      hand: this.#hand,
      highlighted: this.#hoverTarget(),
      markers: this.#markers,
      mirror,
      realSeconds: view.realSeconds,
      secondsSinceTick: mirror.gameSecondsSinceTick(view.now),
    };

    this.#tribes.remember(frame.tribes);
    this.#markers.brightness.value = lerp(NIGHT_MARKER_BRIGHTNESS, 1, this.#atmosphere.daylight);
    this.#markers.begin(camera, this.#frustum, this.#renderer.getSize(this.#viewport).y);
    this.#people.update(input);
    this.#animals.update(input);
    this.#markers.commit();
    this.#buildings.update(input);
  }

  #updateEffects(
    view: RenderView,
    gameSeconds: number,
    form: Precipitation,
    rainfall: number,
    wind: { metersPerSecond: number; windX: number; windZ: number }
  ): void {
    const { weather } = this.#mirror.frame;

    const darkness = 1 - this.#atmosphere.daylight;
    const brightness = lerp(NIGHT_SPRITE_BRIGHTNESS, 1, this.#atmosphere.daylight);

    this.#axes.update(view.camera);
    this.#fire.smoke.brightness.value = lerp(NIGHT_SMOKE_BRIGHTNESS, 1, this.#atmosphere.daylight);
    this.#fire.smoke.sunlight.value = this.#atmosphere.daylight;
    this.#fire.smoke.sunDirection.value
      .subVectors(this.#atmosphere.sun.position, this.#atmosphere.sun.target.position)
      .normalize();
    this.#fire.smoke.wind.value
      .set(weather.windX, weather.windZ)
      .multiplyScalar(Math.min(STRONGEST_SMOKE_LEAN, wind.metersPerSecond / SMOKE_LEANING_WIND));
    this.#fire.update(this.#mirror, view.camera, darkness);
    this.#effects.add(view.effects);
    this.#effects.update(view.realSeconds, gameSeconds);
    this.#splashes.update(rainfall, brightness, {
      camera: view.camera,
      focusX: view.focus.x,
      focusZ: view.focus.z,
      realSeconds: view.realSeconds,
      viewDistance: view.viewDistance,
    });
    this.#weather.update(
      {
        brightness,
        form,
        precipitation: weather.precipitation,
        windX: wind.windX,
        windZ: wind.windZ,
      },
      view
    );
  }

  #precipitationAt(focus: Vector3): Precipitation {
    const { frame, grid, terrain } = this.#mirror;

    const cell = grid.cellAt(focus.x, focus.z);
    const ground = cell < 0 ? 0 : terrain.baseTemperature[cell];

    return precipitationOf(frame.weather.kind, ground + frame.weather.airTemperatureOffset);
  }

  #markSelection(): void {
    const { inspection } = this.#mirror.frame;

    if (inspection === null || inspection.kind === "tribe") {
      this.#selectionRing.hide();

      return;
    }

    this.#selectionRing.show(inspection.x, inspection.z, SELECTION_RADIUS[inspection.kind], SELECTION_COLOR, 0.9);
  }

  #hoverTarget(): GrabTarget | null {
    if (this.#mirror.frame.held !== null) {
      return null;
    }

    return this.#highlighted;
  }

  #highlightedPlant(): number {
    const target = this.#hoverTarget();

    if (target === null || target.kind !== "plant") {
      return NO_PLANT;
    }

    return target.id;
  }

  #markHeld(camera: PerspectiveCamera): void {
    const { held } = this.#mirror.frame;

    if (held === null) {
      this.#markHover(camera);

      return;
    }

    const color = held.isPlaceable ? PLACEABLE_COLOR : BLOCKED_COLOR;

    this.#showRing(held.x, held.z, HELD_RING_RADIUS, color, 0.95, camera);
  }

  #markHover(camera: PerspectiveCamera): void {
    const target = this.#hoverTarget();
    const spot = target === null ? null : this.#spotOf(target);

    if (spot === null) {
      this.#heldRing.hide();

      return;
    }

    this.#showRing(spot.x, spot.z, spot.radius, PLACEABLE_COLOR, HOVER_OPACITY, camera);
  }

  #spotOf(target: GrabTarget): { radius: number; x: number; z: number } | null {
    const { vegetation } = this.#mirror;

    if (target.kind === "plant") {
      const radius = Math.max(HELD_RING_RADIUS, vegetation.height[target.id] * PLANT_RING_SHARE);

      return { radius, x: vegetation.x[target.id], z: vegetation.z[target.id] };
    }

    const spot = target.kind === "person" ? this.#people.hoveredSpot : this.#animals.hoveredSpot;

    return spot === null ? null : { radius: AGENT_RING_RADIUS[target.kind], x: spot.x, z: spot.z };
  }

  #showRing(x: number, z: number, radius: number, color: number, opacity: number, camera: PerspectiveCamera): void {
    const mirror = this.#mirror;

    const distance = camera.position.distanceTo(this.#ringCenter.set(x, mirror.heightAt(x, z), z));
    const shownRadius = Math.max(radius, distance * RING_SHARE_OF_DISTANCE);
    const width = distance * RING_WIDTH_SHARE_OF_DISTANCE;

    this.#heldRing.show(x, z, shownRadius, color, opacity, this.#floorAt(x, z), width);
  }

  #floorAt(x: number, z: number): number {
    const mirror = this.#mirror;

    return mirror.isWaterAt(x, z) ? mirror.surfaceAt(x, z) : NO_FLOOR;
  }
}
