import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  distance,
  dot,
  exp2,
  Fn,
  float,
  fwidth,
  If,
  ivec2,
  length,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  select,
  smoothstep,
  texture,
  textureLoad,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { Color, MeshPhysicalNodeMaterial, type MeshStandardNodeMaterial, type Node } from "three/webgpu";
import { PRESENT_LEVEL } from "../../world/shore-depth.ts";
import { POND_SHORE_SLOPE } from "../../world/water.ts";
import type { WorldGrid } from "../../world/world-grid.ts";
import { mapCoordinatesNode, sampleCellsNode } from "../terrain/height-sampling.ts";
import type { TerrainTextures } from "../terrain/terrain-textures.ts";
import { rippleAt } from "./current-ripples.ts";
import { rainDimples } from "./rain-dimples.ts";
import { BANK_STEP } from "./shore-field.ts";
import { shoreSwash } from "./shore-swash.ts";
import { CONTOUR_RANGE, EDGE_CLEARANCE } from "./water-contours.ts";

const HIDDEN_DEPTH = 40;
const SHORE_FADE = 0.2;
const MINIMUM_VIEW_COSINE = 0.08;
const COARSE_LIFT = 0.1;
const COARSE_REACH_MARGIN = 2;
const RIPPLE_NEAR = 200;
const RIPPLE_FAR = 650;
const RAPIDS_START = 0.07;
const SHALLOWS = vec3(0.11, 0.55, 0.46);
const CHANNEL = vec3(0.038, 0.29, 0.32);
const DEEP_WATER = vec3(0.011, 0.058, 0.105);
const SHELF_HALF_DEPTH = 4;
const BASIN_HALF_DEPTH = 23;
const FOAM = vec3(0.63, 0.77, 0.69);
const ICE_COLOR = vec3(0.78, 0.86, 0.9);
const THIN_ICE = 0.15;
const SOLID_ICE = 0.5;
const RAIN_ROUGHNESS = 0.76;
const RAIN_SKY_DAMPING = 0.35;
const RAIN_SUN_DAMPING = 0.88;
const OUTLET_FLOW = 0.02;
const CAVE_DARKNESS = 0.85;
const LAKE_SHARE_EDGE = 0.02;
const LAKE_MOUTH_FILLET = 0.35;
const MAX_CENTER_LIFT = 0.45;
const NO_LOWER_WATER = 1e6;
const BESIDE_OFFSETS = [vec2(1, 0), vec2(-1, 0), vec2(0, 1), vec2(0, -1)];
const DIAGONAL_OFFSETS = [vec2(1, 1), vec2(-1, -1), vec2(1, -1), vec2(-1, 1)];

function smoothMaxNode(first: Node<"float">, second: Node<"float">, radius: number): Node<"float"> {
  const overlap = max(float(radius).sub(abs(first.sub(second))), float(0)).div(radius);

  return max(first, second).add(overlap.mul(overlap).mul(radius * 0.25));
}

function waterPlacement(textures: TerrainTextures, grid: WorldGrid): Node<"vec4"> {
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

  function levelAndDepthAt(vertex: Node<"vec2">): Node<"vec2"> {
    const ownCell = ivec2(vertex);
    const own = textureLoad(textures.water, ownCell).x;
    const ground = textureLoad(textures.height, ownCell).x;
    const shore = textureLoad(textures.shore, ownCell);
    const shaped = textureLoad(textures.waterContours.surface, ownCell).x;

    const isCoarse = step.greaterThan(1.5);
    const isCoarseShore = isCoarse.and(shore.w.lessThanEqual(step.add(COARSE_REACH_MARGIN)));
    const coarseGround = ground.add(COARSE_LIFT);
    const level = ground.sub(HIDDEN_DEPTH).toVar();

    If(own.greaterThan(PRESENT_LEVEL), () => {
      level.assign(select(isCoarse, max(own, coarseGround), own));
    })
      .ElseIf(isCoarseShore, () => {
        level.assign(coarseGround);
      })
      .ElseIf(shaped.greaterThan(PRESENT_LEVEL), () => {
        level.assign(shaped);
      })
      .Else(() => {
        const beside = bankAround(vertex, BESIDE_OFFSETS);
        const nearest = select(beside.lessThan(NO_LOWER_WATER), beside, bankAround(vertex, DIAGONAL_OFFSETS));

        If(nearest.lessThan(NO_LOWER_WATER), () => {
          level.assign(min(nearest, ground.add(shore.x)));
        });
      });

    return vec2(level, level.sub(ground));
  }

  function cornerOf(column: number, row: number): Node<"vec2"> {
    return clamp(cell.add(vec2(column, row).mul(step)), vec2(0, 0), vec2(last, last));
  }

  return Fn(() => {
    const point = cell.toVar();
    const levelAndDepth = vec2(0).toVar();

    If(isCenter, () => {
      const [first, right, below, diagonal] = [cornerOf(0, 0), cornerOf(1, 0), cornerOf(0, 1), cornerOf(1, 1)];

      point.assign(first.add(diagonal).mul(0.5));
      levelAndDepth.assign(
        levelAndDepthAt(first)
          .add(levelAndDepthAt(right))
          .add(levelAndDepthAt(below))
          .add(levelAndDepthAt(diagonal))
          .mul(0.25)
      );

      const centerWorld = point.add(0.5).mul(cellSize).sub(halfSize);
      const isInsideContour = step.lessThanEqual(1.5).and(textures.waterContours.reachAt(centerWorld).greaterThan(0));

      If(isInsideContour.and(levelAndDepth.y.lessThan(EDGE_CLEARANCE)), () => {
        const lift = min(float(EDGE_CLEARANCE).sub(levelAndDepth.y), float(MAX_CENTER_LIFT));

        levelAndDepth.assign(vec2(levelAndDepth.x.add(lift), levelAndDepth.y.add(lift)));
      });
    }).Else(() => {
      levelAndDepth.assign(levelAndDepthAt(cell));
    });

    return vec4(
      point.x.add(0.5).mul(cellSize).sub(halfSize),
      levelAndDepth.x,
      point.y.add(0.5).mul(cellSize).sub(halfSize),
      levelAndDepth.y
    );
  })();
}

export function createWaterMaterial(
  textures: TerrainTextures,
  grid: WorldGrid,
  look: WaterLook
): MeshStandardNodeMaterial {
  const material = new MeshPhysicalNodeMaterial({ transparent: true });

  const placement = waterPlacement(textures, grid);

  material.positionNode = placement.xyz;

  const shore = sampleCellsNode(textures.shore, grid, positionWorld.xz);
  const viewDistance = distance(positionWorld, cameraPosition);
  const mapCoordinates = mapCoordinatesNode(grid, positionWorld.xz);
  const viewDirection = normalize(cameraPosition.sub(positionWorld));

  const outlet = textures.caveOutlets.outletAt(positionWorld.xz);
  const flow = mix(shore.yz, outlet.direction.mul(max(length(shore.yz), OUTLET_FLOW)), outlet.share);
  const ice = smoothstep(THIN_ICE, SOLID_ICE, texture(textures.surface, mapCoordinates).r);
  const contourReach = textures.waterContours.reachAt(positionWorld.xz);
  const contourDepth = contourReach.mul(POND_SHORE_SLOPE);
  const lakeShare = smoothstep(0, LAKE_SHARE_EDGE, textures.waterContours.unshapedAt(positionWorld.xz));
  const bankDepth = select(attribute("patchStep", "float").greaterThan(1), shore.x, varying(placement.w));
  const lakeContact = mix(float(-CONTOUR_RANGE), bankDepth, lakeShare);
  const lakeShade = mix(float(-CONTOUR_RANGE), shore.x, lakeShare);
  const shapedShade = mix(contourDepth, max(max(shore.x, 0), contourDepth.mul(0.5)), smoothstep(1.5, 6, contourReach));
  const baseContact = smoothMaxNode(contourDepth, lakeContact, LAKE_MOUTH_FILLET);
  const baseShore = smoothMaxNode(shapedShade, lakeShade, LAKE_MOUTH_FILLET);
  const contactDepth = mix(baseContact, outlet.depth, outlet.share);
  const shoreDepth = mix(baseShore, outlet.depth, outlet.share);

  const isWet = contactDepth.greaterThan(0);
  const depth = max(shoreDepth, 0);
  const flowSpeed = length(flow);

  const normal = normalize(
    mix(vec3(flow.x, 1, flow.y).add(rainDimples(viewDistance, look.rainfall)), vec3(0, 1, 0), ice)
  );

  material.maskNode =
    textures.outline.coast === null ? isWet : isWet.and(textures.outline.insideNode(positionWorld.xz));
  material.normalNode = transformNormalToView(normal);

  const viewCosine = max(dot(normal, viewDirection), 0);
  const pathCosine = max(viewCosine, MINIMUM_VIEW_COSINE);
  const opticalDepth = depth.div(pathCosine);
  const shoreEdge = max(fwidth(contactDepth), pathCosine.mul(SHORE_FADE));
  const fresnel = pow(viewCosine.oneMinus(), 4);
  const rippleDetail = float(1).sub(smoothstep(RIPPLE_NEAR, RIPPLE_FAR, viewDistance));
  const ripple = rippleAt(positionWorld.xz, flow, flowSpeed, rippleDetail);
  const rapids = smoothstep(RAPIDS_START, 0.3, flowSpeed);
  const current = smoothstep(0.002, RAPIDS_START, flowSpeed);
  const shoreFoam = shoreSwash(
    positionWorld.xz,
    shoreDepth,
    shore.w,
    ice.oneMinus().mul(outlet.share.oneMinus()),
    viewDistance
  );
  const foam = max(shoreFoam, ripple.mul(rapids.mul(0.37).add(0.47)).mul(current));

  const shelfLight = exp2(depth.div(-SHELF_HALF_DEPTH));
  const basinLight = exp2(depth.div(-BASIN_HALF_DEPTH));
  const body = mix(DEEP_WATER, mix(CHANNEL, SHALLOWS, shelfLight), basinLight);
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
    mix(float(0.48), float(0.95), smoothstep(0.1, 1.65, opticalDepth))
      .add(foam.mul(0.5))
      .add(fresnel.mul(0.3))
      .add(ice),
    0,
    1
  ).mul(smoothstep(0, shoreEdge, contactDepth));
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
  readonly zenithColor = uniform(new Color(0x4c_8c_d6));
}
