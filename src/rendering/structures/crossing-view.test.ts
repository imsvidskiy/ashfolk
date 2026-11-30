import { Mesh } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { WorldMirror } from "../../game/world-mirror.ts";
import { Simulation } from "../../simulation/simulation.ts";
import { createVegetatedWorld, floodStrip, footbridgeAcross } from "../../simulation/testing/test-world.ts";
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
  it("draws the deck and piles of a timber footbridge above and below the river", () => {
    const footbridge = createView(footbridgeAcross(-24, 24, 0));

    expect(drawnLogsFrom(footbridge, 20)).toBe(0);
    const meshes = footbridge.view.group.children.filter((child) => {
      return (
        child instanceof Mesh &&
        child.visible &&
        child.castShadow &&
        !child.geometry.hasAttribute("crossingPlacement") &&
        child.geometry.getAttribute("position").count > 0
      );
    });

    expect(meshes).toHaveLength(1);
    const [mesh] = meshes;
    if (!(mesh instanceof Mesh)) {
      throw new Error("Missing timber deck");
    }
    mesh.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox.min.y).toBeLessThan(GROUND);
    expect(mesh.geometry.boundingBox.max.y).toBeGreaterThan(GROUND + RIVER_DEPTH);
    const closeVertices = mesh.geometry.getAttribute("position").count;
    drawnLogsFrom(footbridge, 800);
    expect(mesh.visible).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.geometry.getAttribute("position").count).toBeLessThan(closeVertices);
    drawnLogsFrom(footbridge, 5000);
    expect(mesh.visible).toBe(false);
  });

  it("draws a fallen log up close and culls it beyond the visible range", () => {
    const bridge = createView(LOG);

    expect(drawnLogsFrom(bridge, 20)).toBe(1);
    expect(drawnLogsFrom(bridge, 5000)).toBe(0);
  });
});
