import type { EngineHandle } from "../game/engine-handle.ts";
import type { SimulationCommand } from "../simulation/commands.ts";
import { useEngineStore } from "./engine-store.ts";

export function currentEngine(): EngineHandle | null {
  const { status } = useEngineStore.getState();

  return status.kind === "ready" ? status.engine : null;
}

export function useEngine(): EngineHandle | null {
  return useEngineStore((state) => {
    return state.status.kind === "ready" ? state.status.engine : null;
  });
}

export function sendCommand(command: SimulationCommand): void {
  currentEngine()?.session.send(command);
}
