export const SURFACE_CHANNELS = 4;

export const SurfaceChannel = {
  Fire: 3,
  Scorch: 2,
  Snow: 0,
  Wetness: 1,
} as const;

export const GROUND_CHANNELS = 4;

export const GroundChannel = {
  Crop: 1,
  CropKind: 3,
  Ground: 0,
  Trodden: 2,
} as const;

export interface TerrainData {
  baseTemperature: Float32Array;
  biome: Uint8Array;
  carving: Float32Array;
  coastDistance: Float32Array;
  dryness: Float32Array;
  ground: Uint8Array;
  height: Float32Array;
  moisture: Float32Array;
  riverStrength: Uint8Array;
  variation: Float32Array;
  waterSurface: Float32Array;
  woodland: Float32Array;
}
