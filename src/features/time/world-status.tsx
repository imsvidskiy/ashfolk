import type { WeatherKind } from "../../content/weather.ts";
import { GameIcon } from "../../design/game-icon.tsx";
import type { GameIconName } from "../../design/game-icon-sources.ts";
import { useWorldStore } from "../world/world-store.ts";
import { IslandClock } from "./island-clock.tsx";

const WEATHER_ICONS: Readonly<Record<WeatherKind, GameIconName>> = {
  blizzard: "snow",
  clear: "clear",
  cloudy: "cloud",
  fog: "fog",
  heat: "heat",
  overcast: "overcast",
  rain: "rain",
  snow: "snow-cloud",
  storm: "storm",
};

const CHIP_CLASS = "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-ink/5 pr-3 pl-1.5 text-ink text-sm";

function WeatherReading() {
  const weather = useWorldStore((state) => {
    return state.snapshot?.weather;
  });

  if (weather === undefined) {
    return null;
  }

  return (
    <span className={CHIP_CLASS}>
      <GameIcon name={WEATHER_ICONS[weather.kind]} size={22} />

      <span>{weather.name}</span>

      <span className="text-ink-muted text-xs tabular-nums">{Math.round(weather.windSpeed)} km/h</span>
    </span>
  );
}

function PopulationReading() {
  const population = useWorldStore((state) => {
    return state.snapshot?.tribes.reduce((total, tribe) => {
      return total + tribe.population;
    }, 0);
  });
  const tribeCount = useWorldStore((state) => {
    return state.snapshot?.tribes.length;
  });

  if (population === undefined || tribeCount === undefined) {
    return null;
  }

  const tribesLabel = tribeCount === 1 ? "1 tribe" : `${tribeCount} tribes`;

  return (
    <span className={CHIP_CLASS} title={`${population} people in ${tribesLabel}`}>
      <GameIcon name="population" size={22} />

      <span className="tabular-nums">{population}</span>

      <span className="text-ink-muted text-xs">{tribesLabel}</span>
    </span>
  );
}

function ClockReading({ isCompact = false }: { readonly isCompact?: boolean }) {
  const calendar = useWorldStore((state) => {
    return state.snapshot?.calendar;
  });

  if (calendar === undefined) {
    return null;
  }

  return <IslandClock calendar={calendar} isCompact={isCompact} />;
}

export function CompactClock() {
  return <ClockReading isCompact />;
}

export function WorldStatus() {
  const hasSnapshot = useWorldStore((state) => {
    return state.snapshot !== null;
  });

  if (!hasSnapshot) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <ClockReading />

      <div className="flex gap-1.5">
        <WeatherReading />

        <PopulationReading />
      </div>
    </div>
  );
}
