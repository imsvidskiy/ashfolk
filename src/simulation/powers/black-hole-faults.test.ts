import { expect, it as test } from "vitest";
import type { BlackHoleEffect } from "../effects.ts";
import { createTestWorld } from "../testing/test-world.ts";
import { BlackHoleFaults } from "./black-hole-faults.ts";

test("preserves every fault height across uneven updates and a rebuilt fault profile", () => {
  const continuous = createTestWorld();
  const batched = createTestWorld();
  const hole: BlackHoleEffect = { durationSeconds: 5, kind: "black-hole", radius: 240, surfaceY: 100, x: 5, z: 5 };
  const faults = new BlackHoleFaults(continuous, hole, false);
  let rebuilt = new BlackHoleFaults(batched, hole, false);

  for (let tick = 0; tick < 50; tick += 1) {
    faults.advance(continuous, 5 - tick / 10, 5 - (tick + 1) / 10, 5);
  }

  rebuilt.advance(batched, 5, 4.74, 5);
  rebuilt.advance(batched, 4.74, 2.16, 5);
  rebuilt = new BlackHoleFaults(batched, hole, false);
  rebuilt.advance(batched, 2.16, 0, 5);

  expect(continuous.heightAt(5, 5)).toBeLessThan(-150);
  expect(batched.terrain.height).toEqual(continuous.terrain.height);
  expect(batched.terrain.baseTemperature).toEqual(continuous.terrain.baseTemperature);
});
