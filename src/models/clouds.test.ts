import { describe, expect, it } from "vitest";
import { buildCloudArchetypes, CLOUD_ARCHETYPE_NAMES, type CloudArchetype } from "./clouds.ts";
import { triangleCount, vertexCount } from "./mesh/mesh-data.ts";
import { meshProblems, openEdgeCount, signedVolume } from "./testing/mesh-checks.ts";

function archetypeNamed(archetypes: readonly CloudArchetype[], name: string): CloudArchetype {
  const found = archetypes.find((archetype) => {
    return archetype.name === name;
  });

  if (found === undefined) {
    throw new Error(`Missing cloud archetype "${name}"`);
  }

  return found;
}

function widthOf(archetype: CloudArchetype): number {
  return archetype.mesh.bounds.maximum[0] - archetype.mesh.bounds.minimum[0];
}

function isInsideAnyLobe(archetype: CloudArchetype, x: number, y: number, z: number): boolean {
  return archetype.lobes.some((lobe) => {
    const ratio = Math.hypot(
      (x - lobe.centerX) / lobe.radiusX,
      (y - lobe.centerY) / lobe.radiusY,
      (z - lobe.centerZ) / lobe.radiusZ
    );

    return ratio < 1;
  });
}

describe("cloud archetypes", () => {
  const archetypes = buildCloudArchetypes();

  it("builds all seven distinct archetypes deterministically", () => {
    expect(
      archetypes.map((archetype) => {
        return archetype.name;
      })
    ).toEqual([...CLOUD_ARCHETYPE_NAMES]);
    expect(buildCloudArchetypes()).toBe(archetypes);
  });

  it("produces watertight outward-wound smooth meshes within sensible triangle budgets", () => {
    for (const archetype of archetypes) {
      const triangles = triangleCount(archetype.mesh);

      expect(meshProblems(archetype.mesh)).toEqual([]);
      expect(openEdgeCount(archetype.mesh)).toBe(0);
      expect(signedVolume(archetype.mesh)).toBeGreaterThan(0);
      expect(archetype.bottomY).toBeCloseTo(0, 4);
      expect(archetype.topY).toBeGreaterThan(0.4);
      expect(triangles).toBeGreaterThanOrEqual(1000);
      expect(triangles).toBeLessThanOrEqual(6000);
    }
  });

  it("encloses every displaced vertex inside its lobe ellipsoids and outer bounding sphere", () => {
    for (const archetype of archetypes) {
      const { positions } = archetype.mesh;
      const [centerX, centerY, centerZ] = archetype.boundingCenter;

      for (let offset = 0; offset < positions.length; offset += 3) {
        const x = positions[offset];
        const y = positions[offset + 1];
        const z = positions[offset + 2];

        expect(isInsideAnyLobe(archetype, x, y, z)).toBe(true);
        expect(Math.hypot(x - centerX, y - centerY, z - centerZ)).toBeLessThan(archetype.boundingRadius);
      }
    }
  });

  it("bakes smooth height fractions and sibling-lobe crevice occlusion per vertex", () => {
    for (const archetype of archetypes) {
      const count = vertexCount(archetype.mesh);

      expect(archetype.heightFraction).toHaveLength(count);
      expect(archetype.occlusion).toHaveLength(count);

      let lowestOcclusion = 1;
      let highestOcclusion = 0;
      let bottomHeightSum = 0;
      let bottomCount = 0;
      let topHeightSum = 0;
      let topCount = 0;

      for (let index = 0; index < count; index += 1) {
        const heightValue = archetype.heightFraction[index];
        const occlusionValue = archetype.occlusion[index];
        const y = archetype.mesh.positions[index * 3 + 1];

        expect(heightValue).toBeGreaterThanOrEqual(0);
        expect(heightValue).toBeLessThanOrEqual(1);
        expect(occlusionValue).toBeGreaterThanOrEqual(0.2);
        expect(occlusionValue).toBeLessThanOrEqual(1);
        expect(archetype.mesh.channels.shade[index]).toBeCloseTo(occlusionValue, 5);

        lowestOcclusion = Math.min(lowestOcclusion, occlusionValue);
        highestOcclusion = Math.max(highestOcclusion, occlusionValue);

        if (y < archetype.topY * 0.2) {
          bottomHeightSum += heightValue;
          bottomCount += 1;
        } else if (y > archetype.topY * 0.8) {
          topHeightSum += heightValue;
          topCount += 1;
        }
      }

      expect(highestOcclusion - lowestOcclusion).toBeGreaterThan(0.45);
      expect(topHeightSum / topCount).toBeGreaterThan(bottomHeightSum / bottomCount + 0.45);
    }
  });

  it("gives each archetype distinct silhouette proportions and separates the drifting pair", () => {
    const cumulus = archetypeNamed(archetypes, "cumulus");
    const congestus = archetypeNamed(archetypes, "congestus");
    const bank = archetypeNamed(archetypes, "bank");
    const puff = archetypeNamed(archetypes, "puff");
    const pair = archetypeNamed(archetypes, "pair");
    const altocumulus = archetypeNamed(archetypes, "altocumulus");
    const thunderhead = archetypeNamed(archetypes, "thunderhead");

    expect(congestus.topY).toBeGreaterThan(cumulus.topY * 1.25);
    expect(thunderhead.topY).toBeGreaterThan(congestus.topY * 1.15);
    expect(widthOf(thunderhead)).toBeGreaterThan(widthOf(congestus) * 1.2);
    expect(thunderhead.isHighLayer).toBe(false);
    expect(thunderhead.thickness).toBe(1);
    expect(bank.lobes.length).toBeGreaterThanOrEqual(14);
    expect(widthOf(bank)).toBeGreaterThan(widthOf(puff) * 1.9);
    expect(altocumulus.isHighLayer).toBe(true);
    expect(altocumulus.topY).toBeLessThan(puff.topY * 0.8);
    expect(cumulus.isHighLayer).toBe(false);
    expect(isInsideAnyLobe(pair, 0.62, 0.25, 0.18)).toBe(false);
  });
});
