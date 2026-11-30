import { describe, expect, it } from "vitest";
import { MORNING, moveToSeason, SocietyHarness, settle, teach } from "../../testing/test-society.ts";
import { alliedRaidToAnswer, notifyAlliesOfRaid, reviewAlliance } from "./allies.ts";
import { DefendJob } from "./defense-jobs.ts";
import { isAllied } from "./relations.ts";
import { respondToFoes } from "./responses.ts";
import { considerTrade, isTraderOnTheWay } from "./trade.ts";

describe("trade and alliances", () => {
  it("dispatches a trader with spare goods, completes the exchange and refunds goods if saved mid-journey", () => {
    const harness = new SocietyHarness({ day: MORNING });

    moveToSeason(harness, 1);
    const sender = settle(harness, 6);
    const partner = harness.society.spawnTribe({
      canSettleRoughGround: true,
      context: harness.context,
      people: 6,
      x: sender.campX + 120,
      z: sender.campZ,
    });

    if (partner === null) {
      throw new Error("Expected partner tribe to settle");
    }

    teach(sender, ["fire", "shelter"]);
    sender.stock.wood = 36;
    sender.stock.berries = 40;
    partner.stock.wood = 2;
    partner.stock.stone = 28;
    partner.stock.berries = 14;

    const relation = harness.rivalry.relations.meet(sender.id, partner.id, true);

    relation.standing = 35;
    relation.stance = "friendly";

    for (let attempt = 0; attempt < 8 && !isTraderOnTheWay(relation.traderId, harness.context); attempt += 1) {
      considerTrade(relation, 5, harness.context);
    }

    expect(isTraderOnTheWay(relation.traderId, harness.context)).toBe(true);
    expect(sender.stock.wood).toBeLessThan(36);

    const snapshot = harness.society.snapshot();
    const savedSender = snapshot.tribes.find((tribe) => {
      return tribe.id === sender.id;
    });

    expect(savedSender?.stock.wood).toBe(36);
    expect(isTraderOnTheWay(relation.traderId, harness.context)).toBe(true);

    for (let step = 0; step < 800 && isTraderOnTheWay(relation.traderId, harness.context); step += 1) {
      harness.step();
    }

    expect(isTraderOnTheWay(relation.traderId, harness.context)).toBe(false);
    expect(partner.stock.wood).toBeGreaterThan(0);
    expect(sender.stock.stone).toBeGreaterThan(0);
    expect(relation.standing).toBeGreaterThan(35);
  });

  it("swears a defensive alliance at high standing and rallies allies when raided", () => {
    const harness = new SocietyHarness({ day: MORNING });
    const defender = settle(harness, 8);
    const ally = harness.society.spawnTribe({
      canSettleRoughGround: true,
      context: harness.context,
      people: 8,
      x: defender.campX + 130,
      z: defender.campZ,
    });
    const attacker = harness.society.spawnTribe({
      canSettleRoughGround: true,
      context: harness.context,
      people: 10,
      x: defender.campX - 160,
      z: defender.campZ,
    });

    if (ally === null || attacker === null) {
      throw new Error("Expected three tribes on the island");
    }

    const pact = harness.rivalry.relations.meet(defender.id, ally.id, true);

    pact.standing = 65;
    pact.stance = "friendly";
    reviewAlliance(pact, harness.context);

    expect(isAllied(pact)).toBe(true);

    attacker.stock.berries = 120;
    teach(ally, ["spear"]);
    ally.stock.spears = 4;

    const raid = harness.rivalry.campaigns.launch(attacker, defender, harness.context);

    if (raid === null) {
      throw new Error("Expected raid to launch");
    }

    notifyAlliesOfRaid(raid, harness.context);
    raid.isAlarmRaised = true;
    raid.phase = "assault";

    const allyVsAttacker = harness.rivalry.relations.find(ally.id, attacker.id);

    expect(allyVsAttacker).not.toBeNull();
    expect(allyVsAttacker?.standing).toBeLessThan(0);
    expect(alliedRaidToAnswer(ally, harness.context)).toBe(raid);

    let defendersSent = 0;

    for (const member of harness.society.membersOf(ally)) {
      const job = respondToFoes({ context: harness.context, person: member, seconds: 0.25, tribe: ally });

      if (job instanceof DefendJob) {
        member.job = job;
        defendersSent += 1;
      }
    }

    expect(defendersSent).toBeGreaterThan(0);
    expect(defendersSent).toBeLessThanOrEqual(2);

    pact.standing = 5;
    pact.stance = "neutral";
    reviewAlliance(pact, harness.context);

    expect(isAllied(pact)).toBe(false);
  });
});
