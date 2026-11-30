export const BELIEF_KINDS = ["earth", "flame", "sky", "stone"] as const;

export type BeliefKind = (typeof BELIEF_KINDS)[number];

export interface BeliefDefinition {
  readonly description: string;
  readonly name: string;
  readonly shortName: string;
}

export const BELIEFS: Readonly<Record<BeliefKind, BeliefDefinition>> = {
  earth: {
    description: "Crops ripen faster and healers tend the sick with steady hands.",
    name: "Cult of the Green Earth",
    shortName: "Green Earth",
  },
  flame: {
    description: "Hearths inspire faster learning and keep the camp bold around fire.",
    name: "Keepers of the Sacred Flame",
    shortName: "Sacred Flame",
  },
  sky: {
    description: "Storms lift faith instead of dread, and envoys and traders walk briskly.",
    name: "Watchers of the Open Sky",
    shortName: "Open Sky",
  },
  stone: {
    description: "Builders raise structures faster and defenders stand firmer at the gates.",
    name: "Children of the Old Stone",
    shortName: "Old Stone",
  },
};
