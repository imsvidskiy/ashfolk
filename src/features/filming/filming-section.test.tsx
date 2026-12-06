import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { FILMING_OFF, FILMING_ON } from "../../game/filming.ts";
import { startTestEngine } from "../testing/engine-fixtures.ts";
import { FilmingSection } from "./filming-section.tsx";

describe("filming section", () => {
  it("stays empty until the engine starts", async () => {
    const screen = await render(<FilmingSection />);

    expect(screen.container).toBeEmptyDOMElement();
  });

  it("turns one optimization off from its switch", async () => {
    const { engine } = await startTestEngine();

    const screen = await render(<FilmingSection />);

    await screen.getByRole("switch", { name: "Shadows at Any Distance" }).click();

    expect(engine.filming.settings).toEqual({ ...FILMING_OFF, hasFarShadows: true });
    await expect.element(screen.getByRole("switch", { name: "Shadows at Any Distance" })).toBeChecked();
  });

  it("shows settings a recording script changed", async () => {
    const { engine } = await startTestEngine();

    const screen = await render(<FilmingSection />);

    engine.filming.set({ isInterfaceHidden: true });

    await expect.element(screen.getByRole("switch", { name: "Hide Interface" })).toBeChecked();
  });

  it("turns everything on and off at once", async () => {
    const { engine } = await startTestEngine();

    const screen = await render(<FilmingSection />);

    await screen.getByRole("button", { name: "All On" }).click();

    expect(engine.filming.settings).toEqual(FILMING_ON);

    await screen.getByRole("button", { name: "All Off" }).click();

    expect(engine.filming.settings).toEqual(FILMING_OFF);
  });
});
