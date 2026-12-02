import { lerp } from "../../shared/math.ts";
import { createRandom } from "../../shared/random.ts";
import {
  type Crossing,
  crossingLength,
  deckHeightAt,
  FOOTBRIDGE_HALF_WIDTH,
  pointOnCrossing,
} from "../../world/crossings.ts";
import { PLANK_THICKNESS } from "../../world/footbridge.ts";
import { MaterialSlot } from "../materials.ts";
import { MeshBuilder } from "../mesh/mesh-builder.ts";
import type { MeshData } from "../mesh/mesh-data.ts";
import { box } from "../mesh/shapes.ts";
import { SIDES, transformOf } from "../mesh/transforms.ts";
import { addLog, type StructureContext, type StructureLevel } from "./structure-parts.ts";

const PLANK_WIDTH = 0.36;
const PLANK_GAP = 0.018;
const PIER_SPACING = 4.8;
const STRINGER_OFFSET = FOOTBRIDGE_HALF_WIDTH - 0.2;

type GroundHeight = (x: number, z: number) => number;

function layPlanks(context: StructureContext, bridge: Crossing, from: number, to: number): void {
  const run = to - from;
  const count = context.level === "high" ? Math.ceil(run / PLANK_WIDTH) : 1;

  for (let index = 0; index < count; index += 1) {
    const start = lerp(from, to, index / count);
    const end = lerp(from, to, (index + 1) / count);
    const startHeight = deckHeightAt(bridge, start);
    const endHeight = deckHeightAt(bridge, end);
    const rise = endHeight - startHeight;
    const pitch = Math.atan2(rise, end - start);
    const length = Math.hypot(end - start, rise);
    const width = length - Math.min(PLANK_GAP, length * 0.05);
    const reach = FOOTBRIDGE_HALF_WIDTH + context.random.between(0.12, 0.21);

    context.builder.add(box(width, PLANK_THICKNESS, reach * 2), {
      style: { shade: context.random.between(0.83, 1.08), slot: MaterialSlot.Wood },
      transform: transformOf({
        position: [
          (start + end + Math.sin(pitch) * PLANK_THICKNESS) / 2,
          (startHeight + endHeight - Math.cos(pitch) * PLANK_THICKNESS) / 2,
          context.random.signed() * 0.035,
        ],
        rotation: [0, 0, pitch],
      }),
    });
  }

  for (const side of SIDES) {
    const across = side * STRINGER_OFFSET;
    addLog(
      context,
      [from, deckHeightAt(bridge, from) - 0.28, across],
      [to, deckHeightAt(bridge, to) - 0.28, across],
      0.18,
      { slot: MaterialSlot.Bark }
    );
  }
}

function addPier(context: StructureContext, bridge: Crossing, along: number, heightAt: GroundHeight): void {
  const deck = deckHeightAt(bridge, along);

  for (const side of SIDES) {
    const across = side * FOOTBRIDGE_HALF_WIDTH;
    const point = pointOnCrossing(bridge, along, across);
    const bottom = Math.min(heightAt(point.x, point.z) - 0.28, deck - 0.55);
    addLog(context, [along, bottom, across], [along, deck - 0.25, across], 0.12, { slot: MaterialSlot.Bark });
  }
  addLog(context, [along, deck - 0.48, -1], [along, deck - 0.48, 1], 0.14, { slot: MaterialSlot.Deadwood });
}

export function buildFootbridge(bridge: Crossing, heightAt: GroundHeight, level: StructureLevel): MeshData {
  const builder = new MeshBuilder();
  const context: StructureContext = {
    builder,
    level,
    random: createRandom(Math.floor(bridge.seed * 0x7f_ff_ff_ff)),
  };
  const start = -bridge.startExtension;
  const end = crossingLength(bridge) + bridge.endExtension;
  const bays = Math.max(1, Math.ceil((end - start) / PIER_SPACING));

  for (let index = 0; index < bays; index += 1) {
    const from = lerp(start, end, index / bays);
    const to = lerp(start, end, (index + 1) / bays);

    layPlanks(context, bridge, from, to);

    if (index > 0) {
      addPier(context, bridge, from, heightAt);
    }
  }

  return builder.build();
}
