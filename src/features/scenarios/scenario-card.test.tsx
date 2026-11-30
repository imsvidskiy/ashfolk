import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { choosesWorld, readLaunchOptions } from "../../app/launch-options.ts";
import { useLaunchStore } from "../../app/launch-store.ts";
import { StartScreen } from "../../app/start-screen.tsx";
import { GuideCard } from "../guide/guide-card.tsx";
import { resetWorld, showWorld } from "../testing/world-fixtures.ts";
import { ScenarioCard } from "./scenario-card.tsx";
import { ScenarioVictoryDialog } from "./scenario-victory-dialog.tsx";

const RIVER_KINGDOMS_BUTTON = /River Kingdoms/u;

afterEach(() => {
  resetWorld();
});

describe("scenarios interface", () => {
  it("shows scenario objectives in the HUD and suppresses the intro guide card", async () => {
    showWorld({
      scenario: {
        completedDay: null,
        goals: [
          { current: 1, isComplete: false, label: "Build 2 timber bridges", target: 2 },
          { current: 1, isComplete: true, label: "Swear a defensive alliance", target: 1 },
        ],
        id: "river-kingdoms",
        name: "River Kingdoms",
        outcome: "playing",
        summary: "Span the wide rivers and unite two clans.",
        timeLimitYears: null,
      },
    });

    const screen = await render(
      <div>
        <ScenarioCard />

        <GuideCard />
      </div>
    );

    await expect.element(screen.getByText("River Kingdoms")).toBeVisible();
    await expect.element(screen.getByText("1/2")).toBeVisible();
    expect(screen.getByRole("region", { name: "Island guide" }).query()).toBeNull();
  });

  it("opens the completion dialog when a scenario is won and lets the player keep playing", async () => {
    showWorld({
      scenario: {
        completedDay: 12,
        goals: [{ current: 2, isComplete: true, label: "Build 2 timber bridges", target: 2 }],
        id: "river-kingdoms",
        name: "River Kingdoms",
        outcome: "won",
        summary: "Span the wide rivers and unite two clans.",
        timeLimitYears: null,
      },
    });

    const screen = await render(<ScenarioVictoryDialog />);

    await expect.element(screen.getByText("Scenario completed")).toBeVisible();
    await screen.getByRole("button", { name: "Keep playing" }).click();
    await expect.element(screen.getByText("Scenario completed")).not.toBeInTheDocument();
  });

  it("reads scenarios from the URL and launches them from the start screen", async () => {
    expect(choosesWorld("?scenario=first-iron")).toBe(true);
    expect(readLaunchOptions("?scenario=first-iron")).toMatchObject({
      name: "The First Iron",
      scenario: "first-iron",
      seed: 14,
      shape: "round",
      size: "normal",
    });

    useLaunchStore.setState({ isChoosingWorld: true });

    const screen = await render(<StartScreen />);

    await screen.getByRole("button", { name: "Play a scenario" }).click();
    await expect.element(screen.getByRole("heading", { name: "Scenarios" })).toBeVisible();
    await screen.getByRole("button", { name: RIVER_KINGDOMS_BUTTON }).click();

    const { isChoosingWorld, launch } = useLaunchStore.getState();

    expect(isChoosingWorld).toBe(false);
    expect(launch).toMatchObject({ name: "River Kingdoms", scenario: "river-kingdoms", seed: 7 });
    expect(new URLSearchParams(window.location.search).get("scenario")).toBe("river-kingdoms");
  });
});
