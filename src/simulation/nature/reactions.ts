import { CellSet } from "../../world/cell-set.ts";
import { NEIGHBOR_OFFSETS } from "../../world/world-grid.ts";
import type { VolcanoSystem } from "../powers/volcanoes.ts";
import type { WorldState } from "../world/world-state.ts";
import type { FireSystem } from "./fire.ts";

const SOAK_DOUSING = 2;
const SOAK_SNOW_WASH = 0.35;
const LAVA_QUENCH_PER_SOAK = 1.4;
const STRONG_WIND = 0.05;
const FIRE_SNOW_MELT_PER_SECOND = 0.18;
const NEIGHBOR_FIRE_MELT_SHARE = 0.4;
const LAVA_SNOW_MELT_PER_SECOND = 0.55;
const MELT_TO_WETNESS = 0.65;

export class ElementReactions {
  readonly #soak: Float32Array;
  readonly #soaked: CellSet;
  readonly #windX: Float32Array;
  readonly #windZ: Float32Array;
  readonly #windy: CellSet;
  readonly #world: WorldState;

  constructor(world: WorldState) {
    const { cellCount } = world.grid;

    this.#world = world;
    this.#soak = new Float32Array(cellCount);
    this.#soaked = new CellSet(cellCount);
    this.#windX = new Float32Array(cellCount);
    this.#windZ = new Float32Array(cellCount);
    this.#windy = new CellSet(cellCount);
  }

  stampSoak(cell: number, amount: number): void {
    if (cell < 0 || amount <= 0) {
      return;
    }

    this.#soak[cell] += amount;
    this.#soaked.add(cell);
  }

  stampWind(cell: number, windX: number, windZ: number): void {
    if (cell < 0 || (windX === 0 && windZ === 0)) {
      return;
    }

    this.#windX[cell] += windX;
    this.#windZ[cell] += windZ;
    this.#windy.add(cell);
  }

  flushExposures(fire: FireSystem, volcanoes: VolcanoSystem): void {
    this.#soaked.retain((cell) => {
      const amount = this.#soak[cell];

      this.#soak[cell] = 0;
      this.#applySoak(cell, amount, fire, volcanoes);

      return false;
    });

    this.#windy.retain((cell) => {
      const speed = Math.hypot(this.#windX[cell], this.#windZ[cell]);

      this.#windX[cell] = 0;
      this.#windZ[cell] = 0;

      if (speed > STRONG_WIND) {
        fire.douse(cell, speed);
      }

      return false;
    });
  }

  updateThermal(seconds: number, fire: FireSystem, volcanoes: VolcanoSystem): void {
    const { fields } = this.#world;

    for (const cell of fire.burningCells()) {
      const intensity = fields.fire[cell];

      if (intensity > 0) {
        this.#meltAround(cell, intensity * FIRE_SNOW_MELT_PER_SECOND * seconds);
      }
    }

    volcanoes.forEachHotCell((cell, heat) => {
      this.#meltAround(cell, heat * LAVA_SNOW_MELT_PER_SECOND * seconds);
      this.#steamAdjacentWater(cell, volcanoes);
    });
  }

  #steamAdjacentWater(cell: number, volcanoes: VolcanoSystem): void {
    const { grid } = this.#world;
    const column = grid.columnOf(cell);
    const row = grid.rowOf(cell);

    for (const offset of NEIGHBOR_OFFSETS) {
      const neighbor = grid.neighborIndex(column, row, offset);

      if (neighbor >= 0 && this.#world.isWater(neighbor)) {
        volcanoes.steamNear(cell, neighbor);

        return;
      }
    }
  }

  #applySoak(cell: number, amount: number, fire: FireSystem, volcanoes: VolcanoSystem): void {
    const { fields } = this.#world;

    fields.wetness[cell] = Math.min(1, fields.wetness[cell] + amount);

    if (fields.snow[cell] > 0 && !this.#world.isWater(cell)) {
      fields.snow[cell] = Math.max(0, fields.snow[cell] - amount * SOAK_SNOW_WASH);
    }

    fire.douse(cell, amount * SOAK_DOUSING);
    volcanoes.quench(cell, amount * LAVA_QUENCH_PER_SOAK);
    this.#world.markSurfaceCell(cell);
  }

  #meltAround(cell: number, meltAmount: number): void {
    const { grid } = this.#world;

    this.#meltCell(cell, meltAmount);

    const column = grid.columnOf(cell);
    const row = grid.rowOf(cell);
    const neighborMelt = meltAmount * NEIGHBOR_FIRE_MELT_SHARE;

    for (const offset of NEIGHBOR_OFFSETS) {
      const neighbor = grid.neighborIndex(column, row, offset);

      if (neighbor >= 0) {
        this.#meltCell(neighbor, neighborMelt / offset.distance);
      }
    }
  }

  #meltCell(cell: number, amount: number): void {
    const { fields } = this.#world;
    const snowBefore = fields.snow[cell];

    if (snowBefore <= 0 || amount <= 0) {
      return;
    }

    const melted = Math.min(snowBefore, amount);

    fields.snow[cell] = snowBefore - melted;
    fields.wetness[cell] = Math.min(1, fields.wetness[cell] + melted * MELT_TO_WETNESS);
    this.#world.markSurfaceCell(cell);
  }
}
