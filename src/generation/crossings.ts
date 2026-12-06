import { Biome } from "../content/biomes.ts";
import { Ground } from "../content/grounds.ts";
import { hashToUnit } from "../shared/math.ts";
import { isBrookCell, Passage } from "../world/brooks.ts";
import { isOnIsland } from "../world/coast.ts";
import {
  type Crossing,
  type CrossingSpan,
  crossingDirection,
  crossingLength,
  crossingMiddle,
  DECK_SIDES,
  deckEnd,
  deckHeightAt,
  deckStart,
  type Point,
  pointAlong,
} from "../world/crossings.ts";
import { fitFootbridge } from "../world/footbridge.ts";
import { isWalkableGround, slopeAt } from "../world/footing.ts";
import { measureWaterShores, type ShoreTerrain, sampleRiverShore } from "../world/shore-depth.ts";
import { isWaterCell, sampleHeight, touchesWaterCell } from "../world/terrain-sampling.ts";
import type { WaterFeatures } from "../world/water.ts";
import type { WorldGrid } from "../world/world-grid.ts";
import { BankRegions } from "./bank-regions.ts";
import { isNearLake, NO_CELL } from "./drainage.ts";
import { BRIDGE_BANK_CLEARANCE } from "./generation-options.ts";
import { RiverCourse } from "./river-course.ts";

const SHORTEST_RIVER = 220;
const SOURCE_MARGIN = 30;
const MOUTH_MARGIN = 60;
const FIRST_SITE_OFFSET = 90;
const CANDIDATE_SPACING = 8;
const AXIS_TURNS: readonly number[] = [0, 0.3, -0.3];
const SITE_SEARCH_WINDOW = 300;
const SPACING_ALONG = 500;
const SPACING_ELSEWHERE = 300;
const WIDENING_STEP = 10;

const LINK_STEP = 40;
const LINK_WINDOW = 200;
const LINK_SPACING = 120;

const BANK_SEARCH = 60;
const BANK_SEARCH_STEP = 2.5;
const ON_RIVER = 18;
const TANGENT_REACH = 10;
const MARCH_STEP = 0.5;
const WIDEST_HALF_SPAN = 30;
const LANDING_LENGTH = 3;
const APPROACH_LENGTH = 7;
const BANK_SUPPORT_REACH = 4.5;
const MAX_APPROACH_SLOPE = 0.45;
const MAX_DECK_PITCH = 0.28;

const WATERFALL_CLEARANCE = 120;
const LAKE_CLEARANCE = 30;
const COAST_CLEARANCE = 45;

const SHORT_SPAN_LIMIT = 22;
const PREFERRED_SHORT_SPAN = 16;
const MAX_BANK_PITCH = 0.25;
const BANK_LEVEL_TOLERANCE = 0.2;
const DEEP_CHANNEL = 2.6;

const FOOTBRIDGE_DEEPEST = 4;
const FOOTBRIDGE_LONGEST_WATER = 42;
const FOOTBRIDGE_HIGHEST_BANK = 1.4;
const FOOTBRIDGE_LEVEL_SPREAD = 1;

const SITE_SALT = 63.1;
const SEED_SALT = 17.9;

const CROSSING_BIOME_SCORES: Readonly<Record<number, number>> = {
  [Biome.Alpine]: 0,
  [Biome.Beach]: 0.5,
  [Biome.Desert]: 0.1,
  [Biome.Forest]: 0.7,
  [Biome.Glacier]: -0.5,
  [Biome.Meadow]: 1,
  [Biome.Mesa]: 0.1,
  [Biome.Scrub]: 0.6,
  [Biome.Steppe]: 0.8,
  [Biome.Swamp]: -0.3,
  [Biome.Taiga]: 0.5,
  [Biome.Tundra]: 0.2,
  [Biome.Water]: 0,
};

interface CrossingTerrain {
  readonly biome: Uint8Array;
  readonly coastDistance: Float32Array;
  readonly ground: Uint8Array;
  readonly height: Float32Array;
  readonly riverStrength: Uint8Array;
  readonly waterSurface: Float32Array;
}

interface CrossingSurvey {
  readonly bankClearance?: number;
  readonly grid: WorldGrid;
  readonly isBlocked: (cell: number) => boolean;
  readonly lakeIds: Int32Array;
  readonly terrain: CrossingTerrain;
  readonly water: WaterFeatures;
}

interface BankLimits {
  readonly approach: number;
  readonly landing: number;
}

const STRICT_BANKS: BankLimits = { approach: 0.95, landing: 0.6 };
const LENIENT_BANKS: BankLimits = { approach: 1.05, landing: 0.8 };

interface Bank {
  readonly cell: number;
  readonly edge: number;
  readonly rise: number;
  readonly slope: number;
  readonly support: number;
}

interface WaterSpan {
  readonly deepest: number;
  readonly edge: number;
  readonly highest: number;
  readonly lowest: number;
}

interface Site {
  readonly center: Point;
  readonly deepest: number;
  readonly directionX: number;
  readonly directionZ: number;
  readonly end: Bank;
  readonly highest: number;
  readonly lowest: number;
  readonly start: Bank;
}

interface Candidate {
  readonly along: number;
  readonly crossing: Crossing;
  readonly score: number;
}

interface Stretch {
  readonly connects: (crossing: CrossingSpan) => boolean;
  readonly from: number;
  readonly limits: BankLimits;
  readonly spacing: number;
  readonly to: number;
}

interface Axis {
  readonly center: Point;
  readonly directionX: number;
  readonly directionZ: number;
  readonly limits: BankLimits;
}

interface ChannelSection {
  readonly deepest: number;
  readonly highest: number;
  readonly lowest: number;
  readonly span: number;
}

function passageIn(survey: CrossingSurvey, cell: number): Passage {
  const { grid, isBlocked, terrain } = survey;

  if (isBrookCell(terrain, cell)) {
    return Passage.Brook;
  }

  return isWalkableGround(terrain, grid, cell) && !isBlocked(cell) ? Passage.Ground : Passage.Blocked;
}

function isRiverWater(survey: CrossingSurvey, cell: number): boolean {
  const { lakeIds, terrain } = survey;

  return isWaterCell(terrain, cell) && terrain.riverStrength[cell] > 0 && lakeIds[cell] === NO_CELL;
}

function wideningAlong(survey: CrossingSurvey, course: RiverCourse): number {
  const { grid, terrain } = survey;

  for (let along = 0; along <= course.length; along += WIDENING_STEP) {
    const point = course.pointAt(along);
    const cell = grid.cellAt(point.x, point.z);

    if (isRiverWater(survey, cell) && !isBrookCell(terrain, cell)) {
      return along;
    }
  }

  return course.length;
}

function bankFrom(
  survey: CrossingSurvey,
  center: Point,
  directionX: number,
  directionZ: number,
  regions: BankRegions
): number | null {
  for (let distance = 0; distance <= BANK_SEARCH; distance += BANK_SEARCH_STEP) {
    const cell = survey.grid.cellAt(center.x + directionX * distance, center.z + directionZ * distance);

    if (regions.isGround(cell)) {
      return cell;
    }
  }

  return null;
}

function banksAcross(
  survey: CrossingSurvey,
  course: RiverCourse,
  along: number,
  regions: BankRegions
): { end: number; start: number } | null {
  const center = course.pointAt(along);
  const behind = course.pointAt(along - TANGENT_REACH);
  const ahead = course.pointAt(along + TANGENT_REACH);

  const length = Math.max(1e-6, Math.hypot(ahead.x - behind.x, ahead.z - behind.z));
  const directionX = -(ahead.z - behind.z) / length;
  const directionZ = (ahead.x - behind.x) / length;

  const start = bankFrom(survey, center, -directionX, -directionZ, regions);
  const end = bankFrom(survey, center, directionX, directionZ, regions);

  if (start === null || end === null) {
    return null;
  }

  return { end, start };
}

function crossWater(survey: CrossingSurvey, center: Point, directionX: number, directionZ: number): WaterSpan | null {
  const { grid, terrain } = survey;

  let deepest = 0;
  let highest = Number.NEGATIVE_INFINITY;
  let lowest = Number.POSITIVE_INFINITY;

  for (let distance = 0; distance <= WIDEST_HALF_SPAN; distance += MARCH_STEP) {
    const cell = grid.cellAt(center.x + directionX * distance, center.z + directionZ * distance);

    if (!isOnIsland(terrain.coastDistance, cell)) {
      return null;
    }

    if (!isWaterCell(terrain, cell)) {
      return { deepest, edge: distance, highest, lowest };
    }

    if (!isRiverWater(survey, cell)) {
      return null;
    }

    deepest = Math.max(deepest, terrain.waterSurface[cell] - terrain.height[cell]);
    highest = Math.max(highest, terrain.waterSurface[cell]);
    lowest = Math.min(lowest, terrain.waterSurface[cell]);
  }

  return null;
}

function surveyBank(survey: CrossingSurvey, axis: Axis, side: number, edge: number, level: number): Bank | null {
  const { grid, isBlocked, terrain } = survey;
  const { center, limits } = axis;

  const directionX = axis.directionX * side;
  const directionZ = axis.directionZ * side;

  let landingSlope = 0;
  let approachSlope = 0;
  let support = Number.NEGATIVE_INFINITY;

  for (let distance = edge; distance <= edge + LANDING_LENGTH + APPROACH_LENGTH; distance += MARCH_STEP) {
    const x = center.x + directionX * distance;
    const z = center.z + directionZ * distance;
    const cell = grid.cellAt(x, z);

    if (cell < 0 || isWaterCell(terrain, cell) || isBlocked(cell) || grid.isOnEdge(cell)) {
      return null;
    }

    if (terrain.coastDistance[cell] < COAST_CLEARANCE) {
      return null;
    }

    const slope = slopeAt(terrain.height, grid, cell);

    if (distance <= edge + BANK_SUPPORT_REACH) {
      landingSlope = Math.max(landingSlope, slope);
      support = Math.max(support, sampleHeight(terrain.height, grid, x, z));
    }

    approachSlope = Math.max(approachSlope, slope);
  }

  if (landingSlope > limits.landing || approachSlope > limits.approach) {
    return null;
  }

  return {
    cell: grid.cellAt(center.x + directionX * (edge + LANDING_LENGTH), center.z + directionZ * (edge + LANDING_LENGTH)),
    edge,
    rise: sampleHeight(terrain.height, grid, center.x + directionX * edge, center.z + directionZ * edge) - level,
    slope: approachSlope,
    support,
  };
}

function measureSite(survey: CrossingSurvey, axis: Axis): Site | null {
  const { center, directionX, directionZ } = axis;

  const centerCell = survey.grid.cellAt(center.x, center.z);

  if (centerCell < 0 || !isRiverWater(survey, centerCell)) {
    return null;
  }

  const forward = crossWater(survey, center, directionX, directionZ);
  const backward = crossWater(survey, center, -directionX, -directionZ);

  if (forward === null || backward === null) {
    return null;
  }

  const highest = Math.max(forward.highest, backward.highest);

  const end = surveyBank(survey, axis, 1, forward.edge, highest);
  const start = surveyBank(survey, axis, -1, backward.edge, highest);

  if (end === null || start === null) {
    return null;
  }

  return {
    center,
    deepest: Math.max(forward.deepest, backward.deepest),
    directionX,
    directionZ,
    end,
    highest,
    lowest: Math.min(forward.lowest, backward.lowest),
    start,
  };
}

function canSpanFromBanks(width: number, start: number, end: number, waterLevel: number): boolean {
  const length = width + 2 * LANDING_LENGTH;
  const rise = Math.abs(end - start);
  const lowerBank = Math.min(start, end);
  const waterEdge = lowerBank + (rise * LANDING_LENGTH) / length;

  return width <= SHORT_SPAN_LIMIT && rise <= MAX_BANK_PITCH * length && waterEdge >= waterLevel - BANK_LEVEL_TOLERANCE;
}

function canSupportPiles(deepest: number, spread: number, span: number): boolean {
  return deepest <= FOOTBRIDGE_DEEPEST && span <= FOOTBRIDGE_LONGEST_WATER && spread <= FOOTBRIDGE_LEVEL_SPREAD;
}

function spanCost(site: Site): number | null {
  const width = site.start.edge + site.end.edge;
  const canUsePiles =
    canSupportPiles(site.deepest, site.highest - site.lowest, width) &&
    Math.max(site.start.rise, site.end.rise) <= FOOTBRIDGE_HIGHEST_BANK;
  const isShortSpanPreferred = width <= PREFERRED_SHORT_SPAN || site.deepest > DEEP_CHANNEL;

  if (
    (isShortSpanPreferred || !canUsePiles) &&
    canSpanFromBanks(width, site.start.support, site.end.support, site.highest)
  ) {
    return width * 0.04;
  }

  return canUsePiles ? site.deepest * 0.35 : null;
}

function siteSeed(grid: WorldGrid, center: Point): number {
  return hashToUnit(grid.columnAt(center.x), grid.rowAt(center.z), SEED_SALT);
}

function surveySpan(site: Site, id: number, seed: number): CrossingSpan {
  const { center, directionX, directionZ } = site;

  const startReach = site.start.edge + LANDING_LENGTH;
  const endReach = site.end.edge + LANDING_LENGTH;

  return {
    endX: center.x + directionX * endReach,
    endZ: center.z + directionZ * endReach,
    id,
    seed,
    startX: center.x - directionX * startReach,
    startZ: center.z - directionZ * startReach,
  };
}

function fitFootbridgeAt(survey: CrossingSurvey, span: CrossingSpan, shapedDepths?: Float32Array): Crossing {
  return fitFootbridge(
    span,
    survey.terrain,
    survey.grid,
    (cell) => {
      return cell >= 0 && !survey.isBlocked(cell) && isWalkableGround(survey.terrain, survey.grid, cell);
    },
    shapedDepths
  );
}

function hasSoundApproaches(
  survey: CrossingSurvey,
  crossing: Crossing,
  regions: BankRegions,
  shore: ShoreTerrain
): boolean {
  const { bankClearance = BRIDGE_BANK_CLEARANCE, grid, terrain } = survey;

  if (bankClearance === 0) {
    return true;
  }

  const from = deckStart(crossing);
  const to = deckEnd(crossing);
  const direction = crossingDirection(crossing);
  const crown = crossing.spanDeck - (crossing.startDeck + crossing.endDeck) / 2;
  const steepestPitch = (Math.abs(crossing.endDeck - crossing.startDeck) + 4 * Math.abs(crown)) / (to - from);
  const center = crossingMiddle(crossing);

  if (
    steepestPitch > MAX_DECK_PITCH ||
    isNearLake(grid, survey.lakeIds, center.x, center.z, LAKE_CLEARANCE + bankClearance)
  ) {
    return false;
  }

  for (const [landing, inland] of [
    [from, from - bankClearance],
    [to, to + bankClearance],
  ]) {
    for (const across of DECK_SIDES) {
      const corner = pointAlong(crossing, direction, landing, across);

      if (sampleRiverShore(shore, grid, corner.x, corner.z) >= 0) {
        return false;
      }
    }

    const bank = pointAlong(crossing, direction, landing, 0);
    const beyond = pointAlong(crossing, direction, inland, 0);
    const cell = grid.cellAt(beyond.x, beyond.z);

    if (!regions.hasWideBank(cell) || touchesWaterCell(terrain, grid, cell)) {
      return false;
    }

    const hasApproach = grid.traceAlong(bank.x, bank.z, beyond.x, beyond.z, (step) => {
      return regions.isGround(step) && slopeAt(terrain.height, grid, step) <= MAX_APPROACH_SLOPE;
    });

    if (!hasApproach) {
      return false;
    }
  }

  for (let along = from; along <= to; along += MARCH_STEP) {
    const { x, z } = pointAlong(crossing, direction, along, 0);

    if (deckHeightAt(crossing, along) < sampleHeight(terrain.height, grid, x, z)) {
      return false;
    }
  }

  return true;
}

function bankTerrainScore(survey: CrossingSurvey, cell: number): number {
  const { terrain } = survey;

  const swampPenalty = terrain.ground[cell] === Ground.Swamp ? -0.4 : 0;

  return CROSSING_BIOME_SCORES[terrain.biome[cell]] + swampPenalty;
}

function siteScore(survey: CrossingSurvey, site: Site, cost: number): number {
  const { grid } = survey;
  const { center } = site;

  const flatness = -(site.start.slope + site.end.slope) * 3;
  const bankScore = bankTerrainScore(survey, site.start.cell) + bankTerrainScore(survey, site.end.cell);
  const jitter = hashToUnit(grid.columnAt(center.x), grid.rowAt(center.z), SITE_SALT) * 0.5;

  return flatness + bankScore - cost + jitter;
}

function channelUnder(survey: CrossingSurvey, crossing: Crossing): ChannelSection | null {
  const { grid, isBlocked, terrain } = survey;

  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  let hasLeftChannel = false;
  let deepest = 0;
  let highest = Number.NEGATIVE_INFINITY;
  let lowest = Number.POSITIVE_INFINITY;

  const length = crossingLength(crossing);
  const direction = crossingDirection(crossing);

  for (let along = 0; along <= length; along += MARCH_STEP) {
    const point = pointAlong(crossing, direction, along, 0);
    const cell = grid.cellAt(point.x, point.z);

    if (!isOnIsland(terrain.coastDistance, cell) || isBlocked(cell)) {
      return null;
    }

    if (!isWaterCell(terrain, cell)) {
      hasLeftChannel = last >= first;
      continue;
    }

    if (hasLeftChannel || !isRiverWater(survey, cell)) {
      return null;
    }

    first = Math.min(first, along);
    last = Math.max(last, along);
    deepest = Math.max(deepest, terrain.waterSurface[cell] - terrain.height[cell]);
    highest = Math.max(highest, terrain.waterSurface[cell]);
    lowest = Math.min(lowest, terrain.waterSurface[cell]);
  }

  return last < first ? null : { deepest, highest, lowest, span: last - first };
}

function hasSteadyBanks(survey: CrossingSurvey, crossing: Crossing): boolean {
  const { grid, terrain } = survey;

  return [grid.cellAt(crossing.startX, crossing.startZ), grid.cellAt(crossing.endX, crossing.endZ)].every((cell) => {
    return cell >= 0 && !isWaterCell(terrain, cell) && slopeAt(terrain.height, grid, cell) <= LENIENT_BANKS.approach;
  });
}

function stillStands(survey: CrossingSurvey, crossing: Crossing): boolean {
  const channel = channelUnder(survey, crossing);

  if (channel === null || !hasSteadyBanks(survey, crossing)) {
    return false;
  }

  if (canSupportPiles(channel.deepest, channel.highest - channel.lowest, channel.span)) {
    return true;
  }

  const start = sampleHeight(survey.terrain.height, survey.grid, crossing.startX, crossing.startZ);
  const end = sampleHeight(survey.terrain.height, survey.grid, crossing.endX, crossing.endZ);

  return canSpanFromBanks(channel.span, start, end, channel.highest);
}

function remeasure(survey: CrossingSurvey, crossing: Crossing, shapedDepths: Float32Array): Crossing | null {
  const direction = crossingDirection(crossing);

  const site = measureSite(survey, {
    center: crossingMiddle(crossing),
    directionX: direction.x,
    directionZ: direction.z,
    limits: LENIENT_BANKS,
  });

  if (site === null || spanCost(site) === null) {
    return null;
  }

  return fitFootbridgeAt(survey, surveySpan(site, crossing.id, crossing.seed), shapedDepths);
}

class CrossingPlanner {
  readonly placed: Crossing[];
  readonly survey: CrossingSurvey;
  readonly #regions: BankRegions;
  readonly #shore: ShoreTerrain;
  #nextId: number;

  constructor(survey: CrossingSurvey, regions: BankRegions, shore: ShoreTerrain, kept: readonly Crossing[]) {
    this.#regions = regions;
    this.#shore = shore;
    this.survey = survey;
    this.placed = [...kept];
    this.#nextId = kept.reduce((highest, crossing) => {
      return Math.max(highest, crossing.id + 1);
    }, 0);
  }

  planRiver(course: RiverCourse, limits: BankLimits): void {
    if (course.length < SHORTEST_RIVER) {
      return;
    }

    const usableEnd = course.length - MOUTH_MARGIN;
    const anchors = this.#anchorsOn(course);
    const widening = wideningAlong(this.survey, course);

    let cursor =
      widening > SOURCE_MARGIN
        ? widening + SPACING_ALONG
        : SOURCE_MARGIN + Math.min(FIRST_SITE_OFFSET, (usableEnd - SOURCE_MARGIN) * 0.3);
    let anchorIndex = 0;

    while (cursor <= usableEnd) {
      const nextAnchor = anchorIndex < anchors.length ? anchors[anchorIndex] : Number.POSITIVE_INFINITY;

      if (nextAnchor <= cursor + SITE_SEARCH_WINDOW) {
        cursor = Math.max(cursor, nextAnchor + SPACING_ALONG);
        anchorIndex += 1;

        continue;
      }

      const last = Math.min(cursor + SITE_SEARCH_WINDOW, usableEnd, nextAnchor - SPACING_ALONG);
      const best = this.#bestIn(course, {
        connects: () => {
          return true;
        },
        from: cursor,
        limits,
        spacing: SPACING_ELSEWHERE,
        to: last,
      });

      if (best === null) {
        cursor += SITE_SEARCH_WINDOW;

        continue;
      }

      this.#place(best);
      cursor = best.along + SPACING_ALONG;
    }
  }

  linkBanks(courses: readonly RiverCourse[]): void {
    const regions = this.#regions;

    for (const course of courses) {
      for (let along = SOURCE_MARGIN; along <= course.length - MOUTH_MARGIN; along += LINK_STEP) {
        const banks = banksAcross(this.survey, course, along, regions);

        if (banks === null || !regions.separates(banks.start, banks.end)) {
          continue;
        }

        const best = this.#bestIn(course, {
          connects: (crossing) => {
            return regions.wouldJoin(crossing);
          },
          from: Math.max(SOURCE_MARGIN, along - LINK_WINDOW),
          limits: LENIENT_BANKS,
          spacing: LINK_SPACING,
          to: Math.min(course.length - MOUTH_MARGIN, along + LINK_WINDOW),
        });

        if (best === null) {
          continue;
        }

        this.#place(best);
      }
    }
  }

  #place({ crossing }: Candidate): void {
    this.placed.push(crossing);
    this.#regions.join(crossing);
    this.#nextId += 1;
  }

  #anchorsOn(course: RiverCourse): number[] {
    const anchors: number[] = [];

    for (const crossing of this.placed) {
      const nearest = course.nearestTo(crossingMiddle(crossing));

      if (nearest.distance < ON_RIVER) {
        anchors.push(nearest.along);
      }
    }

    return anchors.sort((first, second) => {
      return first - second;
    });
  }

  #bestIn(course: RiverCourse, stretch: Stretch): Candidate | null {
    let best: Candidate | null = null;

    for (let along = stretch.from; along <= stretch.to; along += CANDIDATE_SPACING) {
      const center = course.pointAt(along);

      if (!this.#canPlaceAt(center, stretch.spacing)) {
        continue;
      }

      const behind = course.pointAt(along - TANGENT_REACH);
      const ahead = course.pointAt(along + TANGENT_REACH);
      const across = Math.atan2(ahead.x - behind.x, -(ahead.z - behind.z));

      for (const turn of AXIS_TURNS) {
        const candidate = this.#candidateAt(center, across + turn, stretch);

        if (candidate === null) {
          continue;
        }

        const score = candidate.score - Math.abs(turn);

        if (best !== null && score <= best.score) {
          continue;
        }

        const crossing = fitFootbridgeAt(this.survey, candidate.span, this.#shore.shapedDepths);

        if (hasSoundApproaches(this.survey, crossing, this.#regions, this.#shore)) {
          best = { along, crossing, score };
        }
      }
    }

    return best;
  }

  #canPlaceAt(center: Point, spacing: number): boolean {
    const cell = this.survey.grid.cellAt(center.x, center.z);

    return (
      !isBrookCell(this.survey.terrain, cell) && this.#isSpaced(center, spacing) && this.#isClearOfLakesAndFalls(center)
    );
  }

  #candidateAt(center: Point, across: number, stretch: Stretch): { score: number; span: CrossingSpan } | null {
    const site = measureSite(this.survey, {
      center,
      directionX: Math.cos(across),
      directionZ: Math.sin(across),
      limits: stretch.limits,
    });

    if (site === null) {
      return null;
    }

    const cost = spanCost(site);

    if (cost === null) {
      return null;
    }

    const span = surveySpan(site, this.#nextId, siteSeed(this.survey.grid, center));

    if (!stretch.connects(span)) {
      return null;
    }

    return { score: siteScore(this.survey, site, cost), span };
  }

  #isClearOfLakesAndFalls(point: Point): boolean {
    const { grid, lakeIds, water } = this.survey;

    const isNearFall = water.waterfalls.some((waterfall) => {
      return Math.hypot(waterfall.x - point.x, waterfall.z - point.z) < WATERFALL_CLEARANCE;
    });

    if (isNearFall) {
      return false;
    }

    return !isNearLake(grid, lakeIds, point.x, point.z, LAKE_CLEARANCE);
  }

  #isSpaced(point: Point, spacing: number): boolean {
    return this.placed.every((crossing) => {
      const middle = crossingMiddle(crossing);

      return Math.hypot(middle.x - point.x, middle.z - point.z) >= spacing;
    });
  }
}

export function planCrossings(survey: CrossingSurvey, existing: readonly Crossing[] = []): Crossing[] {
  const courses = survey.water.rivers.map((river) => {
    return new RiverCourse(river.points);
  });
  const hasReachableBanks = courses.some((course) => {
    return course.length >= SOURCE_MARGIN + MOUTH_MARGIN;
  });

  if (!hasReachableBanks && existing.length === 0) {
    return [];
  }

  const shapedDepths = new Float32Array(survey.grid.cellCount);

  measureWaterShores(survey.grid, survey.water, shapedDepths);

  const shore: ShoreTerrain = {
    heights: survey.terrain.height,
    levels: survey.terrain.waterSurface,
    shapedDepths,
    size: survey.grid.cellsPerSide,
  };
  const passages = new Uint8Array(survey.grid.cellCount);

  for (let cell = 0; cell < survey.grid.cellCount; cell += 1) {
    passages[cell] = passageIn(survey, cell);
  }
  const regions = new BankRegions(survey.grid, passages);
  const kept = existing.flatMap((crossing) => {
    const fitted = stillStands(survey, crossing)
      ? fitFootbridgeAt(survey, crossing, shapedDepths)
      : remeasure(survey, crossing, shapedDepths);

    if (fitted === null || !hasSoundApproaches(survey, fitted, regions, shore)) {
      return [];
    }

    regions.join(fitted);

    return [fitted];
  });
  const planner = new CrossingPlanner(survey, regions, shore, kept);

  for (const limits of [STRICT_BANKS, LENIENT_BANKS]) {
    for (const course of courses) {
      planner.planRiver(course, limits);
    }
  }

  planner.linkBanks(courses);

  return planner.placed;
}
