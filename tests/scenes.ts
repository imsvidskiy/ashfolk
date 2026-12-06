export interface PowerCast {
  readonly parameters: Readonly<Record<string, number>>;
  readonly powerId: string;
  readonly x: number;
  readonly z: number;
}

export interface WeatherSetup {
  readonly kind: string;
  readonly minimumCover: number;
}

export interface Scene {
  readonly cast?: PowerCast;
  readonly name: string;
  readonly query: string;
  readonly seconds?: number;
  readonly ticksAfterCast?: number;
  readonly weather?: WeatherSetup;
}

const FOREST_TARGET = { x: 1480, z: 1360 };
const FOREST_VIEW = "seed=7&shape=round&quality=high&paused=1&hours=11&camera=1480,1360,980,0.62,0.6";
const FALLING_BOMB = { ...FOREST_TARGET, parameters: { radius: 160 }, powerId: "nuclear" };
const FOREST_WELL = { ...FOREST_TARGET, parameters: { duration: 6, radius: 240 }, powerId: "black-hole" };

export const SCENES: readonly Scene[] = [
  { cast: FALLING_BOMB, name: "bomb-in-flight", query: FOREST_VIEW, ticksAfterCast: 34 },
  { cast: FALLING_BOMB, name: "bomb-impact", query: FOREST_VIEW, ticksAfterCast: 60 },
  { cast: FOREST_WELL, name: "black-hole-in-forest", query: FOREST_VIEW, ticksAfterCast: 28 },
  { cast: FOREST_WELL, name: "black-hole-basin", query: FOREST_VIEW, ticksAfterCast: 65 },
  {
    cast: { parameters: { duration: 20, radius: 240 }, powerId: "black-hole", x: 0, z: 0 },
    name: "black-hole-over-lake",
    query: "seed=7&shape=round&quality=high&hours=11&camera=0,0,900,0.62,0.6",
    seconds: 1,
  },
  {
    cast: { parameters: { lifetime: 20, radius: 45, strength: 70 }, powerId: "tornado", x: 0, z: 0 },
    name: "waterspout-over-lake",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=0,0,500,0.62,0.6",
    ticksAfterCast: 15,
  },
  {
    name: "underside-round",
    query: "seed=252218&shape=round&quality=medium&paused=1&hours=11&camera=0,0,8800,0.09,0.6",
  },
  {
    name: "underside-square",
    query: "seed=7&shape=square&quality=high&paused=1&hours=11&camera=0,0,10000,0.09,0.7",
  },
  { name: "far-round", query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=0,0,1800,0.8,0" },
  { name: "far-small", query: "seed=7&shape=round&size=small&quality=high&paused=1&hours=11&camera=0,0,1800,0.8,0" },
  { name: "far-large", query: "seed=7&shape=round&size=large&quality=high&paused=1&hours=11&camera=0,0,1800,0.8,0" },
  { name: "far-square", query: "seed=7&shape=square&quality=high&paused=1&hours=11&camera=0,0,1800,0.8,0" },
  {
    name: "markers-over-forest",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=1480,1360,140,0.45,0.13",
  },
  {
    name: "island-edge",
    query: "seed=7&shape=round&quality=high&paused=1&hours=19&camera=2769.5,856.7,160,0.12,2.52",
  },
  {
    name: "grassy-hillside",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=775,-1525,380,0.56,2.19",
  },
  {
    name: "mesa-slopes",
    query: "seed=854152&shape=round&quality=high&paused=1&hours=11&camera=-1915,535,530,0.52,1.14",
  },
  { name: "cave-mouth", query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-1583.5,1582.4,40,0.6,-0.79" },
  {
    name: "cave-wide-river",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-2182.1,-425.7,55,0.7,-1.34",
  },
  {
    name: "spring-pond",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-480,1850,220,0.75,0.4",
  },
  {
    name: "source-lake-outlet",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=2170,1122,160,0.75,0.4",
  },
  {
    name: "lake-shore",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-320,-2212,375,0.74,0.52",
  },
  {
    name: "lake-bank-contact",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-410,-415,22,0.2,-0.82",
  },
  {
    name: "lake-shore-swash",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-375,-2140,75,0.78,0.52",
  },
  {
    name: "deep-lake",
    query: "seed=854152&shape=round&quality=high&paused=1&hours=11&camera=-27,419,1890,0.95,-0.5",
  },
  {
    name: "spring-lake",
    query: "seed=12&shape=square&quality=high&paused=1&hours=11&camera=-1340,-2877,300,0.7,0.5",
  },
  {
    name: "river-past-cave",
    query: "seed=10&shape=round&quality=high&paused=1&hours=11&camera=35,2332,260,0.8,0",
  },
  {
    name: "river-across-hillside",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-2308.7,-135,180,0.7,2.84",
  },
  {
    name: "steep-river-slope",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-2416,-1244,120,0.85,0",
  },
  {
    name: "hairpin-river-bend",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-2244,-1827,100,0.9,0",
  },
  {
    name: "sidehill-confluence",
    query: "seed=10&shape=round&quality=high&paused=1&hours=11&camera=1835,1725,140,0.55,0.6",
  },
  {
    name: "narrow-river-footbridge",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=-435.2,1725.2,65,0.64,0.39",
  },
  {
    name: "timber-footbridge",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=150.1,1675.5,90,0.64,1.23",
  },
  {
    name: "bridge-bank-profile",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=150.1,1675.5,87,0.32,0.44",
  },
  {
    name: "far-rivers",
    query: "seed=10&shape=round&quality=high&paused=1&hours=11&camera=35,2332,1500,0.8,0",
  },
  {
    name: "inside-crown",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=544.83,-628.35,12,0.985,0",
  },
  {
    name: "forest-floor",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=772.84,226.97,20,0.08,0",
  },
  {
    name: "shrub-clearing",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=1617,-2001,25,0.65,0.5",
  },
  {
    cast: { parameters: { intensity: 60, radius: 25 }, powerId: "fire", x: -1545, z: 1457 },
    name: "smoke-over-forest",
    query: "seed=7&shape=round&quality=high&hours=11&camera=-1545,1457,160,0.5,-2.45",
    seconds: 25,
  },
  {
    name: "clouds-overview",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=0,0,3400,0.46,0.55",
  },
  {
    name: "clouds-cloudy",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=0,0,3400,0.46,0.55",
    weather: { kind: "cloudy", minimumCover: 0.45 },
  },
  {
    name: "clouds-golden-hour",
    query: "seed=7&shape=round&quality=high&paused=1&hours=17.6&camera=0,0,3400,0.34,1.25",
  },
  {
    name: "clouds-whole-round",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=0,0,6600,0.68,0.55",
  },
  {
    name: "clouds-whole-square",
    query: "seed=7&shape=square&quality=high&paused=1&hours=11&camera=0,0,7200,0.68,0.55",
  },
  {
    name: "inside-cloud",
    query: "seed=7&shape=round&quality=high&paused=1&hours=11&camera=250,220,1022.7,0.68,-2.02",
  },
];
