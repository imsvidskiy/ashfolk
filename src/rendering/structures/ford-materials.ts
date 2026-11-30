import { attribute, float, max, mix, positionLocal, positionWorld, smoothstep, vec3 } from "three/tsl";
import { BufferGeometry, Float32BufferAttribute, MeshStandardNodeMaterial } from "three/webgpu";
import type { WorldGrid } from "../../world/world-grid.ts";
import { coarseGroundOffsetNode } from "../terrain/height-sampling.ts";
import type { TerrainTextures } from "../terrain/terrain-textures.ts";
import { fordBedColorNode } from "../water/ford-field.ts";
import type { BarPoint } from "./ford-layout.ts";

export function createBarMaterial(textures: TerrainTextures, grid: WorldGrid): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const grounding = attribute("grounding", "float");
  const waterLevel = attribute("barWater", "float");

  material.positionNode = positionLocal.add(
    vec3(0, coarseGroundOffsetNode(textures, grid, positionLocal.xz).mul(grounding), 0)
  );

  const depth = max(waterLevel.sub(positionWorld.y), 0);
  const bed = fordBedColorNode(positionWorld).mul(mix(float(1), float(0.72), smoothstep(-0.05, 0.3, depth)));

  material.colorNode = mix(bed, bed.mul(vec3(0.5, 0.68, 0.7)), smoothstep(0.1, 3, depth));
  material.roughnessNode = float(0.6);

  return material;
}

export function createBarGeometry(bars: readonly (readonly (readonly BarPoint[])[])[]): BufferGeometry {
  const positions: number[] = [];
  const grounding: number[] = [];
  const waterLevels: number[] = [];
  const indices: number[] = [];

  for (const bar of bars) {
    const columns = bar[0].length;

    for (const [row, points] of bar.entries()) {
      const first = positions.length / 3;

      for (const point of points) {
        positions.push(point.x, point.y, point.z);
        grounding.push(point.grounding);
        waterLevels.push(point.waterLevel);
      }

      if (row === 0) {
        continue;
      }

      for (let column = 0; column < columns - 1; column += 1) {
        const here = first + column;
        const before = here - columns;

        indices.push(before, here, before + 1, before + 1, here, here + 1);
      }
    }
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("grounding", new Float32BufferAttribute(grounding, 1));
  geometry.setAttribute("barWater", new Float32BufferAttribute(waterLevels, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  return geometry;
}
