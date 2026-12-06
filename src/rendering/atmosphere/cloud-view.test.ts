import { Mesh, MeshStandardNodeMaterial, Vector3 } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { CLOUD_ARCHETYPE_NAMES } from "../../models/clouds.ts";
import { CloudView } from "./cloud-view.ts";
import { skyPaletteAt } from "./sky-palette.ts";

function createView(initialCloudCover: number): CloudView {
  return new CloudView({
    baseCount: 18,
    halfSize: 3200,
    heightAt: () => {
      return 250;
    },
    initialCloudCover,
    initialStorm: 0,
    seed: 7,
    shape: "round",
  });
}

describe("cloud view", () => {
  it("casts shadows without receiving them, skips ink outlines, and keeps dissolved shadows enabled", () => {
    const view = createView(0.5);

    view.update({
      cameraPosition: new Vector3(0, 4000, 0),
      cloudCover: 0.5,
      daylight: 1,
      flash: 0,
      gameSeconds: 0,
      gloom: 0,
      lightDirection: new Vector3(0.3, 0.8, 0.5).normalize(),
      overcast: 0.35,
      palette: skyPaletteAt(0.8, 0.35, 0),
      realSeconds: 0.016,
      storm: 0,
      windX: 4,
      windZ: 2,
    });

    const meshes = view.group.children.filter((child): child is Mesh => {
      return child instanceof Mesh;
    });

    expect(meshes).toHaveLength(CLOUD_ARCHETYPE_NAMES.length);

    for (const mesh of meshes) {
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(false);
      expect(mesh.frustumCulled).toBe(false);
      expect(mesh.material).toBeInstanceOf(MeshStandardNodeMaterial);

      if (!(mesh.material instanceof MeshStandardNodeMaterial)) {
        throw new Error("Expected cloud mesh to use MeshStandardNodeMaterial");
      }

      expect(mesh.material.mrtNode).toBeNull();
      expect(mesh.material.maskNode).not.toBeNull();
      expect(mesh.material.maskShadowNode).not.toBeNull();
    }

    view.dispose();
  });

  it("hides archetype meshes when no clouds of that archetype are active", () => {
    const view = createView(0.04);

    view.update({
      cameraPosition: new Vector3(0, 4000, 0),
      cloudCover: 0.04,
      daylight: 1,
      flash: 0,
      gameSeconds: 0,
      gloom: 0,
      lightDirection: new Vector3(0.3, 0.8, 0.5).normalize(),
      overcast: 0,
      palette: skyPaletteAt(0.8, 0, 0),
      realSeconds: 0,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    const hiddenCount = view.group.children.filter((child) => {
      return !child.visible;
    }).length;
    const shownCount = view.group.children.filter((child) => {
      return child.visible;
    }).length;

    expect(shownCount).toBeGreaterThan(0);
    expect(hiddenCount).toBeGreaterThan(0);

    view.dispose();
  });
});
