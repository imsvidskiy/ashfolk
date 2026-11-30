import type { SocietyContext } from "../society-context.ts";
import type { Tribe } from "../tribe.ts";
import { campDistance, campPoint } from "../tribe-places.ts";
import type { Raid } from "./raids.ts";
import { aggrieve, isAllied, type Relation } from "./relations.ts";

const ALLIANCE_STANDING = 55;
const BROKEN_ALLIANCE_STANDING = 22;
const ALLY_DEFENSE_DISTANCE = 620;
const ALLY_RAID_GRIEVANCE = 14;

export function reviewAlliance(relation: Relation, context: SocietyContext): void {
  const first = context.people.findTribe(relation.first.tribeId);
  const second = context.people.findTribe(relation.second.tribeId);

  if (first === null || second === null) {
    return;
  }

  if (!isAllied(relation) && relation.stance === "friendly" && relation.standing >= ALLIANCE_STANDING) {
    relation.isAllied = true;
    context.chronicle.record({
      category: "peace",
      text: `${first.name} and ${second.name} swore a defensive alliance`,
      tribeId: first.id,
      x: (first.campX + second.campX) / 2,
      z: (first.campZ + second.campZ) / 2,
    });

    return;
  }

  if (isAllied(relation) && (relation.stance !== "friendly" || relation.standing < BROKEN_ALLIANCE_STANDING)) {
    relation.isAllied = false;
  }
}

function alliesOf(tribeId: number, context: SocietyContext): Tribe[] {
  const allies: Tribe[] = [];

  for (const relation of context.rivalry.relations.all) {
    if (!isAllied(relation)) {
      continue;
    }

    let otherId: number | null = null;

    if (relation.first.tribeId === tribeId) {
      otherId = relation.second.tribeId;
    } else if (relation.second.tribeId === tribeId) {
      otherId = relation.first.tribeId;
    }

    if (otherId !== null) {
      const ally = context.people.findTribe(otherId);

      if (ally !== null) {
        allies.push(ally);
      }
    }
  }

  return allies;
}

export function notifyAlliesOfRaid(raid: Raid, context: SocietyContext): void {
  for (const ally of alliesOf(raid.defenderId, context)) {
    if (ally.id === raid.attackerId) {
      continue;
    }

    const relation = context.rivalry.relations.meet(ally.id, raid.attackerId, false);

    aggrieve(relation, ally.id, ALLY_RAID_GRIEVANCE, "blood");
  }
}

export function alliedRaidToAnswer(tribe: Tribe, context: SocietyContext): Raid | null {
  for (const ally of alliesOf(tribe.id, context)) {
    if (campDistance(tribe, ally) > ALLY_DEFENSE_DISTANCE) {
      continue;
    }

    const raid = context.rivalry.campaigns.raidAgainst(ally.id);

    if (raid === null || raid.attackerId === tribe.id || raid.phase === "retreat") {
      continue;
    }

    if (context.navigation.isWithinWalk(campPoint(tribe), campPoint(ally))) {
      return raid;
    }
  }

  return null;
}
