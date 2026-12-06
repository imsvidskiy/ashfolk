import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { startTestEngine } from "../testing/engine-fixtures.ts";
import { createAnimalInspection, showWorld } from "../testing/world-fixtures.ts";
import { useInterfaceStore } from "./interface-store.ts";
import { PanelBar } from "./panel-bar.tsx";

describe("panel bar", () => {
  it("opens and closes the journal", async () => {
    const screen = await render(<PanelBar />);

    const journal = screen.getByRole("button", { name: "Journal" });

    await expect.element(journal).toHaveAttribute("aria-pressed", "false");

    await journal.click();

    await expect.element(journal).toHaveAttribute("aria-pressed", "true");
    expect(useInterfaceStore.getState().isJournalOpen).toBe(true);

    await journal.click();

    await expect.element(journal).toHaveAttribute("aria-pressed", "false");
    expect(useInterfaceStore.getState().isJournalOpen).toBe(false);
  });

  it("puts away the selected card to show the journal", async () => {
    const { clearSelection } = await startTestEngine();

    showWorld({ inspection: createAnimalInspection() });

    const screen = await render(<PanelBar />);

    await screen.getByRole("button", { name: "Journal" }).click();

    expect(clearSelection).toHaveBeenCalledOnce();
    expect(useInterfaceStore.getState().isJournalOpen).toBe(true);
  });

  it("shows and hides the map", async () => {
    useInterfaceStore.setState({ isMapOpen: false });

    const screen = await render(<PanelBar />);

    const map = screen.getByRole("button", { name: "Map" });

    await map.click();

    await expect.element(map).toHaveAttribute("aria-pressed", "true");
    expect(useInterfaceStore.getState().isMapOpen).toBe(true);
  });

  it("keeps the world views directly accessible and the secondary actions in the menu", async () => {
    const screen = await render(<PanelBar />);

    const panels = screen.getByRole("navigation", { name: "Panels" });
    const views = panels.getByRole("group", { name: "World Views" });
    const more = panels.getByRole("button", { name: "More Options" });

    await expect.element(views.getByRole("button", { name: "Journal" })).toBeVisible();
    await expect.element(views.getByRole("button", { name: "Map" })).toBeVisible();
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();

    more.element().focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(screen.getByRole("menuitem", { name: "Settings" })).toHaveFocus();
    await expect.element(screen.getByRole("menuitem", { name: "Journal" })).not.toBeInTheDocument();
    await expect.element(screen.getByRole("menuitemcheckbox", { name: "Map" })).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(more).toHaveFocus();
  });

  it("reopens the last settings section", async () => {
    useInterfaceStore.setState({ settingsTab: "island" });

    const screen = await render(<PanelBar />);

    await screen.getByRole("button", { name: "More Options" }).click();
    await screen.getByRole("menuitem", { name: "Settings" }).click();

    const state = useInterfaceStore.getState();

    expect(state.isSettingsOpen).toBe(true);
    expect(state.settingsTab).toBe("island");
  });
});
