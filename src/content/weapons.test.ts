import { describe, expect, it } from "vitest";
import { isBetterMaterial } from "./weapons.ts";

describe("tool materials", () => {
  it("rank metal above wood and never above itself", () => {
    expect(isBetterMaterial("bronze", "wood")).toBe(true);
    expect(isBetterMaterial("wood", "bronze")).toBe(false);
    expect(isBetterMaterial("iron", "iron")).toBe(false);
  });
});
