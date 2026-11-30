import {
  attribute,
  cameraPosition,
  clamp,
  distance,
  dot,
  Fn,
  float,
  fwidth,
  If,
  ivec2,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  positionWorld,
  pow,
  select,
  smoothstep,
  texture,
  textureLoad,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { Color, MeshPhysicalNodeMaterial, type MeshStandardNodeMaterial, type Node, Vector2 } from "three/webgpu";
import type { WorldGrid } from "../../world/world-grid.ts";
import { mapCoordinatesNode, sampleCellsNode } from "../terrain/height-sampling.ts";
import type { TerrainTextures } from "../terrain/terrain-textures.ts";
import { rainDimples } from "./rain-dimples.ts";
import { BANK_SINK, BANK_STEP, PRESENT_LEVEL } from "./shore-field.ts";
import { rippleAt, surfaceWash } from "./water-paint.ts";

const HIDDEN_DEPTH = 40;
const SHORE_FADE = 0.2;
const SHORE_WOBBLE = 0.32;
const FINE_WOBBLE_NEAR = 500;
const FINE_WOBBLE_FAR = 1500;
const STILL_DEPTH = 9;
const STILL_DEPTH_PER_SLOPE = 3;
const COARSE_LIFT = 0.4;
const COARSE_REACH_MARGIN = 2;
const RIPPLE_NEAR = 200;
const RIPPLE_FAR = 650;
const SHORE_FOAM_DEPTH = 0.45;
const SHORE_FOAM_FAR = 1300;
const SHORE_FOAM_NEAR = 500;
const RAPIDS_START = 0.07;
const SHALLOWS = vec3(0.14, 0.37, 0.31);
const CHANNEL = vec3(0.05, 0.235, 0.255);
const DEEP_WATER = vec3(0.031, 0.127, 0.175);
const FOAM = vec3(0.63, 0.77, 0.69);
const ICE_COLOR = vec3(0.78, 0.86, 0.9);
const THIN_ICE = 0.15;
const SOLID_ICE = 0.5;
const RAIN_ROUGHNESS = 0.76;
const RAIN_SKY_DAMPING = 0.35;
const RAIN_SUN_DAMPING = 0.88;
const FORD_WATER_DEPTH = 0.45;
const FORD_SHALLOWING = 0.92;
const OUTLET_FLOW = 0.02;
const CAVE_DARKNESS = 0.85;
const NO_LOWER_WATER = 1e6;
const BESIDE_OFFSETS = [vec2(1, 0), vec2(-1, 0), vec2(0, 1), vec2(0, -1)];
const DIAGONAL_OFFSETS = [vec2(1, 1), vec2(-1, -1), vec2(1, -1), vec2(-1, 1)];

function shoreWobble(depth: Node<"float">, viewDistance: Node<"float">): Node<"float"> {
  const point = positionWorld.xz;
  const fineWobble = float(1)
    .sub(smoothstep(FINE_WOBBLE_NEAR, FINE_WOBBLE_FAR, viewDistance))
    .mul(0.35);

  const isStill = depth.greaterThan(fwidth(depth).mul(STILL_DEPTH_PER_SLOPE).add(STILL_DEPTH));

  return Fn(() => {
    const wobble = float(0).toVar();

    If(isStill.not(), () => {
      wobble.assign(mx_noise_float(vec3(point.mul(0.09), 3.7)));

      If(fineWobble.greaterThan(0), () => {
        wobble.addAssign(mx_noise_float(vec3(point.mul(0.37), 8.1)).mul(fineWobble));
      });
    });

    return wobble.mul(SHORE_WOBBLE);
  })();
}

function waterPosition(textures: TerrainTextures, grid: WorldGrid): Node<"vec3"> {
  const last = grid.cellsPerSide - 1;
  const cellSize = float(grid.cellSize);
  const halfSize = float(grid.halfSize);

  const step = attribute("patchStep", "float");
  const isCenter = attribute("quadCenter", "float").greaterThan(0.5);
  const cell = clamp(attribute("origin", "vec2").add(attribute("cell", "vec2")), vec2(0, 0), vec2(last, last));

  function levelAt(base: Node<"vec2">, offset: Node<"vec2">): Node<"float"> {
    const level = textureLoad(textures.water, ivec2(clamp(base.add(offset), vec2(0, 0), vec2(last, last)))).x;

    return select(level.greaterThan(PRESENT_LEVEL), level, float(NO_LOWER_WATER));
  }

  function bankAround(base: Node<"vec2">, offsets: readonly Node<"vec2">[]): Node<"float"> {
    const levels = offsets.map((offset) => {
      return levelAt(base, offset);
    });

    const highest = levels.reduce<Node<"float">>((top, level) => {
      return max(top, select(level.lessThan(NO_LOWER_WATER), level, float(-NO_LOWER_WATER)));
    }, float(-NO_LOWER_WATER));
    const lowest = levels.reduce<Node<"float">>((bottom, level) => {
      return min(bottom, level);
    }, float(NO_LOWER_WATER));

    return select(lowest.lessThan(NO_LOWER_WATER), min(highest, lowest.add(BANK_STEP)), float(NO_LOWER_WATER));
  }

  function vertexLevel(vertex: Node<"vec2">): Node<"float"> {
    const ownCell = ivec2(vertex);
    const own = textureLoad(textures.water, ownCell).x;
    const ground = textureLoad(textures.height, ownCell).x;
    const reach = textureLoad(textures.shore, ownCell).w;

    const isCoarse = step.greaterThan(1.5);
    const isCoarseShore = isCoarse.and(reach.lessThanEqual(step.add(COARSE_REACH_MARGIN)));
    const coarseGround = ground.add(COARSE_LIFT);
    const level = ground.sub(HIDDEN_DEPTH).toVar();

    If(own.greaterThan(PRESENT_LEVEL), () => {
      level.assign(select(isCoarse, max(own, coarseGround), own));
    })
      .ElseIf(isCoarseShore, () => {
        level.assign(coarseGround);
      })
      .Else(() => {
        const beside = bankAround(vertex, BESIDE_OFFSETS);
        const nearest = select(beside.lessThan(NO_LOWER_WATER), beside, bankAround(vertex, DIAGONAL_OFFSETS));

        If(nearest.lessThan(NO_LOWER_WATER), () => {
          level.assign(min(nearest, ground.sub(BANK_SINK)));
        });
      });

    return level;
  }

  function cornerOf(column: number, row: number): Node<"vec2"> {
    return clamp(cell.add(vec2(column, row).mul(step)), vec2(0, 0), vec2(last, last));
  }

  return Fn(() => {
    const point = cell.toVar();
    const level = float(0).toVar();

    If(isCenter, () => {
      const [first, right, below, diagonal] = [cornerOf(0, 0), cornerOf(1, 0), cornerOf(0, 1), cornerOf(1, 1)];

      point.assign(first.add(diagonal).mul(0.5));
      level.assign(
        vertexLevel(first).add(vertexLevel(right)).add(vertexLevel(below)).add(vertexLevel(diagonal)).mul(0.25)
      );
    }).Else(() => {
      level.assign(vertexLevel(cell));
    });

    return vec3(point.x.add(0.5).mul(cellSize).sub(halfSize), level, point.y.add(0.5).mul(cellSize).sub(halfSize));
  })();
}

export function createWaterMaterial(
  textures: TerrainTextures,
  grid: WorldGrid,
  look: WaterLook
): MeshStandardNodeMaterial {
  const material = new MeshPhysicalNodeMaterial({ transparent: true });

  material.positionNode = waterPosition(textures, grid);

  const shore = sampleCellsNode(textures.shore, grid, positionWorld.xz);
  const viewDistance = distance(positionWorld, cameraPosition);
  const mapCoordinates = mapCoordinatesNode(grid, positionWorld.xz);
  const viewDirection = normalize(cameraPosition.sub(positionWorld));

  const outlet = textures.caveOutlets.outletAt(positionWorld.xz);
  const flow = mix(shore.yz, outlet.direction.mul(max(length(shore.yz), OUTLET_FLOW)), outlet.share);
  const ice = smoothstep(THIN_ICE, SOLID_ICE, texture(textures.surface, mapCoordinates).r);
  const shoreDepth = mix(shore.x.add(shoreWobble(shore.x, viewDistance)), outlet.depth, outlet.share);

  const isWet = shoreDepth.greaterThan(0);
  const fordBed = textures.fords.marksNode(positionWorld.xz).x;
  const depth = mix(max(shoreDepth, 0), min(max(shoreDepth, 0), FORD_WATER_DEPTH), fordBed.mul(FORD_SHALLOWING));
  const shoreEdge = max(fwidth(shoreDepth), SHORE_FADE);
  const flowSpeed = length(flow);

  const normal = normalize(
    mix(vec3(flow.x, 1, flow.y).add(rainDimples(viewDistance, look.rainfall)), vec3(0, 1, 0), ice)
  );

  material.maskNode =
    textures.outline.coast === null ? isWet : isWet.and(textures.outline.insideNode(positionWorld.xz));
  material.normalNode = transformNormalToView(normal);

  const fresnel = pow(float(1).sub(max(dot(normal, viewDirection), 0)), 4);
  const surface = positionWorld.xz.sub(look.windTravel);
  const wash = surfaceWash(surface);
  const rippleDetail = float(1).sub(smoothstep(RIPPLE_NEAR, RIPPLE_FAR, viewDistance));
  const ripple = rippleAt(surface, flow, flowSpeed, rippleDetail);
  const rapids = smoothstep(RAPIDS_START, 0.3, flowSpeed);
  const shoreFoam = float(1)
    .sub(smoothstep(0, SHORE_FOAM_DEPTH, depth))
    .mul(float(1).sub(smoothstep(SHORE_FOAM_NEAR, SHORE_FOAM_FAR, viewDistance)))
    .mul(wash.mul(0.35).add(0.08));
  const current = smoothstep(0.002, RAPIDS_START, flowSpeed);
  const whiteWater = max(fordBed, rapids);
  const glint = mix(wash.mul(0.16).add(0.08), float(0.47), current);
  const foam = max(shoreFoam, ripple.mul(whiteWater.mul(0.37).add(glint)));

  const channel = mix(SHALLOWS, CHANNEL, smoothstep(0.25, 1.45, depth));
  const body = mix(channel, DEEP_WATER, smoothstep(2, 7, depth)).mul(wash.mul(0.31).add(0.86));
  const sky = mix(look.horizonColor, look.zenithColor, 0.35);
  const caveShade = float(1).sub(outlet.shelter.mul(CAVE_DARKNESS));

  material.colorNode = mix(mix(body, FOAM, foam), ICE_COLOR, ice).mul(caveShade);
  material.emissiveNode = sky
    .mul(fresnel)
    .mul(look.daylight.mul(0.42).add(0.04))
    .mul(float(1).sub(foam))
    .mul(float(1).sub(ice.mul(0.7)))
    .mul(float(1).sub(look.precipitation.mul(RAIN_SKY_DAMPING)))
    .mul(caveShade);
  material.opacityNode = clamp(
    mix(float(0.48), float(0.95), smoothstep(0.1, 1.65, depth))
      .add(foam.mul(0.5))
      .add(fresnel.mul(0.3))
      .add(ice),
    0,
    1
  ).mul(smoothstep(0, shoreEdge, shoreDepth));
  material.roughnessNode = mix(
    mix(mix(float(0.58), float(RAIN_ROUGHNESS), look.precipitation), float(0.8), foam),
    float(0.42),
    ice
  );
  material.specularIntensityNode = float(1).sub(look.precipitation.mul(RAIN_SUN_DAMPING)).mul(0.34).mul(caveShade);

  return material;
}

export class WaterLook {
  readonly daylight = uniform(1);
  readonly horizonColor = uniform(new Color(0xcf_e2_f0));
  readonly precipitation = uniform(0);
  readonly rainfall = uniform(0);
  readonly windTravel = uniform(new Vector2());
  readonly zenithColor = uniform(new Color(0x4c_8c_d6));
}
