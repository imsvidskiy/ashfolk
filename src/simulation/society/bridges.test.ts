import { describe, expect, it } from "vitest";
import { describeTribe } from "../frame-packing.ts";
import { generateSimulation } from "../testing/test-simulation.ts";
import { MORNING, SocietyHarness, settle, THROUGH_MINING, teach } from "../testing/test-society.ts";
import { bridgePlan, nextCrossingId } from "./bridges.ts";
import { completeConstruction, planConstruction } from "./construction.ts";

function carveWideRiver(harness: SocietyHarness, centerX: number, halfWidth: number): void {
  const { grid, terrain } = harness.world;

  for (let cell = 0; cell < grid.cellCount; cell += 1) {
    const x = grid.cellCenterX(cell);
    const z = grid.cellCenterZ(cell);

    if (Math.abs(x - centerX) <= halfWidth && Math.abs(z) < 280 && harness.world.isOnIsland(cell)) {
      terrain.height[cell] = 94;
      terrain.waterSurface[cell] = 99.5;
      terrain.riverStrength[cell] = 140;
    }
  }

  harness.world.water.rivers = [
    {
      id: 1,
      points: Array.from({ length: 40 }, (_, index) => {
        return {
          depth: 5.5,
          flow: 20,
          surface: 99.5,
          width: halfWidth * 2,
          x: centerX,
          z: -300 + index * 16,
        };
      }),
      reachesEdge: true,
    },
  ];
  harness.world.markWaterChanged();
  harness.navigation.rebuild();
}

describe("tribe timber bridges", () => {
  it("plans a bridge on the reachable bank, connects separated land when built and survives water recomputation", () => {
    const harness = new SocietyHarness({ day: MORNING });
    const tribe = settle(harness, 8);

    carveWideRiver(harness, tribe.campX + 60, 12);
    teach(tribe, [...THROUGH_MINING, "copper", "bronze", "forestry"], 3);
    tribe.stock.wood = 80;
    tribe.stock.stone = 30;

    const nearBank = { x: tribe.campX + 36, z: tribe.campZ };
    const farBank = { x: tribe.campX + 90, z: tribe.campZ };

    expect(harness.navigation.walkLength(nearBank, farBank)).toBeGreaterThan(500);

    const planned = bridgePlan(tribe, harness.context, []);

    if (planned === null) {
      throw new Error("Expected bridge plan");
    }

    expect(planned.kind).toBe("bridge");
    expect(Number.isFinite(harness.navigation.walkLength({ x: tribe.campX, z: tribe.campZ }, planned.origin))).toBe(
      true
    );

    for (const kind of [
      "campfire",
      "tent",
      "hut",
      "storehouse",
      "kiln",
      "granary",
      "smelter",
      "totem",
      "longhouse",
      "workshop",
      "palisade",
    ] as const) {
      tribe.postponed[kind] = 100;
    }

    planConstruction(tribe, harness.context);

    const site = harness.buildings.find(tribe.buildings.constructionSiteId);

    expect(site?.kind).toBe("bridge");

    if (site === null) {
      throw new Error("Expected bridge worksite");
    }

    site.progress = 1;
    completeConstruction(tribe, site, harness.context);

    const bridges = harness.world.crossings.filter((crossing) => {
      return crossing.kind === "bridge";
    });

    expect(bridges).toHaveLength(1);
    expect(harness.world.takeCrossingsUpdate()).toHaveLength(harness.world.crossings.length);
    expect(harness.navigation.walkLength(nearBank, farBank)).toBeLessThan(120);

    const summary = describeTribe(tribe, harness.society.membersOf(tribe), {
      buildings: harness.buildings,
      world: harness.world,
    });

    expect(summary.buildings).toContainEqual(expect.objectContaining({ count: 1, kind: "bridge", name: "Bridge" }));
  });

  it("preserves a standing timber bridge across hydrology recomputation", () => {
    const simulation = generateSimulation();
    const [existing] = simulation.world.crossings;

    if (existing === undefined) {
      throw new Error("Expected at least one river crossing on generated island");
    }

    const deck =
      Math.max(
        simulation.world.heightAt(existing.startX, existing.startZ),
        simulation.world.heightAt(existing.endX, existing.endZ)
      ) + 1.2;
    const bridgeId = nextCrossingId(simulation.world);

    simulation.world.crossings = [];
    simulation.world.addCrossing({
      endDeck: deck,
      endX: existing.endX,
      endZ: existing.endZ,
      id: bridgeId,
      kind: "bridge",
      seed: 0.4,
      startDeck: deck,
      startX: existing.startX,
      startZ: existing.startZ,
      tribeId: 1,
    });

    simulation.waterRecomputation.recompute();

    expect(
      simulation.world.crossings.some((crossing) => {
        return crossing.kind === "bridge" && crossing.id === bridgeId && crossing.tribeId === 1;
      })
    ).toBe(true);
  });
});
