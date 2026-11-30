import type { PowerParameters } from "../../content/powers.ts";
import { FULL_TURN } from "../../shared/math.ts";
import type { RandomSource } from "../../shared/random.ts";
import { isDryLand } from "../agents/navigation.ts";
import { SKY_ENTRY_HEIGHT } from "../effects.ts";
import { nudgeBeliefNear } from "../society/beliefs.ts";
import { cellsInArea, scourBasin } from "../world/terrain-editing.ts";
import { SNOW_CAPACITY } from "../world/world-state.ts";
import { shakeLand } from "./earthquakes.ts";
import { explode } from "./explosions.ts";
import { strikeLightning } from "./lightning.ts";
import { APPLIED, type PowerOutcome, type PowerServices, type PowerTarget, percent, refused } from "./power-handler.ts";

const FIRE_BRUSH_STRENGTH = 0.75;
const FIRE_EDGE_FADE = 0.6;
const RAIN_PER_SECOND = 1.2;
const DEFAULT_RAIN_INTENSITY = 0.7;
const SNOW_PER_SECOND = 0.6;
const SNOW_DOUSING = 3;
const DEFAULT_SNOW_INTENSITY = 0.6;
const DELUGE_BASIN_DEPTH = 14;
const DELUGE_SOAK_REACH = 1.35;
const DELUGE_SOAK_STRENGTH = 1.6;
const DEFAULT_DELUGE_STRENGTH = 0.7;
const DELUGE_SPLASH_RING = 6;
const DEFAULT_BLAST_POWER = 0.8;
const METEOR_DISTANCE = 2600;
const METEOR_REFERENCE_CRATER = 140;
const METEOR_POWER = 2.4;
const METEOR_HEADING_SPREAD = 0.45;
const DEFAULT_MAGNITUDE = 0.7;
const DEFAULT_TORNADO_STRENGTH = 0.7;

function strikeDistance(strike: number, scatter: number, random: RandomSource): number {
  if (strike === 0) {
    return 0;
  }

  return random.next() * scatter;
}

function weatherFalloff(distance: number, radius: number): number {
  const relativeDistance = distance / radius;

  return 1 - relativeDistance * relativeDistance;
}

export function firePower(
  target: PowerTarget,
  parameters: PowerParameters<"fire">,
  services: PowerServices
): PowerOutcome {
  const strength = percent(parameters.intensity) * FIRE_BRUSH_STRENGTH;

  for (const { cell, distance } of cellsInArea(services.world, { ...target, radius: parameters.radius })) {
    services.fire.ignite(cell, strength * (1 - (distance / parameters.radius) * FIRE_EDGE_FADE));
  }

  nudgeBeliefNear(services, target.x, target.z, parameters.radius, "flame", 0.35);

  return APPLIED;
}

export function lightningPower(
  target: PowerTarget,
  parameters: PowerParameters<"lightning">,
  services: PowerServices
): PowerOutcome {
  const { random } = services;

  for (let strike = 0; strike < parameters.strikes; strike += 1) {
    const angle = random.next() * FULL_TURN;
    const distance = strikeDistance(strike, parameters.scatter, random);

    strikeLightning(
      {
        ignitionChance: percent(parameters.ignitionChance),
        isNatural: false,
        x: target.x + Math.cos(angle) * distance,
        z: target.z + Math.sin(angle) * distance,
      },
      services
    );
  }

  return APPLIED;
}

export function rainPower(
  target: PowerTarget,
  parameters: PowerParameters<"rain">,
  services: PowerServices
): PowerOutcome {
  const { fire, reactions, rules, volcanoes, world } = services;

  const intensity = percent(parameters.intensity) / DEFAULT_RAIN_INTENSITY;

  const soaking = target.seconds * RAIN_PER_SECOND * intensity * rules.water.rainStrength;

  for (const { cell, distance } of cellsInArea(world, { ...target, radius: parameters.radius })) {
    reactions.stampSoak(cell, soaking * weatherFalloff(distance, parameters.radius));
  }

  reactions.flushExposures(fire, volcanoes);
  nudgeBeliefNear(services, target.x, target.z, parameters.radius, "sky", 0.25);

  return APPLIED;
}

export function delugePower(
  target: PowerTarget,
  parameters: PowerParameters<"deluge">,
  services: PowerServices
): PowerOutcome {
  const { buildings, effects, fire, reactions, volcanoes, world } = services;

  const centerCell = world.grid.cellAt(target.x, target.z);

  if (!world.isOnIsland(centerCell)) {
    return refused("A deluge must fall on the island.");
  }

  const power = percent(parameters.strength) / DEFAULT_DELUGE_STRENGTH;
  const soakRadius = parameters.radius * DELUGE_SOAK_REACH;

  scourBasin(world, { radius: parameters.radius, x: target.x, z: target.z }, DELUGE_BASIN_DEPTH * power);

  for (const { cell, distance } of cellsInArea(world, { radius: soakRadius, x: target.x, z: target.z })) {
    reactions.stampSoak(cell, DELUGE_SOAK_STRENGTH * power * weatherFalloff(distance, soakRadius));
  }

  reactions.flushExposures(fire, volcanoes);
  buildings.blowOut(target.x, target.z, soakRadius);

  const level = world.surfaceAt(target.x, target.z);

  effects.add({ kind: "splash", level, x: target.x, z: target.z });

  for (let spoke = 0; spoke < DELUGE_SPLASH_RING; spoke += 1) {
    const angle = (spoke / DELUGE_SPLASH_RING) * FULL_TURN;
    const x = target.x + Math.cos(angle) * parameters.radius * 0.45;
    const z = target.z + Math.sin(angle) * parameters.radius * 0.45;

    effects.add({ kind: "splash", level: world.surfaceAt(x, z), x, z });
  }

  nudgeBeliefNear(services, target.x, target.z, soakRadius, "sky", 1.8);

  return APPLIED;
}

export function snowPower(
  target: PowerTarget,
  parameters: PowerParameters<"snow">,
  services: PowerServices
): PowerOutcome {
  const { fire, rules, world } = services;

  const intensity = percent(parameters.intensity) / DEFAULT_SNOW_INTENSITY;

  const snowfall = target.seconds * SNOW_PER_SECOND * intensity * rules.water.snowfall;

  for (const { cell, distance } of cellsInArea(world, { ...target, radius: parameters.radius })) {
    if (world.isWater(cell)) {
      continue;
    }

    const falloff = weatherFalloff(distance, parameters.radius);

    world.fields.snow[cell] = Math.min(SNOW_CAPACITY, world.fields.snow[cell] + snowfall * falloff);
    fire.douse(cell, snowfall * SNOW_DOUSING * falloff);
    world.markSurfaceCell(cell);
  }

  return APPLIED;
}

export function explosionPower(
  target: PowerTarget,
  parameters: PowerParameters<"explosion">,
  services: PowerServices
): PowerOutcome {
  explode(
    {
      catastrophe: "explosion",
      hasBurningDebris: parameters.burningDebris,
      power: percent(parameters.power) / DEFAULT_BLAST_POWER,
      radius: parameters.radius,
      x: target.x,
      z: target.z,
    },
    services
  );

  return APPLIED;
}

export function meteorPower(
  target: PowerTarget,
  parameters: PowerParameters<"meteor">,
  services: PowerServices
): PowerOutcome {
  const { environment, random, world } = services;

  const fromWindward =
    Math.atan2(environment.windZ, environment.windX) + Math.PI + random.signed() * METEOR_HEADING_SPREAD;
  const ground = world.surfaceAt(target.x, target.z);

  services.effects.add({
    durationSeconds: parameters.fallTime,
    fromX: target.x + Math.cos(fromWindward) * METEOR_DISTANCE,
    fromY: ground + SKY_ENTRY_HEIGHT,
    fromZ: target.z + Math.sin(fromWindward) * METEOR_DISTANCE,
    kind: "meteor",
    radius: parameters.craterRadius,
    toX: target.x,
    toZ: target.z,
  });
  services.schedule(parameters.fallTime, () => {
    explode(
      {
        catastrophe: "meteor",
        hasBurningDebris: parameters.ignites,
        power: METEOR_POWER * (parameters.craterRadius / METEOR_REFERENCE_CRATER),
        radius: parameters.craterRadius,
        x: target.x,
        z: target.z,
      },
      services
    );
  });

  return APPLIED;
}

export function earthquakePower(
  target: PowerTarget,
  parameters: PowerParameters<"earthquake">,
  services: PowerServices
): PowerOutcome {
  shakeLand(
    {
      magnitude: percent(parameters.magnitude) / DEFAULT_MAGNITUDE,
      radius: parameters.radius,
      x: target.x,
      z: target.z,
    },
    services
  );
  nudgeBeliefNear(services, target.x, target.z, parameters.radius, "stone", 1.6);

  return APPLIED;
}

export function tornadoPower(
  target: PowerTarget,
  parameters: PowerParameters<"tornado">,
  services: PowerServices
): PowerOutcome {
  const { world } = services;

  const cell = world.grid.cellAt(target.x, target.z);

  if (!world.isOnIsland(cell)) {
    return refused("A tornado has to touch down on the island.");
  }

  services.tornadoes.touchDown(
    {
      lifetime: parameters.lifetime,
      radius: parameters.radius,
      strength: percent(parameters.strength) / DEFAULT_TORNADO_STRENGTH,
      x: target.x,
      z: target.z,
    },
    services
  );

  return APPLIED;
}

export function volcanoPower(
  target: PowerTarget,
  parameters: PowerParameters<"volcano">,
  services: PowerServices
): PowerOutcome {
  const { world } = services;

  const cell = world.grid.cellAt(target.x, target.z);

  if (!isDryLand(world, cell)) {
    return refused("A volcano needs dry land.");
  }

  if (services.volcanoes.isCrowding(target.x, target.z, parameters.radius)) {
    return refused("Another volcano is too close.");
  }

  services.volcanoes.rumble(
    { radius: parameters.radius, strength: percent(parameters.strength), x: target.x, z: target.z },
    services
  );
  nudgeBeliefNear(services, target.x, target.z, parameters.radius * 2, "flame", 2.2);

  return APPLIED;
}
