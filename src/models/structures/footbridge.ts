import { lerp } from "../../shared/math.ts";
import { createRandom } from "../../shared/random.ts";
import {
  crossingLength,
  deckHeightAt,
  FOOTBRIDGE_HALF_WIDTH,
  type Footbridge,
  footbridgeRampLength,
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
const HANDRAIL_HEIGHT = 0.9;

type GroundHeight = (x: number, z: number) => number;

function layPlanks(context: StructureContext, bridge: Footbridge, from: number, to: number): void {
  const run = to - from;
  const rise = deckHeightAt(bridge, to) - deckHeightAt(bridge, from);
  const pitch = Math.atan2(rise, run);
  const count = context.level === "high" ? Math.ceil(run / PLANK_WIDTH) : 1;
  const pitchWidth = Math.hypot(run, rise) / count;
  const width = pitchWidth - Math.min(PLANK_GAP, pitchWidth * 0.05);

  for (let index = 0; index < count; index += 1) {
    const along = lerp(from, to, (index + 0.5) / count);
    const reach = FOOTBRIDGE_HALF_WIDTH + context.random.between(0.12, 0.21);
    const top = deckHeightAt(bridge, along);

    context.builder.add(box(width, PLANK_THICKNESS, reach * 2), {
      style: { shade: context.random.between(0.83, 1.08), slot: MaterialSlot.Wood },
      transform: transformOf({
        position: [
          along + (Math.sin(pitch) * PLANK_THICKNESS) / 2,
          top - (Math.cos(pitch) * PLANK_THICKNESS) / 2,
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

function addPier(context: StructureContext, bridge: Footbridge, along: number, heightAt: GroundHeight): void {
  const deck = deckHeightAt(bridge, along);

  for (const side of SIDES) {
    const across = side * FOOTBRIDGE_HALF_WIDTH;
    const point = pointOnCrossing(bridge, along, across);
    const bottom = Math.min(heightAt(point.x, point.z) - 0.28, deck - 0.55);
    const top = side === 1 ? deck + HANDRAIL_HEIGHT + 0.12 : deck - 0.25;
    addLog(context, [along, bottom, across], [along, top, across], 0.12, { slot: MaterialSlot.Bark });
  }
  addLog(context, [along, deck - 0.48, -1], [along, deck - 0.48, 1], 0.14, { slot: MaterialSlot.Deadwood });
}

export function buildFootbridge(bridge: Footbridge, heightAt: GroundHeight, level: StructureLevel): MeshData {
  const builder = new MeshBuilder();
  const context: StructureContext = {
    builder,
    level,
    random: createRandom(Math.floor(bridge.seed * 0x7f_ff_ff_ff)),
  };
  const start = -bridge.startExtension;
  const end = crossingLength(bridge) + bridge.endExtension;
  const ramp = footbridgeRampLength(end - start);
  const firstPier = start + ramp;
  const lastPier = end - ramp;

  layPlanks(context, bridge, start, firstPier);
  layPlanks(context, bridge, firstPier, lastPier);
  layPlanks(context, bridge, lastPier, end);

  const bays = Math.max(1, Math.ceil((lastPier - firstPier) / PIER_SPACING));
  for (let index = 0; index <= bays; index += 1) {
    const along = lerp(firstPier, lastPier, index / bays);
    addPier(context, bridge, along, heightAt);

    if (index > 0) {
      const previous = lerp(firstPier, lastPier, (index - 1) / bays);
      const height = bridge.spanDeck + HANDRAIL_HEIGHT;
      addLog(context, [previous, height, FOOTBRIDGE_HALF_WIDTH], [along, height, FOOTBRIDGE_HALF_WIDTH], 0.075, {
        slot: MaterialSlot.Deadwood,
      });
    }
  }

  return builder.build();
}
