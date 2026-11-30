import type { ScenarioId } from "../../content/scenarios.ts";
import type { GameIconName } from "../../design/game-icon-sources.ts";

export const SCENARIO_ICONS: Readonly<Record<ScenarioId, GameIconName>> = {
  "fire-mountain": "volcano",
  "first-iron": "forge",
  "long-winter": "snow",
  "river-kingdoms": "bridge",
};
