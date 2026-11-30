import { Mesh } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { WorldMirror } from "../../game/world-mirror.ts";
import { Simulation } from "../../simulation/simulation.ts";
import { createVegetatedWorld, floodStrip, fordAcross } from "../../simulation/testing/test-world.ts";
import type { Crossing } from "../../world/crossings.ts";
import { TerrainTextures } from "../terrain/terrain-textures.ts";
import { cameraAbove } from "../testing/camera-above.ts";
import { drawnInstances } from "../testing/drawn-meshes.ts";
import { CrossingView } from "./crossing-view.ts";

const GROUND = 100;
const RIVER_HALF_WIDTH = 20;
const RIVER_DEPTH = 1.5;

const LOG: Crossing = {
  endDeck: 101.2,
  endX: 25,
  endZ: 10,
  id: 0,
  kind: "log",
  seed: 0.3,
  startDeck: 101.2,
  startX: -25,
  startZ: 10,
};

interface CrossingScene {
  readonly mirror: WorldMirror;
  readonly view: CrossingView;
}

function createView(crossing: Crossing): CrossingScene {
  const simulation = new Simulation(
    createVegetatedWorld({
      crossings: [crossing],
      dimensions: { cellSize: 10, cellsPerSide: 64 },
      heightAt: () => {
        return GROUND;
      },
    })
  );

  floodStrip(simulation.world, RIVER_HALF_WIDTH, RIVER_DEPTH);

  const mirror = new WorldMirror(simulation.initialWorld(), 0);

  return { mirror, view: new CrossingView(mirror, new TerrainTextures(mirror)) };
}

function drawnLogsFrom({ mirror, view }: CrossingScene, height: number): number {
  const { camera, frustum } = cameraAbove(mirror, 0, 0, height);

  view.update(camera, frustum, 1);

  return drawnInstances(view.group, "crossingPlacement");
}

describe("crossing view", () => {
  it("draws one continuous submerged bed across a ford", () => {
    const ford = createView(fordAcross(-24, 24, 0));

    const beds = ford.view.group.children.filter((child) => {
      return (
        child instanceof Mesh &&
        child.visible &&
        child.geometry.hasAttribute("barWater") &&
        child.geometry.getAttribute("position").count > 0
      );
    });

    expect(beds).toHaveLength(1);
    expect(drawnLogsFrom(ford, 20)).toBe(0);
  });

  it("draws a fallen log up close and culls it beyond the visible range", () => {
    const bridge = createView(LOG);

    expect(drawnLogsFrom(bridge, 20)).toBe(1);
    expect(drawnLogsFrom(bridge, 5000)).toBe(0);
  });
});
