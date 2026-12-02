import { Mesh } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { WorldMirror } from "../../game/world-mirror.ts";
import { Simulation } from "../../simulation/simulation.ts";
import { createVegetatedWorld, floodStrip, footbridgeAcross } from "../../simulation/testing/test-world.ts";
import { TerrainTextures } from "../terrain/terrain-textures.ts";
import { cameraAbove } from "../testing/camera-above.ts";
import { CrossingView } from "./crossing-view.ts";

const GROUND = 100;
const RIVER_HALF_WIDTH = 20;
const RIVER_DEPTH = 1.5;

function bridgeScene(...locations: number[]) {
  const crossings = locations.map((z, id) => {
    return { ...footbridgeAcross(-24, 24, z), id };
  });
  const simulation = new Simulation(
    createVegetatedWorld({
      crossings,
      dimensions: { cellSize: 10, cellsPerSide: 64 },
      heightAt: () => {
        return GROUND;
      },
    })
  );

  floodStrip(simulation.world, RIVER_HALF_WIDTH, RIVER_DEPTH);

  const mirror = new WorldMirror(simulation.initialWorld(), 0);
  const view = new CrossingView(mirror, new TerrainTextures(mirror));

  return { mirror, view };
}

describe("crossing view", () => {
  it("shows the timber deck and piles up close, simplifies them at a distance and culls them out of range", () => {
    const { mirror, view } = bridgeScene(0);

    function viewFrom(height: number): void {
      const { camera, frustum } = cameraAbove(mirror, 0, 0, height);

      view.update(camera, frustum, 1);
    }

    viewFrom(20);

    expect(view.group.children).toHaveLength(1);
    const [mesh] = view.group.children;
    if (!(mesh instanceof Mesh)) {
      throw new Error("Missing timber deck");
    }

    expect(mesh.visible).toBe(true);
    expect(mesh.castShadow).toBe(true);
    mesh.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox.min.y).toBeLessThan(GROUND);
    expect(mesh.geometry.boundingBox.max.y).toBeCloseTo(mirror.crossings[0].spanDeck);
    const closeVertices = mesh.geometry.getAttribute("position").count;

    viewFrom(800);
    expect(mesh.visible).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.geometry.getAttribute("position").count).toBeLessThan(closeVertices);

    viewFrom(5000);
    expect(mesh.visible).toBe(false);
  });

  it("rebuilds the supports of only the bridge next to a terrain edit", () => {
    const { mirror, view } = bridgeScene(0, 180);
    const [first, second] = view.group.children;

    view.rebuild(mirror.grid.circleBounds(-10, 0, 5));

    expect(view.group.children).toHaveLength(2);
    expect(view.group.children).not.toContain(first);
    expect(view.group.children).toContain(second);
  });
});
