import { currentEngine } from "../../app/use-engine.ts";
import { COMPACT_QUERY } from "../../design/use-media-query.ts";
import type { EngineHandle } from "../../game/engine-handle.ts";
import type { TribeSummary } from "../../simulation/frame.ts";
import { useInterfaceStore } from "../interface/interface-store.ts";

const FOCUS_DISTANCE = 260;

export function focusOnCamp(engine: EngineHandle, tribe: TribeSummary): void {
  engine.focusOn(tribe.campX, tribe.campZ, FOCUS_DISTANCE);
}

export function showTribe(engine: EngineHandle, tribe: TribeSummary): void {
  focusOnCamp(engine, tribe);
  engine.session.send({ selection: { id: tribe.id, kind: "tribe" }, type: "setSelection" });
}

export function focusTribe(tribe: TribeSummary): void {
  const engine = currentEngine();

  if (engine !== null) {
    showTribe(engine, tribe);
  }
}

export function showSpot(x: number, z: number): void {
  currentEngine()?.focusOn(x, z, FOCUS_DISTANCE);

  if (window.matchMedia(COMPACT_QUERY).matches) {
    useInterfaceStore.getState().closeJournal();
  }
}
