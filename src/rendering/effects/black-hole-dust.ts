import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  modelScale,
  modelViewMatrix,
  mx_noise_float,
  sin,
  smoothstep,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { InstancedBufferAttribute, Mesh, MeshBasicNodeMaterial, type Node, Sphere, Vector3 } from "three/webgpu";
import { FULL_TURN, hashToUnit, lerp } from "../../shared/math.ts";
import { BLACK_HOLE_CORE_SHARE, type BlackHoleEffect } from "../../simulation/effects.ts";
import { writeVec4 } from "../instancing.ts";
import type { IslandOutline } from "../terrain/island-outline.ts";
import { billboardNodes, createQuadGeometry } from "./billboards.ts";
import { BLACK_HOLE_LIFT } from "./black-hole-profile.ts";
import type { EffectSurface } from "./effect-context.ts";

const STREAMS = 7;
const CLOUDS_PER_STREAM = 23;
const GRAINS_PER_STREAM = 64;
const FILAMENTS_PER_STREAM = 12;
const FILAMENT_SEGMENTS = 12;

const END_REACH = BLACK_HOLE_CORE_SHARE * 0.8;
const FIRST_TURN = 0.54;
const LAST_TURN = 3.9;

type DustLayer = "filament" | "dust";

export interface BlackHoleGround {
  readonly outline: Pick<IslandOutline, "isInside">;
  readonly surface: Pick<EffectSurface, "surfaceAt" | "isWaterAt">;
}

function dustMaterial(age: Node<"float">, strength: Node<"float">, afterglow: Node<"float">, layer: DustLayer) {
  const material = new MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
  const route = attribute("dustRoute", "vec4");
  const ground = attribute("dustGround", "vec4");
  const grain = attribute("dustGrain", "vec4");
  const { corner } = billboardNodes();

  const head = fract(age.mul(grain.y).add(grain.x));
  const seed = grain.z;
  const phase =
    layer === "filament" ? head.sub(float(0.5).sub(corner.x).mul(seed.mul(0.14).add(0.16))).saturate() : head;
  const travel = phase.mul(phase.mul(0.65).add(0.35));
  const reach = mix(route.y, END_REACH, travel);
  const angle = route.x.add(travel.mul(travel.mul(LAST_TURN).add(FIRST_TURN)).mul(route.z));
  const radial = vec2(cos(angle), sin(angle));
  const steps = travel.mul(3);
  const land = mix(
    mix(mix(ground.x, ground.y, steps.saturate()), ground.z, steps.sub(1).saturate()),
    0,
    steps.sub(2).saturate()
  );
  const airborne = smoothstep(0.18, 0.9, travel);
  const loft = sin(travel.mul(Math.PI)).mul(route.w);
  const altitude = mix(land, BLACK_HOLE_LIFT, airborne).add(loft).add(0.021);
  const xz = radial.mul(reach.add(afterglow.mul(0.12)));
  const center = vec3(xz.x, mix(altitude, land.add(0.025), afterglow), xz.y);
  const angularSpeed = travel
    .mul(2 * LAST_TURN)
    .add(FIRST_TURN)
    .mul(route.z)
    .mul(reach);
  const tangent = radial.mul(float(END_REACH).sub(route.y)).add(vec2(radial.y.negate(), radial.x).mul(angularSpeed));
  const direction = cameraViewMatrix.mul(vec4(tangent.x, loft.add(0.2).sub(ground.x), tangent.y, 0)).xy;
  const along = direction.div(max(length(direction), 0.001));
  const across = vec2(along.y.negate(), along.x);
  const hot = smoothstep(0.38, 0.9, travel).mul(afterglow.oneMinus());
  const tail = corner.x.add(0.5);
  const isCloud = grain.w;
  const point = varying(vec2(corner.x, corner.y.sub(0.5)).mul(2));

  let offset: Node<"vec2">;
  let mask: Node<"float">;

  if (layer === "filament") {
    const taper = sin(tail.mul(Math.PI)).max(0).sqrt();
    const width = seed
      .mul(0.027)
      .add(0.007)
      .mul(taper)
      .mul(mix(1, 0.46, hot));
    offset = across.mul(corner.y.sub(0.5).mul(width));
    const softEdge = smoothstep(0.12, 1, point.y.abs()).oneMinus();
    const streaks = sin(point.y.mul(12).add(seed.mul(14)).add(point.x.mul(5)))
      .mul(0.18)
      .add(0.82);
    mask = softEdge.mul(streaks).mul(varying(taper));
  } else {
    const size = mix(seed.mul(0.008).add(0.005), seed.mul(0.076).add(0.061), isCloud);
    const stretch = mix(travel.mul(5).add(1.1), travel.mul(1.4).add(1.5), isCloud);
    offset = along
      .mul(corner.x.mul(stretch))
      .add(across.mul(corner.y.sub(0.5)))
      .mul(size);
    const ellipse = dot(point, point);
    const grainMask = smoothstep(0.32, 1, ellipse).oneMinus();
    const sample = vec3(point.mul(vec2(2.4, 1.5)).add(seed.mul(13)), seed.mul(24).add(age.mul(0.25)));
    const billows = mx_noise_float(sample);
    const wisp = smoothstep(-0.42, 0.62, billows.add(point.x.mul(0.15)));
    const cloudMask = smoothstep(0.03, 1, ellipse).oneMinus().mul(wisp.mul(0.84).add(0.16));
    mask = mix(grainMask, cloudMask, varying(isCloud));
  }

  const soil = mix(vec3(0.19, 0.11, 0.065), vec3(0.74, 0.51, 0.3), seed);
  const spray = mix(vec3(0.3, 0.48, 0.5), vec3(0.78, 0.83, 0.76), seed);
  const lifted = mix(soil, spray, ground.w);
  const ember = mix(vec3(1.48, 0.35, 0.065), vec3(1.84, 1.03, 0.36), seed);
  const heat = layer === "filament" ? hot.mul(0.85).add(0.15) : hot;
  const opacity = layer === "filament" ? seed.mul(0.29).add(0.46) : mix(0.98, 0.55, isCloud);
  const fade = smoothstep(0, 0.08, phase)
    .mul(smoothstep(0.91, 0.995, travel).oneMinus())
    .mul(strength);

  material.vertexNode = cameraProjectionMatrix.mul(
    modelViewMatrix.mul(vec4(center, 1)).add(vec4(offset.mul(modelScale.x), 0, 0))
  );
  material.colorNode = varying(mix(lifted, ember, heat));
  material.opacityNode = mask.mul(varying(fade.mul(opacity)));

  return material;
}

function groundAt(
  { outline, surface }: BlackHoleGround,
  effect: BlackHoleEffect,
  heading: number,
  outerReach: number,
  turn: number,
  travel: number,
  fallback: number
): number {
  const angle = heading + travel * (FIRST_TURN + LAST_TURN * travel) * turn;
  const reach = lerp(outerReach, END_REACH, travel) * effect.radius;
  const x = effect.x + Math.cos(angle) * reach;
  const z = effect.z + Math.sin(angle) * reach;

  if (!outline.isInside(x, z)) {
    return fallback;
  }

  return (surface.surfaceAt(x, z) - effect.surfaceY) / effect.radius;
}

export function createBlackHoleDust(
  ground: BlackHoleGround,
  effect: BlackHoleEffect,
  age: Node<"float">,
  strength: Node<"float">,
  afterglow: Node<"float">,
  layer: DustLayer
) {
  const { outline, surface } = ground;
  const geometry = createQuadGeometry(layer === "filament" ? FILAMENT_SEGMENTS : 1);
  const perStream = layer === "filament" ? FILAMENTS_PER_STREAM : CLOUDS_PER_STREAM + GRAINS_PER_STREAM;
  const elements = STREAMS * perStream * 4;
  const routes = new Float32Array(elements);
  const profiles = new Float32Array(elements);
  const grains = new Float32Array(elements);
  const rotation = hashToUnit(effect.x, effect.z) * FULL_TURN;
  let highestGround = 0;
  let count = 0;

  for (let stream = 0; stream < STREAMS; stream += 1) {
    const heading = rotation + ((stream + hashToUnit(stream, 1) * 0.86) * FULL_TURN) / STREAMS;
    const reach = 0.74 + hashToUnit(stream, 2) * 0.26;
    const turn = 0.7 + hashToUnit(stream, 3) * 0.48;

    for (let piece = 0; piece < perStream; piece += 1) {
      const index = stream * (CLOUDS_PER_STREAM + GRAINS_PER_STREAM + FILAMENTS_PER_STREAM) + piece;
      const seed = hashToUnit(index, 4);
      const angle = heading + (hashToUnit(index, 5) - 0.5) * 0.47;
      const radius = reach * (0.71 + hashToUnit(index, 6) * 0.29);
      const x = effect.x + Math.cos(angle) * radius * effect.radius;
      const z = effect.z + Math.sin(angle) * radius * effect.radius;

      if (!outline.isInside(x, z)) {
        continue;
      }

      const bend = turn + (hashToUnit(index, 7) - 0.5) * 0.15;
      const lift = 0.09 + hashToUnit(index, 8) * 0.19;
      const start = (surface.surfaceAt(x, z) - effect.surfaceY) / effect.radius;
      const near = groundAt(ground, effect, angle, radius, bend, 1 / 3, start * (2 / 3));
      const middle = groundAt(ground, effect, angle, radius, bend, 2 / 3, near * 0.5);
      const wet = surface.isWaterAt(x, z);
      const phase = (piece * 0.618_034 + seed * 0.27) % 1;

      highestGround = Math.max(highestGround, Math.abs(start), Math.abs(near), Math.abs(middle));
      writeVec4(routes, count * 4, angle, radius, bend, lift);
      writeVec4(profiles, count * 4, start, near, middle, Number(wet));
      writeVec4(grains, count * 4, phase, 0.29 + hashToUnit(index, 9) * 0.21, seed, Number(piece < CLOUDS_PER_STREAM));
      count += 1;
    }
  }

  geometry.setAttribute("dustRoute", new InstancedBufferAttribute(routes, 4));
  geometry.setAttribute("dustGround", new InstancedBufferAttribute(profiles, 4));
  geometry.setAttribute("dustGrain", new InstancedBufferAttribute(grains, 4));
  geometry.boundingSphere = new Sphere(new Vector3(), Math.hypot(1.25, highestGround + 0.85));
  geometry.instanceCount = count;

  const mesh = new Mesh(geometry, dustMaterial(age, strength, afterglow, layer));

  mesh.position.set(effect.x, effect.surfaceY, effect.z);
  mesh.scale.setScalar(effect.radius);
  mesh.renderOrder = 3;

  return mesh;
}
