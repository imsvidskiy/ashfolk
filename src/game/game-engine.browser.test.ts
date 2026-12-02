import { WebGPURenderer } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import { WorldRenderer } from "../rendering/world-renderer.ts";
import { Simulation } from "../simulation/simulation.ts";
import { createTestGeneratedWorld } from "../simulation/testing/test-world.ts";
import { GameEngine } from "./game-engine.ts";
import { createLocalSession } from "./testing/local-session.ts";

describe("game engine startup", () => {
  it.each(["warm-up", "animation loop"])("releases the world and graphics when %s fails", async (stage) => {
    const { session } = await createLocalSession(new Simulation(createTestGeneratedWorld({})));
    const error = new Error("The renderer could not start");
    const releaseWorld = vi.spyOn(WorldRenderer.prototype, "dispose");
    const releaseGraphics = vi.spyOn(WebGPURenderer.prototype, "dispose");

    const warmUp = vi.spyOn(WorldRenderer.prototype, "warmUp");

    if (stage === "warm-up") {
      warmUp.mockRejectedValueOnce(error);
    } else {
      warmUp.mockResolvedValueOnce(undefined);
      vi.spyOn(WebGPURenderer.prototype, "setAnimationLoop").mockRejectedValueOnce(error);
    }

    await expect(
      GameEngine.start({
        camera: {},
        canvas: document.createElement("canvas"),
        quality: "low",
        session: Promise.resolve(session),
      })
    ).rejects.toBe(error);

    expect(releaseWorld).toHaveBeenCalledOnce();
    expect(releaseGraphics).toHaveBeenCalledOnce();
    expect(session.status.kind).toBe("closed");
  });
});
