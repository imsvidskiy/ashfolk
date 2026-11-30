import type { EngineHandle } from "../game/engine-handle.ts";
import type { GenerationStage, IslandSketch } from "../generation/generation-options.ts";

export type LoadingStage = GenerationStage | "lighting" | "waking";

export type EngineStatus =
  | { readonly engine: EngineHandle; readonly kind: "ready" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "graphicsLost"; readonly saved: Promise<unknown> }
  | { readonly island: IslandSketch | null; readonly kind: "loading"; readonly stage: LoadingStage }
  | { readonly kind: "stopped"; readonly message: string };

export const WAKING_STATUS: EngineStatus = { island: null, kind: "loading", stage: "waking" };
