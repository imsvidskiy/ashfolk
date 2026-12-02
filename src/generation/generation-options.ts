import type { IslandShapeKind } from "../world/island-shape.ts";
import { DEFAULT_GRID_DIMENSIONS, type GridDimensions } from "../world/world-grid.ts";

export const BRIDGE_BANK_CLEARANCE = 32;

export type GenerationStage = "climate" | "erosion" | "relief" | "vegetation" | "water";

export interface IslandSketch {
  cellSize: number;
  cellsPerSide: number;
  coastDistance: Float32Array;
  ground: Uint8Array | null;
  height: Float32Array;
  waterSurface: Float32Array | null;
}

export interface GenerationProgress {
  island: IslandSketch | null;
  stage: GenerationStage;
}

export interface GenerationOptions {
  bridgeBankClearance?: number | undefined;
  dimensions: GridDimensions;
  erosionStrength: number;
  shape: IslandShapeKind;
  shrubDensity?: number | undefined;
  slopeRounding?: number | undefined;
}

export const DEFAULT_GENERATION_OPTIONS: GenerationOptions = {
  bridgeBankClearance: BRIDGE_BANK_CLEARANCE,
  dimensions: DEFAULT_GRID_DIMENSIONS,
  erosionStrength: 1,
  shape: "round",
  shrubDensity: 0.6,
  slopeRounding: 0.82,
};

export interface WorldRequest {
  options: GenerationOptions;
  seed: number;
}
