import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { startTestEngine } from "../testing/engine-fixtures.ts";
import { createCalendar, createTribe, createWeather, showWorld } from "../testing/world-fixtures.ts";
import { CompactClock, WorldStatus } from "./world-status.tsx";

describe("world status", () => {
  it("stays empty until the first frame arrives", async () => {
    const screen = await render(<WorldStatus />);

    expect(screen.container).toBeEmptyDOMElement();
  });

  it("shows the clock, the calendar, the weather and the population", async () => {
    showWorld({
      calendar: createCalendar({ dayOfSeason: 2, hours: 18.5, seasonName: "Autumn", year: 3 }),
      tribes: [createTribe({ population: 23 })],
      weather: createWeather({ name: "Rain", windSpeed: 21.6 }),
    });

    const screen = await render(<WorldStatus />);

    await expect.element(screen.getByText("18:30")).toBeVisible();
    await expect.element(screen.getByText("Autumn · Day 2 · Year 3")).toBeInTheDocument();
    await expect.element(screen.getByText("Rain")).toBeVisible();
    await expect.element(screen.getByText("22 km/h")).toBeInTheDocument();
    await expect.element(screen.getByText("23")).toBeVisible();
    await expect.element(screen.getByText("1 tribe")).toBeInTheDocument();
  });

  it("scrubs relative to the time on press and wraps through midnight", async () => {
    const { send } = await startTestEngine();

    showWorld({ calendar: createCalendar({ hours: 0.25 }), isPaused: true });

    const screen = await render(<WorldStatus />);
    const clock = screen.getByRole("slider", { name: "Island clock" });
    const { left, top, height } = screen.getByText("00:15").element().getBoundingClientRect();
    const x = Math.ceil(left) + 1;
    const y = Math.round(top + height / 2);

    await userEvent.pointer([{ coords: { x, y }, keys: "[MouseLeft]" }]);

    expect(send).not.toHaveBeenCalled();

    await userEvent.pointer([
      { coords: { x, y }, keys: "[MouseLeft>]" },
      { coords: { x: x - 10, y } },
      { coords: { x: x + 15, y } },
      "[/MouseLeft]",
      { coords: { x: x + 20, y } },
    ]);

    expect(send).toHaveBeenCalledWith({ hours: 1435 / 60, type: "setHours" });
    expect(send).toHaveBeenLastCalledWith({ hours: 0.75, type: "setHours" });
    await expect.element(clock).toHaveAttribute("aria-valuetext", "00:45");
  });

  it.each([
    { Clock: WorldStatus, layout: "full" },
    { Clock: CompactClock, layout: "compact" },
  ])("ignores drags from the date and beside the digits in the $layout clock", async ({ Clock }) => {
    const { send } = await startTestEngine();

    showWorld({ calendar: createCalendar({ hours: 10 }), isPaused: true });

    const screen = await render(<Clock />);
    const time = screen.getByText("10:00").element().getBoundingClientRect();
    const date = screen.getByText("Day 1", { exact: false }).element().getBoundingClientRect();
    const x = Math.ceil(time.left) + 1;
    const y = Math.round(time.top + time.height / 2);

    const besideTime = { x: Math.floor(date.right) - 1, y };
    const onDate = { x: Math.round(date.left + date.width / 2), y: Math.round(date.top + date.height / 2) };

    await userEvent.pointer([
      { coords: besideTime, keys: "[MouseLeft>]" },
      { coords: { x, y } },
      "[/MouseLeft]",
      { coords: onDate, keys: "[MouseLeft>]" },
      { coords: { x, y } },
      "[/MouseLeft]",
    ]);

    expect(send).not.toHaveBeenCalled();
  });

  it("continues from the visible time when the clock advances during a drag", async () => {
    const { send } = await startTestEngine();

    showWorld({ calendar: createCalendar({ hours: 10 }) });

    const screen = await render(<WorldStatus />);
    const clock = screen.getByRole("slider", { name: "Island clock" });
    const { left, top, width, height } = screen.getByText("10:00").element().getBoundingClientRect();
    const x = Math.round(left + width / 2);
    const y = Math.round(top + height / 2);

    await userEvent.pointer([{ coords: { x, y }, keys: "[MouseLeft>]" }, { coords: { x: x + 10, y } }]);
    showWorld({ calendar: createCalendar({ hours: 12 }) });
    await expect.element(clock).toHaveAttribute("aria-valuetext", "12:00");

    await userEvent.pointer([{ coords: { x: x + 15, y } }, "[/MouseLeft]"]);

    expect(send).toHaveBeenLastCalledWith({ hours: 12 + 10 / 60, type: "setHours" });
  });
});

describe("compact clock", () => {
  it("shows the time with the season and the day", async () => {
    showWorld({ calendar: createCalendar({ dayOfSeason: 3, hours: 6.25, seasonName: "Winter" }) });

    const screen = await render(<CompactClock />);

    await expect.element(screen.getByText("06:15")).toBeVisible();
    await expect.element(screen.getByText("Winter ·")).toBeVisible();
    await expect.element(screen.getByText("Day 3", { exact: false })).toBeVisible();
  });

  it("adjusts the time by a minute with the arrow keys", async () => {
    const { send } = await startTestEngine();

    showWorld({ calendar: createCalendar({ hours: 6.25 }) });

    const screen = await render(<CompactClock />);
    const clock = screen.getByRole("slider", { name: "Island clock" });

    clock.element().focus();
    await userEvent.keyboard("{ArrowRight}");

    expect(send).toHaveBeenCalledExactlyOnceWith({ hours: 376 / 60, type: "setHours" });
    await expect.element(clock).toHaveAttribute("aria-valuetext", "06:16");
  });
});
