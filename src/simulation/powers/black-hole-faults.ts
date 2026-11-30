import { Ground } from "../../content/grounds.ts";
import { FULL_TURN, hashToUnit, smoothstep } from "../../shared/math.ts";
import { createNoiseSampler } from "../../shared/noise.ts";
import { createRandom } from "../../shared/random.ts";
import type { BlackHoleEffect } from "../effects.ts";
import { TICK_SECONDS } from "../tick.ts";
import type { WorldState } from "../world/world-state.ts";

const BEARINGS = 192;
const UNEDITABLE_RIM_CELLS = 2;
const OUTER_FAULT_DELAY = 0.44;

const BEDROCK = createNoiseSampler(createRandom(3181));
const BLOCK_DETAIL = { octaves: 2 };

type FaultCell = (cell: number, x: number, z: number, distance: number, faultRadius: number, uplift: number) => void;

export function visitBlackHoleFaults(world: WorldState, hole: BlackHoleEffect, reach: number, visit: FaultCell): void {
  const { grid } = world;
  const bounds = grid.circleBounds(hole.x, hole.z, reach);
  const phase = hashToUnit(hole.x, hole.z) * FULL_TURN;
  const radii = new Float32Array(BEARINGS + 1);
  const uplift = new Float32Array(BEARINGS + 1);

  for (let sample = 0; sample <= BEARINGS; sample += 1) {
    const angle = (sample * FULL_TURN) / BEARINGS - Math.PI;
    const plate = Math.cos(angle * 3 + phase);
    const fault = Math.sin(angle * 5 - phase);

    radii[sample] = hole.radius * (0.91 + 0.055 * plate + 0.055 * Math.sin(2 * angle - phase) + 0.04 * fault);
    uplift[sample] = smoothstep(-0.42, 0.62, plate + 0.45 * fault);
  }

  const squaredReach = reach * reach;

  for (let row = bounds.firstRow; row <= bounds.lastRow; row += 1) {
    const z = grid.centerZ(row);
    const deltaZ = z - hole.z;

    for (let column = bounds.firstColumn; column <= bounds.lastColumn; column += 1) {
      const cell = grid.index(column, row);
      const x = grid.centerX(column);
      const deltaX = x - hole.x;
      const squared = deltaX * deltaX + deltaZ * deltaZ;

      if (squared > squaredReach || !world.isOnIsland(cell)) {
        continue;
      }

      const bearing = ((Math.atan2(deltaZ, deltaX) + Math.PI) / FULL_TURN) * BEARINGS;
      const sample = Math.min(BEARINGS - 1, Math.floor(bearing));
      const blend = bearing - sample;
      const faultRadius = radii[sample] + (radii[sample + 1] - radii[sample]) * blend;
      const ridge = uplift[sample] + (uplift[sample + 1] - uplift[sample]) * blend;

      visit(cell, x, z, Math.sqrt(squared), Math.min(hole.radius, faultRadius), ridge);
    }
  }
}

interface FaultBlock {
  cell: number;
  collapse: number;
  delay: number;
  floor: number;
  fracture: number;
  hasSediment: boolean;
  rate: number;
}

function collapseShare(progress: number, block: FaultBlock): number {
  const local = Math.max(0, (progress - block.delay) * block.rate);

  return local * local * (3 - 2 * local);
}

export class BlackHoleFaults {
  readonly #blocks: FaultBlock[] = [];
  readonly #hole: BlackHoleEffect;
  readonly #radius: number;
  readonly #depth: number;

  constructor(world: WorldState, hole: BlackHoleEffect, hasFractured: boolean) {
    const { grid } = world;
    const radius = Math.max(grid.cellSize, hole.radius);
    const depth = (radius * 1.05) / (1 + radius / 1250);
    const margin = grid.cellSize * UNEDITABLE_RIM_CELLS;
    const blockSize = Math.max(grid.cellSize * 3, radius * 0.24);

    this.#hole = hole;
    this.#radius = radius;
    this.#depth = depth;

    visitBlackHoleFaults(world, hole, radius, (cell, x, z, distance, faultRadius, ridge) => {
      const position = distance / Math.max(grid.cellSize, faultRadius);

      if (position >= 1 || !grid.isInside(x, z, margin)) {
        return;
      }

      const block = BEDROCK.fractal(x / blockSize, z / blockSize, BLOCK_DETAIL);
      const interior = 1 - smoothstep(0.75, 1, position);
      const bed = position + block * interior * 0.095;
      const shoulder = smoothstep(0.37, 0.7, bed) * (1 - smoothstep(0.73, 1, position));
      const tiltedSlab = smoothstep(0.24, 0.43, bed) * (1 - smoothstep(0.51, 0.72, bed));
      const sinkingCore = 1 - smoothstep(0.1, 0.52, bed);
      const fracture = shoulder * (ridge * 0.55 - 0.23 + block * 0.13) + tiltedSlab * ridge * 0.47 - sinkingCore * 0.36;

      const core = 1 - smoothstep(0.19, 0.3, bed);
      const innerShelf = 1 - smoothstep(0.395, 0.46, bed);
      const outerShelf = 1 - smoothstep(0.59, 0.69, bed);
      const flank = 1 - smoothstep(0.74, 1, position);
      const collapse = block * interior * 0.07 - (core * 0.38 + innerShelf * 0.29 + outerShelf * 0.21 + flank * 0.12);

      const bedding = bed + world.terrain.variation[cell] * 0.2;
      const hasSediment = (bedding > 0.29 && bedding < 0.38) || (bedding > 0.48 && bedding < 0.57);
      const delay = position * OUTER_FAULT_DELAY;

      this.#blocks.push({
        cell,
        collapse: depth * collapse,
        delay,
        floor: world.minimumEditHeight(cell, depth),
        fracture: hasFractured ? 0 : depth * fracture,
        hasSediment,
        rate: 1 / (1 - delay),
      });
    });
  }

  advance(world: WorldState, previousRemaining: number, remaining: number, duration: number): void {
    const steps = Math.max(1, Math.round(duration / TICK_SECONDS));
    const previousStep = Math.floor((1 - previousRemaining / duration) * steps + 1e-8);
    const lastStep = Math.floor((1 - Math.max(0, remaining) / duration) * steps + 1e-8);

    if (lastStep <= previousStep || this.#blocks.length === 0) {
      return;
    }

    for (let step = previousStep + 1; step <= lastStep; step += 1) {
      this.#shift(world, (step - 1) / steps, step / steps);
    }

    const reach = this.#radius * Math.min(1, lastStep / (steps * OUTER_FAULT_DELAY));

    world.markHeightChanges(world.grid.circleBounds(this.#hole.x, this.#hole.z, reach));
  }

  #shift(world: WorldState, from: number, to: number): void {
    for (const block of this.#blocks) {
      if (to <= block.delay) {
        continue;
      }

      const previous = collapseShare(from, block);
      const next = collapseShare(to, block);
      const height = world.terrain.height[block.cell];
      const room = Math.max(0, height - block.floor);
      const remainingDrop = -(1 - previous) * (block.collapse + block.fracture * (1 - previous));
      let displacement = (next - previous) * (block.collapse + block.fracture * (2 - previous - next));

      if (displacement < 0 && remainingDrop > room) {
        displacement *= room / remainingDrop;
      }

      world.setHeight(block.cell, height + displacement, this.#depth);

      const exposure = 0.84 + 0.25 * block.delay;

      if (
        block.hasSediment &&
        from < exposure &&
        to >= exposure &&
        world.terrain.ground[block.cell] === Ground.Rock &&
        !world.isWater(block.cell)
      ) {
        world.setGround(block.cell, world.terrain.dryness[block.cell] > 0.5 ? Ground.RedRock : Ground.Clay);
      }
    }
  }
}
