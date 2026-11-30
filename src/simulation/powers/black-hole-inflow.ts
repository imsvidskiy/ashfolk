import { BUILDINGS } from "../../content/buildings.ts";
import { plantSpeciesDefinition } from "../../content/plants.ts";
import { FULL_TURN, hashToUnit } from "../../shared/math.ts";
import { PlantState } from "../../world/vegetation-store.ts";
import type { BlackHoleEffect, BlackHoleInflowEffect, InflowSource } from "../effects.ts";
import type { Building } from "../society/buildings.ts";
import type { WorldState } from "../world/world-state.ts";

const GROUND_SAMPLES = 8;
const PLANT_SAMPLES = 18;
const BUILDING_SAMPLES = 6;

interface Sample {
  readonly rank: number;
  readonly source: Omit<InflowSource, "y">;
}

function keepSample(samples: Map<number, Sample>, count: number, key: number, source: Omit<InflowSource, "y">): void {
  const slot = Math.floor(hashToUnit(key, 17) * count);
  const rank = hashToUnit(key, 29) * Math.sqrt(source.size);
  const previous = samples.get(slot);

  if (previous === undefined || rank > previous.rank) {
    samples.set(slot, { rank, source });
  }
}

export class BlackHoleInflow {
  readonly #buildings = new Map<number, Sample>();
  readonly #earth = new Map<number, Sample>();
  readonly #plants = new Map<number, Sample>();
  readonly #water = new Map<number, Sample>();
  readonly #world: WorldState;

  constructor(world: WorldState) {
    this.#world = world;
  }

  ground(cell: number, x: number, z: number): void {
    const { grid } = this.#world;
    const isWater = this.#world.isWater(cell) || this.#world.isPool(cell);

    keepSample(isWater ? this.#water : this.#earth, GROUND_SAMPLES, cell, {
      isFallen: false,
      material: isWater ? "water" : "earth",
      rotation: hashToUnit(cell, 6) * FULL_TURN,
      size: grid.cellSize * (0.65 + hashToUnit(cell, 1) * 0.45),
      x,
      z,
    });
  }

  plant(index: number): void {
    const { vegetation } = this.#world;
    const { form } = plantSpeciesDefinition(vegetation.species[index]);
    const isFallen = vegetation.state[index] === PlantState.Fallen;
    let material: InflowSource["material"] = "broadleaf";

    if (form === "monument") {
      return;
    }

    if (vegetation.state[index] === PlantState.Burnt || form === "deadwood") {
      material = "wood";
    } else if (form === "conifer" || form === "broadleaf") {
      material = form;
    }

    keepSample(this.#plants, PLANT_SAMPLES, index, {
      isFallen,
      material,
      rotation: vegetation.rotation[index],
      size: vegetation.height[index],
      x: vegetation.x[index],
      z: vegetation.z[index],
    });
  }

  building(building: Building): void {
    const {
      cost: { clay = 0, wood = 0 },
      footprint,
      role,
    } = BUILDINGS[building.kind];
    let material: InflowSource["material"] = "roof";

    if (clay > wood) {
      material = "masonry";
    } else if (role === "shrine" || role === "enclosure" || role === "fire") {
      material = "wood";
    }

    keepSample(this.#buildings, BUILDING_SAMPLES, building.id, {
      isFallen: false,
      material,
      rotation: building.rotation,
      size: Math.max(footprint, this.#world.grid.cellSize * 0.4) * 2.5,
      x: building.x,
      z: building.z,
    });
  }

  effect(
    hole: BlackHoleEffect,
    wellId: number,
    startedAt: number,
    durationSeconds: number
  ): BlackHoleInflowEffect | null {
    const earthCount = Math.min(this.#earth.size, Math.max(GROUND_SAMPLES / 2, GROUND_SAMPLES - this.#water.size));
    const samples = [
      ...Array.from(this.#earth.values()).slice(0, earthCount),
      ...Array.from(this.#water.values()).slice(0, GROUND_SAMPLES - earthCount),
      ...this.#plants.values(),
      ...this.#buildings.values(),
    ];

    if (samples.length === 0 || durationSeconds <= 0) {
      return null;
    }

    const sources = samples.map(({ source }) => {
      const y =
        source.material === "water"
          ? this.#world.surfaceAt(source.x, source.z)
          : this.#world.heightAt(source.x, source.z);

      return { ...source, y };
    });

    return {
      durationSeconds,
      holeDuration: hole.durationSeconds,
      kind: "black-hole-inflow",
      radius: hole.radius,
      sources,
      startedAt,
      surfaceY: hole.surfaceY,
      wellId,
      x: hole.x,
      z: hole.z,
    };
  }
}
