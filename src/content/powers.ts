import { z } from "zod";
import { choiceParameter, type ParameterValueMap, rangeParameter, toggleParameter } from "./parameters.ts";

export type PowerCategory = "elements" | "land" | "life";

type PowerUsage = "brush" | "point";

interface PowerCategoryDefinition {
  id: PowerCategory;
  name: string;
}

export const POWER_CATEGORIES: readonly PowerCategoryDefinition[] = [
  { id: "elements", name: "Elements" },
  { id: "land", name: "Land" },
  { id: "life", name: "Life" },
];

interface PowerDefinition {
  category: PowerCategory;
  description: string;
  name: string;
  parameters: z.ZodObject;
  usage: PowerUsage;
}

export const POWERS = {
  abundance: {
    category: "life",
    description: "Fills bushes with berries and gives the nearest tribe food and faith.",
    name: "Abundance",
    parameters: z.object({
      radius: brushRadius(120, 400),
      strength: strength(60, "How much food appears."),
    }),
    usage: "point",
  },
  "black-hole": {
    category: "elements",
    description:
      "Draws people and wildlife into its core. Forests and settlements fall inward as the land breaks into deep, uneven terraces.",
    name: "Black Hole",
    parameters: z.object({
      duration: lifetime(10, 20),
      radius: rangeParameter(
        {
          defaultValue: 750,
          description: "How far gravity draws in people and wildlife and tears up the land.",
          label: "Gravity Radius",
          maximum: 1400,
          minimum: 240,
          step: 10,
          unit: "meters",
        },
        5
      ),
    }),
    usage: "point",
  },
  deer: {
    category: "life",
    description: "Brings a herd of deer, quick prey for hunters.",
    name: "Deer",
    parameters: z.object({
      herdSize: rangeParameter({
        defaultValue: 5,
        description: "How many animals come.",
        label: "Herd Size",
        maximum: 12,
        minimum: 2,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
  earthquake: {
    category: "elements",
    description: "Shakes the land. Trees fall, huts break, people and animals panic.",
    name: "Earthquake",
    parameters: z.object({
      magnitude: strength(70, "How hard the ground shakes."),
      radius: brushRadius(280, 900),
    }),
    usage: "point",
  },
  explosion: {
    category: "elements",
    description: "Blasts a crater and throws burning debris around it.",
    name: "Explosion",
    parameters: z.object({
      burningDebris: toggleParameter({
        defaultValue: true,
        description: "Debris sets the surroundings on fire.",
        label: "Burning Debris",
      }),
      power: strength(80, "How deep the crater is and how far the blast reaches."),
      radius: brushRadius(45, 160),
    }),
    usage: "point",
  },
  fire: {
    category: "elements",
    description: "Sets fire to what can burn. Dry grass catches at once, wet or snowy ground does not.",
    name: "Fire",
    parameters: z.object({
      intensity: strength(60, "How hot the new fire burns."),
      radius: brushRadius(25, 150),
    }),
    usage: "brush",
  },
  flatten: {
    category: "land",
    description: "Levels the land to the height where the stroke began.",
    name: "Flatten",
    parameters: z.object({
      radius: brushRadius(60, 300),
      strength: strength(60, "How quickly the ground levels out."),
    }),
    usage: "brush",
  },
  forest: {
    category: "land",
    description: "Plants trees, by default the species that suit the climate.",
    name: "Forest",
    parameters: z.object({
      density: strength(50, "How many trees grow per stroke."),
      radius: brushRadius(60, 300),
      species: choiceParameter({
        defaultValue: "climate",
        description: "Which trees to plant.",
        label: "Species",
        options: [
          { label: "Suits the Climate", value: "climate" },
          { label: "Spruce", value: "spruce" },
          { label: "Pine", value: "pine" },
          { label: "Oak", value: "oak" },
          { label: "Birch", value: "birch" },
          { label: "Maple", value: "maple" },
          { label: "Willow", value: "willow" },
          { label: "Alder", value: "alder" },
          { label: "Poplar", value: "poplar" },
          { label: "Acacia", value: "acacia" },
          { label: "Palm", value: "palm" },
          { label: "Berry Bushes", value: "bush" },
        ],
      }),
    }),
    usage: "brush",
  },
  hare: {
    category: "life",
    description: "Brings a few hares. They breed fast and dart away at any threat.",
    name: "Hares",
    parameters: z.object({
      herdSize: rangeParameter({
        defaultValue: 3,
        description: "How many hares come.",
        label: "Group Size",
        maximum: 7,
        minimum: 1,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
  healing: {
    category: "life",
    description: "Heals, feeds and warms everyone in the circle.",
    name: "Healing",
    parameters: z.object({
      radius: brushRadius(60, 200),
    }),
    usage: "point",
  },
  ibex: {
    category: "life",
    description: "Brings a herd of ibex. They keep to rocky heights and flee uphill.",
    name: "Ibex",
    parameters: z.object({
      herdSize: rangeParameter({
        defaultValue: 5,
        description: "How many animals come.",
        label: "Herd Size",
        maximum: 9,
        minimum: 2,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
  inspiration: {
    category: "life",
    description: "Brings the nearest tribe's next discovery sooner.",
    name: "Inspiration",
    parameters: z.object({
      strength: strength(50, "How much of the next discovery comes at once."),
    }),
    usage: "point",
  },
  lightning: {
    category: "elements",
    description: "Strikes from a clear sky. Sets trees alight and teaches nearby tribes fire.",
    name: "Lightning",
    parameters: z.object({
      ignitionChance: strength(90, "Chance that a strike starts a fire."),
      scatter: rangeParameter({
        defaultValue: 30,
        description: "How far apart the bolts land.",
        label: "Scatter",
        maximum: 400,
        minimum: 0,
        step: 5,
        unit: "meters",
      }),
      strikes: rangeParameter({
        defaultValue: 1,
        description: "How many bolts fall per click.",
        label: "Strikes",
        maximum: 8,
        minimum: 1,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
  "lightning-storm": {
    category: "elements",
    description: "Calls down a rolling series of bolts across the selected area.",
    name: "Lightning Storm",
    parameters: z.object({
      count: groupCount("Bolts", 5, 8),
      radius: brushRadius(140, 400),
    }),
    usage: "point",
  },
  lower: {
    category: "land",
    description: "Digs the land down. Rain fills a basin dug in a valley.",
    name: "Lower Land",
    parameters: z.object({
      radius: brushRadius(70, 300),
      strength: strength(60, "How fast the ground sinks."),
    }),
    usage: "brush",
  },
  mammoth: {
    category: "life",
    description: "Brings a herd of mammoths. They love the cold and feed a tribe for days.",
    name: "Mammoths",
    parameters: z.object({
      herdSize: rangeParameter({
        defaultValue: 3,
        description: "How many animals come.",
        label: "Herd Size",
        maximum: 7,
        minimum: 2,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
  meteor: {
    category: "elements",
    description: "Drops a meteor that leaves a huge burning crater.",
    name: "Meteor",
    parameters: z.object({
      craterRadius: rangeParameter({
        defaultValue: 140,
        description: "How wide the crater is.",
        label: "Crater",
        maximum: 320,
        minimum: 40,
        step: 10,
        unit: "meters",
      }),
      fallTime: rangeParameter({
        defaultValue: 1,
        description: "How long the meteor falls.",
        label: "Fall Time",
        maximum: 6,
        minimum: 0.5,
        step: 0.5,
        unit: "seconds",
      }),
      ignites: toggleParameter({ defaultValue: true, description: "The impact starts fires.", label: "Starts Fires" }),
    }),
    usage: "point",
  },
  "meteor-shower": {
    category: "elements",
    description: "Drops a train of smaller meteors, each leaving a burning crater.",
    name: "Meteor Shower",
    parameters: z.object({
      count: groupCount("Meteors", 5, 8),
      radius: brushRadius(220, 480),
    }),
    usage: "point",
  },
  nuclear: {
    category: "elements",
    description:
      "Drops a bomb on the chosen spot. On impact, a shockwave spreads from the crater and a mushroom cloud rises.",
    name: "Nuclear Bomb",
    parameters: z.object({
      radius: brushRadius(160, 300),
    }),
    usage: "point",
  },
  paint: {
    category: "land",
    description: "Changes the ground: meadow, dry grass, forest floor, sand, rock, snow, swamp or bare earth.",
    name: "Paint Ground",
    parameters: z.object({
      material: choiceParameter({
        defaultValue: "meadow",
        description: "Which ground to paint.",
        label: "Ground",
        options: [
          { label: "Meadow", value: "meadow" },
          { label: "Dry Grass", value: "steppe" },
          { label: "Forest Floor", value: "forest" },
          { label: "Sand", value: "sand" },
          { label: "Rock", value: "rock" },
          { label: "Snow", value: "snow" },
          { label: "Swamp", value: "swamp" },
          { label: "Bare Earth", value: "dirt" },
        ],
      }),
      radius: brushRadius(50, 250),
    }),
    usage: "brush",
  },
  rain: {
    category: "elements",
    description: "Brings a local downpour. It puts out fires and soaks the ground.",
    name: "Rain",
    parameters: z.object({
      intensity: strength(70, "How heavily it rains."),
      radius: brushRadius(110, 400),
    }),
    usage: "brush",
  },
  raise: {
    category: "land",
    description: "Lifts the land. Rivers and lakes find a new way.",
    name: "Raise Land",
    parameters: z.object({
      radius: brushRadius(70, 300),
      strength: strength(60, "How fast the ground rises."),
    }),
    usage: "brush",
  },
  smooth: {
    category: "land",
    description: "Softens steep slopes and sharp ridges.",
    name: "Smooth",
    parameters: z.object({
      radius: brushRadius(60, 300),
      strength: strength(60, "How strongly the shape relaxes."),
    }),
    usage: "brush",
  },
  snow: {
    category: "elements",
    description: "Covers the ground with snow. It melts where it is warm.",
    name: "Snow",
    parameters: z.object({
      intensity: strength(60, "How quickly snow piles up."),
      radius: brushRadius(110, 400),
    }),
    usage: "brush",
  },
  tornado: {
    category: "elements",
    description: "Sends a twister down the wind. It uproots trees, flings people and tears huts apart.",
    name: "Tornado",
    parameters: z.object({
      lifetime: rangeParameter({
        defaultValue: 20,
        description: "How long the twister lasts.",
        label: "Lifetime",
        maximum: 60,
        minimum: 5,
        step: 5,
        unit: "seconds",
      }),
      radius: brushRadius(45, 140),
      strength: strength(70, "How hard the wind tears at the ground."),
    }),
    usage: "point",
  },
  "tornado-swarm": {
    category: "elements",
    description: "Sets several funnels down across the island. Each follows its own path in the wind.",
    name: "Tornado Swarm",
    parameters: z.object({
      count: groupCount("Funnels", 3, 5),
      duration: lifetime(15, 40),
      radius: brushRadius(160, 360),
    }),
    usage: "point",
  },
  tribe: {
    category: "life",
    description: "Brings a new tribe that settles near water and food.",
    name: "Tribe",
    parameters: z.object({
      people: rangeParameter({
        defaultValue: 7,
        description: "How many people arrive.",
        label: "People",
        maximum: 16,
        minimum: 3,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
  volcano: {
    category: "elements",
    description: "Raises a fire mountain. Lava burns its way downhill and cools into fertile ash.",
    name: "Volcano",
    parameters: z.object({
      radius: rangeParameter({
        defaultValue: 120,
        description: "How wide the mountain rises.",
        label: "Radius",
        maximum: 260,
        minimum: 60,
        step: 10,
        unit: "meters",
      }),
      strength: strength(60, "How long it erupts and how far the lava runs."),
    }),
    usage: "point",
  },
  wolf: {
    category: "life",
    description: "Brings a wolf pack that roams far and avoids people.",
    name: "Wolves",
    parameters: z.object({
      herdSize: rangeParameter({
        defaultValue: 4,
        description: "How many wolves come.",
        label: "Pack Size",
        maximum: 8,
        minimum: 2,
        step: 1,
        unit: "count",
      }),
    }),
    usage: "point",
  },
} as const satisfies Readonly<Record<string, PowerDefinition>>;

export type PowerId = keyof typeof POWERS;

export type PowerParameters<Id extends PowerId> = z.output<(typeof POWERS)[Id]["parameters"]>;

export const POWER_GROUPS: readonly (readonly PowerId[])[] = [
  ["fire", "lightning", "rain", "snow"],
  ["explosion", "meteor", "earthquake", "volcano", "tornado"],
  ["nuclear", "black-hole"],
  ["raise", "lower", "flatten", "smooth"],
  ["forest", "paint"],
  ["tribe"],
  ["deer", "mammoth", "ibex", "hare", "wolf"],
  ["abundance", "inspiration", "healing"],
];

const POWER_FAMILIES: readonly (readonly [PowerId, PowerId])[] = [
  ["lightning", "lightning-storm"],
  ["meteor", "meteor-shower"],
  ["tornado", "tornado-swarm"],
];

export const POWER_ORDER: readonly PowerId[] = POWER_GROUPS.flat().flatMap((powerId) => {
  const family = powerFamily(powerId);

  return family === undefined ? [powerId] : family;
});

export function powerFamily(powerId: PowerId) {
  return POWER_FAMILIES.find((family) => {
    return family.includes(powerId);
  });
}

function brushRadius(defaultValue: number, maximum: number) {
  return rangeParameter({
    defaultValue,
    description: "How far the power reaches from the cursor.",
    label: "Radius",
    maximum,
    minimum: 5,
    step: 1,
    unit: "meters",
  });
}

function groupCount(label: string, defaultValue: number, maximum: number) {
  return rangeParameter({
    defaultValue,
    description: "How many appear with each cast.",
    label,
    maximum,
    minimum: 2,
    step: 1,
    unit: "count",
  });
}

function lifetime(defaultValue: number, maximum: number) {
  return rangeParameter({
    defaultValue,
    description: "How long the power stays on the island.",
    label: "Lifetime",
    maximum,
    minimum: 5,
    step: 1,
    unit: "seconds",
  });
}

function strength(defaultValue: number, description: string) {
  return rangeParameter({
    defaultValue,
    description,
    label: "Strength",
    maximum: 100,
    minimum: 5,
    step: 5,
    unit: "percent",
  });
}

export function isPowerId(value: string): value is PowerId {
  return Object.hasOwn(POWERS, value);
}

export function powerGroupsInCategory(category: PowerCategory): readonly (readonly PowerId[])[] {
  return POWER_GROUPS.filter((group) => {
    return POWERS[group[0]].category === category;
  });
}

export function powersInCategory(category: PowerCategory): readonly PowerId[] {
  return powerGroupsInCategory(category).flat();
}

type PowerDefinitions = { readonly [Id in PowerId]: { readonly parameters: z.ZodType<PowerParameters<Id>> } };

const POWER_DEFINITIONS: PowerDefinitions = POWERS;

export function defaultPowerParameters(powerId: PowerId): ParameterValueMap {
  return POWERS[powerId].parameters.parse({});
}

export function parsePowerParameters<Id extends PowerId>(powerId: Id, values: unknown): PowerParameters<Id> | null {
  const schema: z.ZodType<PowerParameters<Id>> = POWER_DEFINITIONS[powerId].parameters;

  const result = schema.safeParse(values);

  if (!result.success) {
    console.warn(`Ignoring invalid parameters for ${powerId}`, result.error.issues);

    return null;
  }

  return result.data;
}

export function readPowerParameters(powerId: PowerId, values: unknown): ParameterValueMap {
  const parsed = parsePowerParameters(powerId, values);

  if (parsed === null) {
    return defaultPowerParameters(powerId);
  }

  return parsed;
}
