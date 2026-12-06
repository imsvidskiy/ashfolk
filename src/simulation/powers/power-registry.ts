import type { PowerId, PowerParameters } from "../../content/powers.ts";
import {
  earthquakePower,
  explosionPower,
  firePower,
  lightningPower,
  meteorPower,
  rainPower,
  snowPower,
  tornadoPower,
  volcanoPower,
} from "./element-powers.ts";
import {
  blackHolePower,
  lightningStormPower,
  meteorShowerPower,
  nuclearPower,
  tornadoSwarmPower,
} from "./great-elements.ts";
import { flattenPower, forestPower, lowerPower, paintPower, raisePower, smoothPower } from "./land-powers.ts";
import {
  abundancePower,
  deerPower,
  harePower,
  healingPower,
  ibexPower,
  inspirationPower,
  mammothPower,
  tribePower,
  wolfPower,
} from "./life-powers.ts";
import type { PowerHandler, PowerOutcome, PowerServices, PowerTarget } from "./power-handler.ts";

type PowerHandlers = { readonly [Id in PowerId]: PowerHandler<Id> };

const POWER_HANDLERS: PowerHandlers = {
  abundance: abundancePower,
  "black-hole": blackHolePower,
  deer: deerPower,
  earthquake: earthquakePower,
  explosion: explosionPower,
  fire: firePower,
  flatten: flattenPower,
  forest: forestPower,
  hare: harePower,
  healing: healingPower,
  ibex: ibexPower,
  inspiration: inspirationPower,
  lightning: lightningPower,
  "lightning-storm": lightningStormPower,
  lower: lowerPower,
  mammoth: mammothPower,
  meteor: meteorPower,
  "meteor-shower": meteorShowerPower,
  nuclear: nuclearPower,
  paint: paintPower,
  rain: rainPower,
  raise: raisePower,
  smooth: smoothPower,
  snow: snowPower,
  tornado: tornadoPower,
  "tornado-swarm": tornadoSwarmPower,
  tribe: tribePower,
  volcano: volcanoPower,
  wolf: wolfPower,
};

export function applyPower<Id extends PowerId>(
  powerId: Id,
  parameters: PowerParameters<Id>,
  target: PowerTarget,
  services: PowerServices
): PowerOutcome {
  const handler: PowerHandler<Id> = POWER_HANDLERS[powerId];

  return handler(target, parameters, services);
}
