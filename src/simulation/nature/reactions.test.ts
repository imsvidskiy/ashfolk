import { describe, expect, it } from "vitest";
import { SWELL_SECONDS } from "../powers/volcanoes.ts";
import { createPowerSimulation } from "../testing/test-powers.ts";
import { centerCell, floodCells } from "../testing/test-world.ts";
import { TICK_SECONDS } from "../tick.ts";

describe("element reactions", () => {
  it("soaking douses fire, washes away snow and wets the soil", () => {
    const simulation = createPowerSimulation();
    const cell = centerCell(simulation.world);

    simulation.fire.ignite(cell, 0.8);
    simulation.world.fields.snow[cell] = 0.9;
    simulation.world.fields.wetness[cell] = 0.1;
    simulation.reactions.stampSoak(cell, 1);
    simulation.reactions.flushExposures(simulation.fire, simulation.volcanoes);

    expect(simulation.world.fields.fire[cell]).toBe(0);
    expect(simulation.world.fields.snow[cell]).toBeLessThan(0.9);
    expect(simulation.world.fields.wetness[cell]).toBeGreaterThan(0.6);
  });

  it("soaking quenches hot volcano lava and raises steam", () => {
    const simulation = createPowerSimulation();

    simulation.usePower("volcano", 0, 0, { duration: 40, radius: 90, strength: 85 });
    simulation.runTicks(Math.ceil((SWELL_SECONDS + 10) / TICK_SECONDS));

    let hotCell = -1;

    simulation.volcanoes.forEachHotCell((cell) => {
      if (hotCell < 0) {
        hotCell = cell;
      }
    });

    expect(hotCell).toBeGreaterThanOrEqual(0);

    const quenched = simulation.volcanoes.quench(hotCell, 0.5);
    const [view] = simulation.volcanoes.views(simulation.services);

    expect(quenched).toBe(true);
    expect(view?.steam.length).toBeGreaterThan(0);
  });

  it("swirling wind blows out ground fire", () => {
    const simulation = createPowerSimulation();
    const cell = centerCell(simulation.world);

    simulation.fire.ignite(cell, 0.45);
    simulation.reactions.stampWind(cell, 0.8, 0.6);
    simulation.reactions.flushExposures(simulation.fire, simulation.volcanoes);

    expect(simulation.world.fields.fire[cell]).toBe(0);
  });

  it("burning ground melts snow on neighboring cells", () => {
    const simulation = createPowerSimulation();
    const { fields, grid } = simulation.world;
    const center = centerCell(simulation.world);
    const neighbor = grid.index(grid.columnOf(center) + 1, grid.rowOf(center));

    simulation.fire.ignite(center, 0.85);
    fields.snow[center] = 0.8;
    fields.snow[neighbor] = 0.8;

    simulation.reactions.updateThermal(1, simulation.fire, simulation.volcanoes);

    expect(fields.snow[center]).toBeLessThan(0.8);
    expect(fields.snow[neighbor]).toBeLessThan(0.8);
  });

  it("hot lava bordering water emits steam along the shore", () => {
    const simulation = createPowerSimulation();
    const { grid } = simulation.world;

    simulation.usePower("volcano", 0, 0, { duration: 40, radius: 90, strength: 85 });
    simulation.runTicks(Math.ceil((SWELL_SECONDS + 10) / TICK_SECONDS));

    let hotCell = -1;

    simulation.volcanoes.forEachHotCell((cell) => {
      if (hotCell < 0) {
        hotCell = cell;
      }
    });

    expect(hotCell).toBeGreaterThanOrEqual(0);

    const waterNeighbor = grid.index(grid.columnOf(hotCell) + 1, grid.rowOf(hotCell));

    floodCells(simulation.world, [waterNeighbor], 2);
    simulation.reactions.updateThermal(0.5, simulation.fire, simulation.volcanoes);

    const [view] = simulation.volcanoes.views(simulation.services);

    expect(view?.steam.length).toBeGreaterThan(0);
  });
});
