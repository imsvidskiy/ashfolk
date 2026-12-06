import { Ray, Vector3 } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { buildCloudArchetypes } from "../../models/clouds.ts";
import { RENDER_QUALITY } from "../render-quality.ts";
import {
  CLOUD_ABSORB_DURATION,
  CLOUD_DRAG_FACTOR,
  CLOUD_FADE_BAND,
  CLOUD_FADE_MARGIN,
  CLOUD_FADE_REACH,
  CLOUD_HIDDEN_SCALE,
  CLOUD_MAX_MERGE_MASS,
  CLOUD_MINIMUM_CLEARANCE,
  CLOUD_PICK_MINIMUM_VISIBILITY,
  CLOUD_RESPAWN_DELAY,
  CLOUD_WRAP_FACTOR,
  CloudDeck,
  type CloudInstanceState,
  cloudCameraVisibility,
  cloudVolumeDistance,
} from "./cloud-deck.ts";

const HALF_SIZE = 3200;
const FAR_CAMERA = new Vector3(0, 4000, 0);

function flatTerrain(height: number): () => number {
  return () => {
    return height;
  };
}

function visibleClouds(deck: CloudDeck): readonly CloudInstanceState[] {
  return deck.clouds.filter((cloud) => {
    return cloud.isVisible;
  });
}

function createDeck(overrides: Partial<ConstructorParameters<typeof CloudDeck>[0]> = {}): CloudDeck {
  return new CloudDeck({
    archetypes: buildCloudArchetypes(),
    baseCount: RENDER_QUALITY.high.cloudCount,
    halfSize: HALF_SIZE,
    heightAt: flatTerrain(250),
    initialCloudCover: 0.15,
    seed: 7,
    shape: "round",
    ...overrides,
  });
}

function rayFromTo(origin: Vector3, target: Vector3): Ray {
  return new Ray(origin.clone(), target.clone().sub(origin).normalize());
}

describe("cloud deck", () => {
  const archetypes = buildCloudArchetypes();

  it("places clouds deterministically per seed and varies across seeds", () => {
    const first = createDeck({ seed: 42 });
    const second = createDeck({ seed: 42 });
    const different = createDeck({ seed: 99 });

    expect(
      first.clouds.map((cloud) => {
        return [cloud.x, cloud.z, cloud.altitude, cloud.archetypeIndex, cloud.yaw];
      })
    ).toEqual(
      second.clouds.map((cloud) => {
        return [cloud.x, cloud.z, cloud.altitude, cloud.archetypeIndex, cloud.yaw];
      })
    );
    expect(first.clouds[0].x).not.toBeCloseTo(different.clouds[0].x, 1);
  });

  it("scales capacity by quality level and island size", () => {
    const low = createDeck({ baseCount: RENDER_QUALITY.low.cloudCount });
    const medium = createDeck({ baseCount: RENDER_QUALITY.medium.cloudCount });
    const high = createDeck({ baseCount: RENDER_QUALITY.high.cloudCount });

    const small = createDeck({ halfSize: 2560 });
    const normal = createDeck({ halfSize: 3200 });
    const large = createDeck({ halfSize: 3840 });

    expect(low.clouds.length).toBeLessThan(medium.clouds.length);
    expect(medium.clouds.length).toBeLessThan(high.clouds.length);
    expect(small.clouds.length).toBeLessThan(normal.clouds.length);
    expect(normal.clouds.length).toBeLessThan(large.clouds.length);
  });

  it("scales visible clouds with weather while keeping scattered clear-day clouds", () => {
    const heat = visibleClouds(createDeck({ initialCloudCover: 0.04 })).length;
    const clear = visibleClouds(createDeck({ initialCloudCover: 0.12 })).length;
    const cloudy = visibleClouds(createDeck({ initialCloudCover: 0.5 })).length;
    const overcast = visibleClouds(createDeck({ initialCloudCover: 0.92 })).length;
    const storm = visibleClouds(createDeck({ initialCloudCover: 1, initialStorm: 1 })).length;

    expect(clear).toBeGreaterThanOrEqual(20);
    expect(heat).toBeLessThan(clear);
    expect(clear).toBeLessThan(cloudy);
    expect(cloudy).toBeLessThan(overcast);
    expect(overcast).toBeLessThanOrEqual(storm);

    const deck = createDeck({ initialCloudCover: 0.12 });

    for (const cloud of deck.clouds) {
      expect(cloud.isVisible).toBe(cloud.scaleFactor > CLOUD_HIDDEN_SCALE);
    }
  });

  it("eases cloud growth smoothly when cloud cover rises", () => {
    const deck = createDeck({ initialCloudCover: 0.12 });
    const initialVisible = visibleClouds(deck).length;

    deck.update({
      cameraPosition: FAR_CAMERA,
      cloudCover: 0.95,
      gameSeconds: 0.05,
      realSeconds: 0.05,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    const partialAverage =
      deck.clouds.reduce((sum, cloud) => {
        return sum + cloud.scaleFactor;
      }, 0) / deck.clouds.length;

    for (let step = 0; step < 120; step += 1) {
      deck.update({
        cameraPosition: FAR_CAMERA,
        cloudCover: 0.95,
        gameSeconds: 0.05,
        realSeconds: 0.05,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    const settledAverage =
      deck.clouds.reduce((sum, cloud) => {
        return sum + cloud.scaleFactor;
      }, 0) / deck.clouds.length;

    expect(visibleClouds(deck).length).toBeGreaterThan(initialVisible);
    expect(settledAverage).toBeGreaterThan(partialAverage);
  });

  it("settles clouds above tall mountain peaks on initial paused load and clears peaks while drifting", () => {
    const peakHeight = 1280;
    const mountainDeck = createDeck({ heightAt: flatTerrain(peakHeight), initialCloudCover: 0.6 });
    const overIsland = mountainDeck.clouds.filter((cloud) => {
      return Math.abs(cloud.x) <= HALF_SIZE && Math.abs(cloud.z) <= HALF_SIZE;
    });

    expect(overIsland.length).toBeGreaterThan(0);

    for (const cloud of overIsland) {
      expect(cloud.drawnY).toBeGreaterThanOrEqual(peakHeight + CLOUD_MINIMUM_CLEARANCE);
    }

    const ridgeDeck = createDeck({
      heightAt: (x) => {
        return x > 200 ? 1300 : 250;
      },
      initialCloudCover: 0.5,
    });

    let minimumRidgeClearance = Number.POSITIVE_INFINITY;

    for (let step = 0; step < 40; step += 1) {
      ridgeDeck.update({
        cameraPosition: FAR_CAMERA,
        cloudCover: 0.5,
        gameSeconds: 0.5,
        realSeconds: 0.5,
        storm: 0,
        windX: 40,
        windZ: 0,
      });

      for (const cloud of ridgeDeck.clouds) {
        if (cloud.x > 600 && cloud.x <= HALF_SIZE && Math.abs(cloud.z) <= HALF_SIZE) {
          minimumRidgeClearance = Math.min(minimumRidgeClearance, cloud.drawnY - 1300);
        }
      }
    }

    expect(minimumRidgeClearance).toBeGreaterThanOrEqual(CLOUD_MINIMUM_CLEARANCE);
  });

  it("floats high altocumulus clouds above the lower cumulus layer on flat terrain", () => {
    const deck = createDeck({ heightAt: flatTerrain(200), initialCloudCover: 1 });
    const lowerAltitudes: number[] = [];
    const highAltitudes: number[] = [];

    for (const cloud of deck.clouds) {
      if (archetypes[cloud.archetypeIndex].isHighLayer) {
        highAltitudes.push(cloud.baseAltitude);
      } else {
        lowerAltitudes.push(cloud.baseAltitude);
      }
    }

    expect(Math.min(...highAltitudes)).toBeGreaterThan(Math.max(...lowerAltitudes));
  });

  it("keeps initial spawns, wrapping, and drag tightly hugged around round and square islands", () => {
    const roundDeck = createDeck({ initialCloudCover: 1, shape: "round" });
    const squareDeck = createDeck({ initialCloudCover: 1, shape: "square" });
    const wrapLimit = HALF_SIZE * CLOUD_WRAP_FACTOR;
    const dragLimit = HALF_SIZE * CLOUD_DRAG_FACTOR;

    for (const cloud of roundDeck.clouds) {
      expect(Math.hypot(cloud.x, cloud.z)).toBeLessThanOrEqual(HALF_SIZE);
    }

    for (const cloud of squareDeck.clouds) {
      expect(Math.max(Math.abs(cloud.x), Math.abs(cloud.z))).toBeLessThanOrEqual(HALF_SIZE);
    }

    let hasVisibleRoundEdge = false;

    for (let step = 0; step < 60; step += 1) {
      roundDeck.update({
        cameraPosition: FAR_CAMERA,
        cloudCover: 0.8,
        gameSeconds: 8,
        realSeconds: 0.05,
        storm: 0,
        windX: 22,
        windZ: 9,
      });

      for (const cloud of roundDeck.clouds) {
        const radius = Math.hypot(cloud.x, cloud.z);

        expect(radius).toBeLessThanOrEqual(wrapLimit + 0.02);

        if (radius > wrapLimit - 2 && cloud.isVisible) {
          hasVisibleRoundEdge = true;
        }
      }
    }

    expect(hasVisibleRoundEdge).toBe(false);

    const [cornerCloud] = roundDeck.clouds;
    const eye = new Vector3(0, cornerCloud.altitude + 2400, 0);

    expect(
      roundDeck.beginDrag(
        cornerCloud.id,
        rayFromTo(eye, new Vector3(cornerCloud.x, cornerCloud.altitude, cornerCloud.z))
      )
    ).toBe(true);
    roundDeck.moveDrag(rayFromTo(eye, new Vector3(HALF_SIZE * 3, cornerCloud.altitude, HALF_SIZE * 3)));

    for (let step = 0; step < 60; step += 1) {
      roundDeck.update({
        cameraPosition: eye,
        cloudCover: 0.8,
        gameSeconds: 0,
        realSeconds: 0.05,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    expect(Math.hypot(cornerCloud.x, cornerCloud.z)).toBeLessThanOrEqual(dragLimit + 0.02);
    roundDeck.cancelDrag();
  });

  it("freezes drift when paused and wraps smoothly with zero edge scale at the sky limit", () => {
    const deck = createDeck({ initialCloudCover: 0.5, shape: "square" });
    const snapshot = deck.clouds.map((cloud) => {
      return [cloud.x, cloud.drawnY, cloud.z];
    });

    deck.update({
      cameraPosition: FAR_CAMERA,
      cloudCover: 0.5,
      gameSeconds: 0,
      realSeconds: 0.1,
      storm: 0,
      windX: 25,
      windZ: -15,
    });

    expect(
      deck.clouds.map((cloud) => {
        return [cloud.x, cloud.drawnY, cloud.z];
      })
    ).toEqual(snapshot);

    const wrapLimit = HALF_SIZE * CLOUD_WRAP_FACTOR;
    const beforeX = deck.clouds[0].x;

    deck.update({
      cameraPosition: FAR_CAMERA,
      cloudCover: 0.5,
      gameSeconds: 10,
      realSeconds: 0.1,
      storm: 0,
      windX: 10,
      windZ: 0,
    });

    expect(deck.clouds[0].x).toBeGreaterThan(beforeX);

    let hasVisibleEdgeCloud = false;

    for (let step = 0; step < 80; step += 1) {
      deck.update({
        cameraPosition: FAR_CAMERA,
        cloudCover: 0.5,
        gameSeconds: 8,
        realSeconds: 0.05,
        storm: 0,
        windX: 20,
        windZ: 5,
      });

      for (const cloud of deck.clouds) {
        expect(Math.abs(cloud.x)).toBeLessThanOrEqual(wrapLimit);
        expect(Math.abs(cloud.z)).toBeLessThanOrEqual(wrapLimit);

        if (Math.max(Math.abs(cloud.x), Math.abs(cloud.z)) > wrapLimit - 2 && cloud.isVisible) {
          hasVisibleEdgeCloud = true;
        }
      }
    }

    expect(hasVisibleEdgeCloud).toBe(false);
  });

  it("computes camera fade zero inside rotated lobes and smoothly one beyond fade reach", () => {
    const bank = archetypes.find((archetype) => {
      return archetype.name === "bank";
    });

    if (bank === undefined) {
      throw new Error("Missing bank archetype");
    }

    const yaw = 1.1;
    const cloud = { drawnY: 800, scaleX: 100, scaleY: 100, scaleZ: 100, x: 400, yaw, z: -300 };
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    const { positions } = bank.mesh;

    for (let offset = 0; offset < positions.length; offset += 27) {
      const localX = positions[offset] * cloud.scaleX;
      const localY = positions[offset + 1] * cloud.scaleY;
      const localZ = positions[offset + 2] * cloud.scaleZ;
      const worldPoint = new Vector3(
        cloud.x + localX * cosine + localZ * sine,
        cloud.drawnY + localY,
        cloud.z + localZ * cosine - localX * sine
      );

      expect(cloudVolumeDistance(worldPoint, cloud, bank)).toBe(0);
      expect(cloudCameraVisibility(worldPoint, cloud, bank)).toBe(0);
    }

    const topY = cloud.drawnY + bank.topY * cloud.scaleY;
    const insideMargin = new Vector3(cloud.x, topY + CLOUD_FADE_MARGIN * 0.4, cloud.z);
    const midBand = new Vector3(cloud.x, topY + CLOUD_FADE_MARGIN + CLOUD_FADE_BAND * 0.65, cloud.z);
    const outsideReach = new Vector3(cloud.x, topY + CLOUD_FADE_REACH + 20, cloud.z);

    expect(cloudCameraVisibility(insideMargin, cloud, bank)).toBe(0);
    expect(cloudCameraVisibility(midBand, cloud, bank)).toBeGreaterThan(0);
    expect(cloudCameraVisibility(midBand, cloud, bank)).toBeLessThan(1);
    expect(cloudCameraVisibility(outsideReach, cloud, bank)).toBe(1);
  });

  it("picks the nearest visible non-faded cloud and skips occluded, behind, faded, and hidden ones", () => {
    const deck = createDeck({ initialCloudCover: 0.15 });
    const [target] = deck.clouds;
    const archetype = archetypes[target.archetypeIndex];
    const center = new Vector3(target.x, target.drawnY + archetype.boundingCenter[1] * target.scaleY, target.z);

    const above = new Vector3(target.x, target.drawnY + 1200, target.z);
    const downward = rayFromTo(above, center);

    deck.update({
      cameraPosition: above,
      cloudCover: 0.15,
      gameSeconds: 0,
      realSeconds: 0.016,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    const hit = deck.pick(downward);

    if (hit === null) {
      throw new Error("Expected downward ray to hit the visible cloud");
    }

    expect(hit.id).toBe(target.id);
    expect(deck.pick(downward, hit.distance - 1)).toBeNull();

    const below = new Vector3(target.x, target.drawnY - 250, target.z);
    const lookingDownFromBelow = new Ray(below, new Vector3(0, -1, 0));

    expect(deck.pick(lookingDownFromBelow)).toBeNull();

    const insideCamera = center.clone();

    deck.update({
      cameraPosition: insideCamera,
      cloudCover: 0.15,
      gameSeconds: 0,
      realSeconds: 0.016,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    expect(deck.clouds[0].cameraVisibility).toBeLessThanOrEqual(CLOUD_PICK_MINIMUM_VISIBILITY);
    expect(deck.pick(downward)?.id).not.toBe(target.id);

    const hidden = deck.clouds.find((cloud) => {
      return !cloud.isVisible;
    });

    if (hidden === undefined) {
      throw new Error("Expected at least one hidden cloud on clear weather");
    }

    const hiddenRay = new Ray(new Vector3(hidden.x, hidden.drawnY + 600, hidden.z), new Vector3(0, -1, 0));

    expect(deck.pick(hiddenRay)?.id).not.toBe(hidden.id);

    const pairCloud = deck.clouds.find((cloud) => {
      return cloud.isVisible && archetypes[cloud.archetypeIndex].name === "pair";
    });

    if (pairCloud === undefined) {
      throw new Error("Expected a visible pair cloud on clear weather");
    }

    const cosine = Math.cos(pairCloud.yaw);
    const sine = Math.sin(pairCloud.yaw);
    const gapLocalX = 0.62 * pairCloud.scaleX;
    const gapLocalZ = 0.18 * pairCloud.scaleZ;
    const gapWorldX = pairCloud.x + gapLocalX * cosine + gapLocalZ * sine;
    const gapWorldZ = pairCloud.z + gapLocalZ * cosine - gapLocalX * sine;
    const gapRay = new Ray(new Vector3(gapWorldX, pairCloud.drawnY + 1000, gapWorldZ), new Vector3(0, -1, 0));

    expect(deck.pick(gapRay)?.id).not.toBe(pairCloud.id);
  });

  it("drags smoothly while paused with offset preserved, sky-limit clamp, fling momentum, and clean cancel", () => {
    const deck = createDeck({ initialCloudCover: 0.15 });
    const [cloud] = deck.clouds;
    const startX = cloud.x;
    const startZ = cloud.z;
    const planeY = cloud.altitude;
    const eye = new Vector3(startX, planeY + 1400, startZ + 800);

    deck.update({
      cameraPosition: eye,
      cloudCover: 0.15,
      gameSeconds: 0,
      realSeconds: 0.016,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    const offsetGrab = new Vector3(startX + 60, planeY, startZ - 40);

    expect(deck.beginDrag(cloud.id, rayFromTo(eye, offsetGrab))).toBe(true);
    expect(deck.heldId).toBe(cloud.id);

    deck.moveDrag(rayFromTo(eye, offsetGrab));
    deck.update({
      cameraPosition: eye,
      cloudCover: 0.15,
      gameSeconds: 0,
      realSeconds: 0.05,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    expect(cloud.x).toBeCloseTo(startX, 3);
    expect(cloud.z).toBeCloseTo(startZ, 3);

    const movedCursor = new Vector3(startX + 460, planeY, startZ - 40);

    deck.moveDrag(rayFromTo(eye, movedCursor));
    deck.update({
      cameraPosition: eye,
      cloudCover: 0.15,
      gameSeconds: 0,
      realSeconds: 0.05,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    expect(cloud.x).toBeGreaterThan(startX + 100);
    expect(cloud.x).toBeLessThan(startX + 400);
    expect(cloud.highlight).toBeGreaterThan(0);

    deck.moveDrag(new Ray(eye, new Vector3(1, 0.005, 0).normalize()));

    const afterHorizontalRay = cloud.x;

    deck.endDrag();
    expect(deck.heldId).toBeNull();
    expect(deck.hasMomentum).toBe(true);

    deck.update({
      cameraPosition: eye,
      cloudCover: 0.15,
      gameSeconds: 0,
      realSeconds: 0.1,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    expect(cloud.x).toBeGreaterThan(afterHorizontalRay);

    for (let step = 0; step < 80; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.15,
        gameSeconds: 0,
        realSeconds: 0.1,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    expect(deck.hasMomentum).toBe(false);

    const dragLimit = HALF_SIZE * CLOUD_DRAG_FACTOR;

    expect(deck.beginDrag(cloud.id, rayFromTo(eye, new Vector3(cloud.x, planeY, cloud.z)))).toBe(true);
    deck.moveDrag(rayFromTo(eye, new Vector3(dragLimit * 4, planeY, 0)));

    for (let step = 0; step < 60; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.15,
        gameSeconds: 0,
        realSeconds: 0.05,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    expect(cloud.x).toBeLessThanOrEqual(dragLimit + 0.01);

    deck.cancelDrag();
    expect(deck.heldId).toBeNull();
    expect(cloud.velocityX).toBe(0);
    expect(cloud.velocityZ).toBe(0);
  });

  it("previews and merges dragged clouds smoothly while paused, keeps drag attached, evolves into thunderhead, and caps mass", () => {
    const deck = createDeck({ initialCloudCover: 0.35, shape: "round" });
    const visible = visibleClouds(deck);
    const host = visible.find((candidate) => {
      return archetypes[candidate.archetypeIndex].name === "puff";
    });

    if (host === undefined) {
      throw new Error("Expected a visible puff cloud");
    }

    const targets = visible
      .filter((candidate) => {
        return candidate.id !== host.id && candidate.scaleFactor > 0.5;
      })
      .sort((first, second) => {
        return Math.hypot(first.x - host.x, first.z - host.z) - Math.hypot(second.x - host.x, second.z - host.z);
      });

    const [firstTarget] = targets;
    const planeY = host.altitude;
    const eye = new Vector3(0, planeY + 2600, 0);
    const initialScaleX = host.scaleX;
    const initialScaleY = host.scaleY;
    const initialThickness = host.thickness;

    deck.update({
      cameraPosition: eye,
      cloudCover: 0.35,
      gameSeconds: 0,
      realSeconds: 0.016,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    expect(deck.beginDrag(host.id, rayFromTo(eye, new Vector3(host.x, planeY, host.z)))).toBe(true);

    const hostRadius = archetypes[host.archetypeIndex].footprintRadius * ((host.scaleX + host.scaleZ) * 0.5) * 0.85;
    const targetRadius =
      archetypes[firstTarget.archetypeIndex].footprintRadius * ((firstTarget.scaleX + firstTarget.scaleZ) * 0.5) * 0.85;
    const deltaX = firstTarget.x - host.x;
    const deltaZ = firstTarget.z - host.z;
    const distance = Math.hypot(deltaX, deltaZ);
    const previewDistance = (hostRadius + targetRadius) * 0.82;
    const approachX = firstTarget.x - (deltaX / distance) * previewDistance;
    const approachZ = firstTarget.z - (deltaZ / distance) * previewDistance;

    expect(distance).toBeGreaterThan(previewDistance);
    deck.moveDrag(rayFromTo(eye, new Vector3(approachX, planeY, approachZ)));

    for (let step = 0; step < 35; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.35,
        gameSeconds: 0,
        realSeconds: 0.03,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    expect(deck.mergePreviewId).toBe(firstTarget.id);
    expect(firstTarget.highlight).toBeGreaterThan(0.2);

    deck.moveDrag(rayFromTo(eye, new Vector3(firstTarget.x, planeY, firstTarget.z)));

    let sawAbsorbing = false;
    let couldGrabAbsorbing = false;

    for (let step = 0; step < 40; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.35,
        gameSeconds: 0,
        realSeconds: 0.025,
        storm: 0,
        windX: 0,
        windZ: 0,
      });

      if (firstTarget.isAbsorbing) {
        sawAbsorbing = true;
        couldGrabAbsorbing =
          couldGrabAbsorbing ||
          deck.beginDrag(firstTarget.id, rayFromTo(eye, new Vector3(firstTarget.x, planeY, firstTarget.z)));
      }
    }

    expect(deck.heldId).toBe(host.id);
    expect(sawAbsorbing).toBe(true);
    expect(couldGrabAbsorbing).toBe(false);
    expect(host.mass).toBeGreaterThanOrEqual(2);
    expect(host.mergeCount).toBeGreaterThanOrEqual(1);
    expect(host.thickness).toBeGreaterThan(initialThickness);

    const absorbSteps = Math.ceil(CLOUD_ABSORB_DURATION / 0.05) + 12;

    for (let step = 0; step < absorbSteps; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.35,
        gameSeconds: 0,
        realSeconds: 0.05,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    expect(firstTarget.isAbsorbing).toBe(false);
    expect(firstTarget.isVisible).toBe(false);
    expect(host.scaleX).toBeGreaterThan(initialScaleX * 1.15);
    expect(host.scaleY).toBeGreaterThan(initialScaleY * 1.18);

    const swallowedRay = new Ray(
      new Vector3(firstTarget.x, firstTarget.drawnY + 600, firstTarget.z),
      new Vector3(0, -1, 0)
    );

    expect(deck.pick(swallowedRay)?.id).not.toBe(firstTarget.id);

    for (const candidate of targets.slice(1, 14)) {
      if (!candidate.isVisible || candidate.isAbsorbing) {
        continue;
      }

      deck.moveDrag(rayFromTo(eye, new Vector3(candidate.x, planeY, candidate.z)));

      for (let step = 0; step < 30; step += 1) {
        deck.update({
          cameraPosition: eye,
          cloudCover: 0.35,
          gameSeconds: 0,
          realSeconds: 0.04,
          storm: 0,
          windX: 0,
          windZ: 0,
        });
      }
    }

    expect(deck.heldId).toBe(host.id);
    expect(host.mass).toBe(CLOUD_MAX_MERGE_MASS);
    expect(archetypes[host.archetypeIndex].name).toBe("thunderhead");
    expect(deck.mergePreviewId).toBeNull();
    deck.endDrag();
  });

  it("merges on gentle drop overlap and respawns absorbed clouds upwind only as game time advances", () => {
    const deck = createDeck({ initialCloudCover: 0.12, shape: "round" });
    const visible = visibleClouds(deck).filter((cloud) => {
      return cloud.scaleFactor > 0.6;
    });
    const [host, ...others] = visible;
    const [guest] = others.sort((first, second) => {
      return Math.hypot(first.x - host.x, first.z - host.z) - Math.hypot(second.x - host.x, second.z - host.z);
    });
    const originalArchetype = guest.archetypeIndex;
    const planeY = host.altitude;
    const eye = new Vector3(0, planeY + 2600, 0);

    expect(deck.beginDrag(host.id, rayFromTo(eye, new Vector3(host.x, planeY, host.z)))).toBe(true);

    const hostRadius = archetypes[host.archetypeIndex].footprintRadius * ((host.scaleX + host.scaleZ) * 0.5) * 0.85;
    const guestRadius = archetypes[guest.archetypeIndex].footprintRadius * ((guest.scaleX + guest.scaleZ) * 0.5) * 0.85;
    const directionX = guest.x - host.x;
    const directionZ = guest.z - host.z;
    const length = Math.hypot(directionX, directionZ);
    const dropGap = (hostRadius + guestRadius) * 0.66;
    const dropX = guest.x - (directionX / length) * dropGap;
    const dropZ = guest.z - (directionZ / length) * dropGap;

    deck.moveDrag(rayFromTo(eye, new Vector3(dropX, planeY, dropZ)));

    for (let step = 0; step < 60; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.12,
        gameSeconds: 0,
        realSeconds: 0.04,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    const beforeDropCount = host.mergeCount;

    expect(guest.isAbsorbing).toBe(false);
    deck.endDrag();
    expect(guest.isAbsorbing).toBe(true);
    expect(host.mergeCount).toBe(beforeDropCount + 1);

    for (let step = 0; step < 30; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.12,
        gameSeconds: 0,
        realSeconds: 0.05,
        storm: 0,
        windX: 15,
        windZ: 0,
      });
    }

    expect(guest.isVisible).toBe(false);

    for (let step = 0; step < 40; step += 1) {
      deck.update({
        cameraPosition: eye,
        cloudCover: 0.12,
        gameSeconds: (CLOUD_RESPAWN_DELAY + 25) / 40,
        realSeconds: 0.05,
        storm: 0,
        windX: 15,
        windZ: 0,
      });
    }

    expect(guest.mass).toBe(1);
    expect(guest.mergeCount).toBe(0);
    expect(guest.archetypeIndex).toBe(originalArchetype);
    expect(guest.isVisible).toBe(true);
    expect(guest.x).toBeLessThan(0);
  });

  it("merges clouds colliding on fling momentum without merging under steady wind drift", () => {
    const driftDeck = createDeck({ initialCloudCover: 0.9, shape: "round" });

    for (let step = 0; step < 50; step += 1) {
      driftDeck.update({
        cameraPosition: FAR_CAMERA,
        cloudCover: 0.9,
        gameSeconds: 4,
        realSeconds: 0.05,
        storm: 0,
        windX: 18,
        windZ: -7,
      });
    }

    for (const cloud of driftDeck.clouds) {
      expect(cloud.mergeCount).toBe(0);
      expect(cloud.mass).toBe(1);
    }

    const flingDeck = createDeck({ initialCloudCover: 0.12, shape: "round" });
    const visible = visibleClouds(flingDeck).filter((cloud) => {
      return cloud.scaleFactor > 0.6;
    });
    const [mover, ...others] = visible;
    const [target] = others.sort((first, second) => {
      return Math.hypot(first.x - mover.x, first.z - mover.z) - Math.hypot(second.x - mover.x, second.z - mover.z);
    });
    const moverRadius = archetypes[mover.archetypeIndex].footprintRadius * ((mover.scaleX + mover.scaleZ) * 0.5) * 0.85;
    const targetRadius =
      archetypes[target.archetypeIndex].footprintRadius * ((target.scaleX + target.scaleZ) * 0.5) * 0.85;
    const combinedRadius = moverRadius + targetRadius;
    const planeY = mover.altitude;
    const eye = new Vector3(0, planeY + 2600, 0);
    const deltaX = target.x - mover.x;
    const deltaZ = target.z - mover.z;
    const distance = Math.hypot(deltaX, deltaZ);
    const unitX = deltaX / distance;
    const unitZ = deltaZ / distance;
    const stageX = target.x - unitX * (combinedRadius * 1.15);
    const stageZ = target.z - unitZ * (combinedRadius * 1.15);

    expect(flingDeck.beginDrag(mover.id, rayFromTo(eye, new Vector3(mover.x, planeY, mover.z)))).toBe(true);
    flingDeck.moveDrag(rayFromTo(eye, new Vector3(stageX, planeY, stageZ)));

    for (let step = 0; step < 50; step += 1) {
      flingDeck.update({
        cameraPosition: eye,
        cloudCover: 0.12,
        gameSeconds: 0,
        realSeconds: 0.04,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    flingDeck.moveDrag(rayFromTo(eye, new Vector3(stageX + unitX * 620, planeY, stageZ + unitZ * 620)));

    for (let step = 0; step < 3; step += 1) {
      flingDeck.update({
        cameraPosition: eye,
        cloudCover: 0.12,
        gameSeconds: 0,
        realSeconds: 0.008,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    flingDeck.endDrag();

    const mergesAtRelease = flingDeck.clouds.reduce((sum, cloud) => {
      return sum + cloud.mergeCount;
    }, 0);

    for (let step = 0; step < 60; step += 1) {
      flingDeck.update({
        cameraPosition: eye,
        cloudCover: 0.12,
        gameSeconds: 0,
        realSeconds: 0.04,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    const mergesAfterFling = flingDeck.clouds.reduce((sum, cloud) => {
      return sum + cloud.mergeCount;
    }, 0);

    expect(mergesAtRelease).toBe(0);
    expect(mergesAfterFling).toBeGreaterThan(0);
  });

  it("snaps angled drag rays onto cross-altitude clouds so perspective parallax never misses a merge", () => {
    const deck = createDeck({ initialCloudCover: 0.4, shape: "round" });
    const visible = visibleClouds(deck).filter((cloud) => {
      return cloud.scaleFactor > 0.6;
    });
    const highCloud = visible.find((cloud) => {
      return archetypes[cloud.archetypeIndex].isHighLayer;
    });
    const lowCloud = visible.find((cloud) => {
      return !archetypes[cloud.archetypeIndex].isHighLayer && cloud.id !== highCloud?.id;
    });

    if (highCloud === undefined || lowCloud === undefined) {
      throw new Error("Expected both a high-layer and a lower-layer visible cloud");
    }

    const lowArchetype = archetypes[lowCloud.archetypeIndex];
    const lowCenter = new Vector3(
      lowCloud.x,
      lowCloud.drawnY + lowArchetype.boundingCenter[1] * lowCloud.scaleY,
      lowCloud.z
    );
    const angledEye = new Vector3(lowCloud.x + 1400, highCloud.altitude + 900, lowCloud.z + 1400);

    deck.update({
      cameraPosition: angledEye,
      cloudCover: 0.4,
      gameSeconds: 0,
      realSeconds: 0.016,
      storm: 0,
      windX: 0,
      windZ: 0,
    });

    expect(
      deck.beginDrag(highCloud.id, rayFromTo(angledEye, new Vector3(highCloud.x, highCloud.altitude, highCloud.z)))
    ).toBe(true);
    deck.moveDrag(rayFromTo(angledEye, lowCenter));

    for (let step = 0; step < 50; step += 1) {
      deck.update({
        cameraPosition: angledEye,
        cloudCover: 0.4,
        gameSeconds: 0,
        realSeconds: 0.03,
        storm: 0,
        windX: 0,
        windZ: 0,
      });
    }

    expect(deck.heldId).toBe(highCloud.id);
    expect(highCloud.mass).toBeGreaterThanOrEqual(2);
    expect(lowCloud.isVisible).toBe(false);
    deck.endDrag();
  });
});
