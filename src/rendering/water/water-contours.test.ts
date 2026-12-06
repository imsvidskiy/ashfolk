import { describe, expect, it } from "vitest";
import type { Crossing } from "../../world/crossings.ts";
import { NO_WATER, type River, type Spring } from "../../world/water.ts";
import { createVegetatedMirror } from "../testing/vegetated-mirror.ts";
import { SHORE_CHANNELS, ShoreChannel } from "./shore-field.ts";
import { CONTOUR_SUBCELLS, contourHalfWidth, smoothRiverContour, WaterContours } from "./water-contours.ts";

function createContours() {
  const mirror = createVegetatedMirror({ dimensions: { cellSize: 10, cellsPerSide: 32 } });

  mirror.terrain.waterSurface.fill(NO_WATER);
  mirror.terrain.riverStrength.fill(0);
  mirror.terrain.height.fill(10);

  return { contours: new WaterContours(mirror), mirror };
}

function makeRiver(points: River["points"]): River {
  return { id: 0, points, reachesEdge: false };
}

describe("WaterContours", () => {
  it("rasterizes a diagonal river at sub-cell resolution with steady width and smooth tangent flow", () => {
    const { contours, mirror } = createContours();
    const { grid, terrain } = mirror;
    const river = makeRiver([
      { depth: 1.2, flow: 100, surface: 20, width: 6, x: -80, z: -80 },
      { depth: 1.2, flow: 100, surface: 12, width: 6, x: 80, z: 80 },
    ]);

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      const x = grid.cellCenterX(cell);
      const z = grid.cellCenterZ(cell);
      const distance = Math.abs(x - z) / Math.SQRT2;

      if (distance <= 7.5 && x >= -85 && x <= 85 && z >= -85 && z <= 85) {
        const level = 20 - ((x + 80) / 160) * 8;

        terrain.waterSurface[cell] = level;
        terrain.height[cell] = level - 1.2;
        terrain.riverStrength[cell] = 100;
      }
    }

    contours.rebuildFrom({
      crossings: [],
      heights: terrain.height,
      levels: terrain.waterSurface,
      riverStrength: terrain.riverStrength,
      rivers: [river],
      springs: [],
    });

    expect(contours.contourSize).toBe(grid.cellsPerSide * CONTOUR_SUBCELLS);

    const expectedWidth = contourHalfWidth(6, grid.cellSize) * 2;
    const widths: number[] = [];

    for (let along = -40; along <= 40; along += 2) {
      let wet = 0;

      for (let across = -12; across <= 12; across += 0.25) {
        const x = (along - across) / Math.SQRT2;
        const z = (along + across) / Math.SQRT2;

        if (contours.reachAtPoint(x, z) > 0) {
          wet += 0.25;
        }
      }

      widths.push(wet);
    }

    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.6);
    expect(widths[0]).toBeCloseTo(expectedWidth, 0);

    const shoreData = new Float32Array(grid.cellCount * SHORE_CHANNELS);
    const centerCell = grid.cellAt(0, 0);

    contours.applyFlow(shoreData);

    const flowX = shoreData[centerCell * SHORE_CHANNELS + ShoreChannel.FlowX];
    const flowZ = shoreData[centerCell * SHORE_CHANNELS + ShoreChannel.FlowZ];

    expect(flowX).toBeGreaterThan(0.01);
    expect(flowZ).toBeCloseTo(flowX, 4);

    contours.dispose();
  });

  it("smoothly fillets a river leaving a source pond", () => {
    const { contours, mirror } = createContours();
    const { grid, terrain } = mirror;
    const pond: Spring = {
      cells: [],
      directionX: 1,
      directionZ: 0,
      kind: "pond",
      level: 10,
      radius: 30,
      river: 0,
      seed: 0.4,
      x: -40,
      z: 0,
    };
    const river = makeRiver([
      { depth: 1.2, flow: 100, surface: 10, width: 10, x: -18, z: 0 },
      { depth: 1.2, flow: 100, surface: 9.8, width: 10, x: 60, z: 0 },
    ]);

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      const x = grid.cellCenterX(cell);
      const z = grid.cellCenterZ(cell);

      if (Math.hypot(x - pond.x, z - pond.z) <= 32 || (x >= -20 && x <= 60 && Math.abs(z) <= 8)) {
        terrain.waterSurface[cell] = 10;
        terrain.height[cell] = 8.5;
        terrain.riverStrength[cell] = x > -10 ? 100 : 0;
      }
    }

    contours.rebuildFrom({
      crossings: [],
      heights: terrain.height,
      levels: terrain.waterSurface,
      riverStrength: terrain.riverStrength,
      rivers: [river],
      springs: [pond],
    });

    expect(contours.reachAtPoint(-40, 0)).toBeGreaterThan(5);
    expect(contours.reachAtPoint(20, 0)).toBeGreaterThan(4);
    expect(contours.reachAtPoint(-10, 0)).toBeGreaterThan(4);
    expect(contours.unshapedAtPoint(-40, 0)).toBe(0);

    contours.dispose();
  });

  it("smooths sharp interior river bends while pinning endpoints, caves and bridges", () => {
    const cave: Spring = {
      cells: [],
      directionX: 1,
      directionZ: 0,
      kind: "cave",
      level: 10,
      radius: 4,
      river: 0,
      seed: 0.2,
      x: 0,
      z: 0,
    };
    const crossing: Crossing = {
      endDeck: 11,
      endExtension: 1,
      endX: 40,
      endZ: 10,
      id: 0,
      kind: "footbridge",
      seed: 0.5,
      spanDeck: 11.5,
      startDeck: 11,
      startExtension: 1,
      startX: 40,
      startZ: -10,
    };
    const river = makeRiver([
      { depth: 1, flow: 100, surface: 12, width: 8, x: 0, z: 0 },
      { depth: 1, flow: 100, surface: 11.5, width: 8, x: 10, z: 0 },
      { depth: 1, flow: 100, surface: 11, width: 8, x: 40, z: 0 },
      { depth: 1, flow: 100, surface: 10.5, width: 8, x: 80, z: 0 },
      { depth: 1, flow: 100, surface: 10, width: 8, x: 80, z: 30 },
      { depth: 1, flow: 100, surface: 9.5, width: 8, x: 110, z: 30 },
    ]);

    const smoothed = smoothRiverContour(river, {
      crossings: [crossing],
      heights: new Float32Array(0),
      levels: new Float32Array(0),
      riverStrength: new Uint8Array(0),
      rivers: [river],
      springs: [cave],
    });

    expect(smoothed[0]).toMatchObject({ x: 0, z: 0 });
    expect(smoothed[1]).toMatchObject({ x: 10, z: 0 });
    expect(smoothed[2]).toMatchObject({ x: 40, z: 0 });
    expect(smoothed[5]).toMatchObject({ x: 110, z: 30 });

    const bendShift = Math.hypot(smoothed[3].x - 80, smoothed[3].z - 0);

    expect(bendShift).toBeGreaterThan(1);
    expect(bendShift).toBeLessThanOrEqual(4.5001);
  });

  it("clears river contours and updates unshaped water when a region changes locally", () => {
    const { contours, mirror } = createContours();
    const { grid, terrain } = mirror;
    const river = makeRiver([
      { depth: 1.2, flow: 100, surface: 12, width: 8, x: -30, z: 0 },
      { depth: 1.2, flow: 100, surface: 11, width: 8, x: 30, z: 0 },
    ]);

    for (let x = -30; x <= 30; x += 10) {
      const cell = grid.cellAt(x, 0);

      terrain.waterSurface[cell] = 12;
      terrain.height[cell] = 10.5;
      terrain.riverStrength[cell] = 100;
    }

    contours.rebuildFrom({
      crossings: [],
      heights: terrain.height,
      levels: terrain.waterSurface,
      riverStrength: terrain.riverStrength,
      rivers: [river],
      springs: [],
    });

    expect(contours.reachAtPoint(0, 0)).toBeGreaterThan(0);

    terrain.waterSurface.fill(NO_WATER);
    terrain.riverStrength.fill(0);

    const lakeCell = grid.cellAt(100, 100);

    terrain.waterSurface[lakeCell] = 12;

    contours.updateRegion(
      { firstColumn: 0, firstRow: 0, lastColumn: grid.cellsPerSide - 1, lastRow: grid.cellsPerSide - 1 },
      terrain.waterSurface,
      terrain.riverStrength
    );

    expect(contours.reachAtPoint(0, 0)).toBeLessThan(0);
    expect(contours.unshapedAtPoint(grid.cellCenterX(lakeCell), grid.cellCenterZ(lakeCell))).toBe(1);

    contours.dispose();
  });

  it("anchors stale river point surfaces to live water levels and keeps dry banks from floating or climbing", () => {
    const { contours, mirror } = createContours();
    const { grid, terrain } = mirror;
    const river = makeRiver([
      { depth: 1.2, flow: 100, surface: 30, width: 8, x: -40, z: 0 },
      { depth: 1.2, flow: 100, surface: 30, width: 8, x: 40, z: 0 },
    ]);

    for (let x = -40; x <= 40; x += 10) {
      const channelCell = grid.cellAt(x, 0);
      const lowBankCell = grid.cellAt(x, 10);
      const highBankCell = grid.cellAt(x, -10);

      terrain.waterSurface[channelCell] = 24;
      terrain.height[channelCell] = 22.8;
      terrain.riverStrength[channelCell] = 100;
      terrain.height[lowBankCell] = 18;
      terrain.height[highBankCell] = 29;
    }

    contours.rebuildFrom({
      crossings: [],
      heights: terrain.height,
      levels: terrain.waterSurface,
      riverStrength: terrain.riverStrength,
      rivers: [river],
      springs: [],
    });

    const surfaceData = contours.surface.image.data;

    if (!(surfaceData instanceof Float32Array)) {
      throw new Error("Expected Float32Array surface texture data");
    }

    const lowBankSurface = surfaceData[grid.cellAt(0, 10)];
    const highBankSurface = surfaceData[grid.cellAt(0, -10)];

    expect(lowBankSurface).toBeLessThanOrEqual(18.16);
    expect(highBankSurface).toBeLessThanOrEqual(24.56);

    contours.dispose();
  });
});
