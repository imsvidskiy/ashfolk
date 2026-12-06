import { sendCommand } from "../../app/use-engine.ts";
import { SEASONS } from "../../content/seasons.ts";
import { ChoiceField } from "../../design/choice-field.tsx";
import { clockMinutes, formatClockMinutes, MINUTES_PER_DAY } from "../../design/format.ts";
import { RangeField } from "../../design/range-field.tsx";
import { ToggleField } from "../../design/toggle-field.tsx";
import {
  type CalendarView,
  MAXIMUM_DAY_SECONDS,
  MAXIMUM_DAYS_PER_SEASON,
  MINIMUM_DAY_SECONDS,
  MINIMUM_DAYS_PER_SEASON,
} from "../../simulation/nature/calendar.ts";
import { useWorldStore } from "../world/world-store.ts";
import { FIELD_GRID, SettingsGroup } from "./settings-group.tsx";

const SEASON_OPTIONS = SEASONS.map((season, index) => {
  return { label: season, value: String(index) };
});

function handleTimeChange(minutes: number): void {
  sendCommand({ hours: minutes / 60, type: "setHours" });
}

function handleSeasonChange(value: string): void {
  sendCommand({ season: Number(value), type: "setSeason" });
}

function handleDayLengthChange(seconds: number): void {
  sendCommand({ seconds, type: "setDaySeconds" });
}

function handleSeasonLengthChange(days: number): void {
  sendCommand({ days, type: "setDaysPerSeason" });
}

function handleFrozenChange(isFrozen: boolean): void {
  sendCommand({ isFrozen, type: "setTimeFrozen" });
}

function TimeSettings({ calendar }: { readonly calendar: CalendarView }) {
  return (
    <>
      <SettingsGroup description="Move the sun and pick the season." title="Today">
        <RangeField
          format={formatClockMinutes}
          label="Time of Day"
          maximum={MINUTES_PER_DAY - 1}
          minimum={0}
          onChange={handleTimeChange}
          step={1}
          value={clockMinutes(calendar.hours)}
        />

        <ChoiceField
          label="Season"
          onChange={handleSeasonChange}
          options={SEASON_OPTIONS}
          value={String(Math.floor(calendar.season) % SEASONS.length)}
        />

        <ToggleField
          description="Keep the sun where it is while life goes on."
          isChecked={calendar.isTimeFrozen}
          label="Stop the Clock"
          onChange={handleFrozenChange}
        />
      </SettingsGroup>

      <SettingsGroup description="How long days and seasons last at normal speed." title="Calendar">
        <div className={FIELD_GRID}>
          <RangeField
            description="Real seconds in one day at normal speed."
            format="seconds"
            label="Day Length"
            maximum={MAXIMUM_DAY_SECONDS}
            minimum={MINIMUM_DAY_SECONDS}
            onChange={handleDayLengthChange}
            step={30}
            value={calendar.daySeconds}
          />

          <RangeField
            format="days"
            label="Season Length"
            maximum={MAXIMUM_DAYS_PER_SEASON}
            minimum={MINIMUM_DAYS_PER_SEASON}
            onChange={handleSeasonLengthChange}
            step={1}
            value={calendar.daysPerSeason}
          />
        </div>
      </SettingsGroup>
    </>
  );
}

export function TimeSection() {
  const calendar = useWorldStore((state) => {
    return state.snapshot?.calendar;
  });

  if (calendar === undefined) {
    return null;
  }

  return <TimeSettings calendar={calendar} />;
}
