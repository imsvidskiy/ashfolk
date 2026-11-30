import { describe, expect, it } from "vitest";
import { worldRulesSchema } from "../../content/world-rules.ts";
import { healingPower } from "../powers/life-powers.ts";
import { createPowerSimulation } from "../testing/test-powers.ts";
import { MORNING, runToCompletion, SocietyHarness, settle, tickFor } from "../testing/test-society.ts";
import { findHealingWork } from "./jobs/heal-job.ts";
import { sicknessOf } from "./person.ts";
import { updateCampSickness } from "./sickness.ts";

describe("camp sickness and healers", () => {
  it("breaks out in chilled hungry camps unless disabled by world rules", () => {
    const immuneRules = worldRulesSchema.parse({ life: { sickness: 0 } });
    const immuneHarness = new SocietyHarness({ day: MORNING, rules: immuneRules });
    const immuneTribe = settle(immuneHarness, 8);

    for (const member of immuneHarness.society.membersOf(immuneTribe)) {
      member.warmth = 0.2;
      member.hunger = 0.8;
    }

    updateCampSickness(immuneTribe, immuneHarness.society.membersOf(immuneTribe), 4, immuneHarness.context);
    expect(
      immuneHarness.society.membersOf(immuneTribe).every((member) => {
        return sicknessOf(member) === 0;
      })
    ).toBe(true);

    const harshRules = worldRulesSchema.parse({ life: { sickness: 3 } });
    const harness = new SocietyHarness({ day: MORNING, rules: harshRules });
    const tribe = settle(harness, 10);

    for (const member of harness.society.membersOf(tribe)) {
      member.warmth = 0.15;
      member.hunger = 0.85;
    }

    for (let step = 0; step < 8; step += 1) {
      harness.calendar.day += 0.5;
      harness.context.environment.day = harness.calendar.day;
      updateCampSickness(tribe, harness.society.membersOf(tribe), 1, harness.context);
    }

    expect(
      harness.society.membersOf(tribe).some((member) => {
        return sicknessOf(member) > 0;
      })
    ).toBe(true);
  });

  it("lets campmates tend the sick back to health with herbal poultices", () => {
    const harness = new SocietyHarness({ day: MORNING });
    const tribe = settle(harness, 4);
    const [healer, patient] = harness.society.membersOf(tribe);

    tribe.stock.berries = 12;
    patient.sickness = 0.7;
    patient.health = 0.55;
    patient.mover.x = healer.mover.x + 1.5;
    patient.mover.z = healer.mover.z;

    const healerTick = tickFor(harness, healer, tribe);
    const job = findHealingWork(healerTick);

    expect(job).not.toBeNull();

    if (job === null) {
      throw new Error("Expected a healing job");
    }

    expect(runToCompletion(job, healerTick, 25)).toBe(true);
    expect(patient.sickness).toBeLessThan(0.2);
    expect(patient.health).toBeGreaterThan(0.75);
  });

  it("cures sickness immediately when the divine healing power is cast", () => {
    const simulation = createPowerSimulation();

    simulation.usePower("tribe", 0, 0, {});

    const [tribe] = simulation.society.tribes();
    const members = simulation.society.membersOf(tribe);

    for (const person of members) {
      person.sickness = 0.85;
      person.health = 0.4;
    }

    const outcome = healingPower(
      { seconds: 0, strokeStartHeight: 100, x: tribe.campX, z: tribe.campZ },
      { radius: 80 },
      simulation.services
    );

    expect(outcome.kind).toBe("applied");
    expect(
      members.every((person) => {
        return person.sickness === 0 && person.health === 1;
      })
    ).toBe(true);
  });
});
