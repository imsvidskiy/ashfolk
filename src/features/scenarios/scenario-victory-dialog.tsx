import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useEffect, useRef, useState } from "react";
import { useLaunchStore } from "../../app/launch-store.ts";
import { useEngine } from "../../app/use-engine.ts";
import { TextButton } from "../../design/buttons.tsx";
import { cn } from "../../design/cn.ts";
import { GameIcon } from "../../design/game-icon.tsx";
import { Island } from "../../design/island.tsx";
import { DIALOG_BACKDROP, DIALOG_POPUP, DIALOG_VIEWPORT } from "../../design/styles.ts";
import { useLeaveWorld } from "../saves/use-leave-world.ts";
import { useWorldStore } from "../world/world-store.ts";
import { SCENARIO_ICONS } from "./scenario-icons.ts";

function useScenarioVictoryDialog() {
  const engine = useEngine();
  const session = engine === null ? null : engine.session;
  const scenario = useWorldStore((state) => {
    return state.snapshot === null ? null : state.snapshot.scenario;
  });
  const chooseWorld = useLaunchStore((state) => {
    return state.chooseWorld;
  });
  const leaveWorld = useLeaveWorld();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const wasPaused = useRef<boolean>(false);

  const outcomeKey = scenario !== null && scenario.outcome !== "playing" ? `${scenario.id}:${scenario.outcome}` : null;
  const isOpen = outcomeKey !== null && dismissedKey !== outcomeKey;

  useEffect(() => {
    if (session === null || !isOpen) {
      return;
    }

    wasPaused.current = session.frame.isPaused;
    session.send({ isPaused: true, type: "setPaused" });
  }, [isOpen, session]);

  function handleKeepPlaying(): void {
    if (outcomeKey !== null) {
      setDismissedKey(outcomeKey);
    }

    if (session !== null && !wasPaused.current) {
      session.send({ isPaused: false, type: "setPaused" });
    }
  }

  function handleChooseAnotherWorld(): void {
    if (outcomeKey !== null) {
      setDismissedKey(outcomeKey);
    }

    leaveWorld(chooseWorld);
  }

  return { handleChooseAnotherWorld, handleKeepPlaying, isOpen, scenario };
}

export function ScenarioVictoryDialog() {
  const { handleChooseAnotherWorld, handleKeepPlaying, isOpen, scenario } = useScenarioVictoryDialog();

  if (scenario === null || scenario.outcome === "playing") {
    return null;
  }

  const isVictory = scenario.outcome === "won";

  return (
    <AlertDialog.Root open={isOpen}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={DIALOG_BACKDROP} />

        <AlertDialog.Viewport className={DIALOG_VIEWPORT}>
          <AlertDialog.Popup className={cn(DIALOG_POPUP, "w-notice")}>
            <Island className="flex flex-col gap-5 p-5 sm:p-6">
              <div className="flex items-start gap-3.5">
                <span className="bg-dawn-soft grid size-12 shrink-0 place-items-center rounded-2xl">
                  <GameIcon name={SCENARIO_ICONS[scenario.id]} size={34} />
                </span>

                <div className="flex flex-col gap-1.5">
                  <span className="text-ink-muted text-2xs font-bold tracking-wider uppercase">
                    {isVictory ? "Scenario completed" : "Scenario ended"}
                  </span>

                  <AlertDialog.Title className="text-ink text-lg leading-tight font-bold">
                    {scenario.name}
                  </AlertDialog.Title>

                  <AlertDialog.Description className="text-ink-soft text-sm">
                    {isVictory
                      ? "Your clans fulfilled every goal of this scenario. You can keep shaping this island for as long as you wish."
                      : "Hardship overcame the scenario before its goals were met. You can keep watching the island or choose another world."}
                  </AlertDialog.Description>
                </div>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
                <TextButton onClick={handleChooseAnotherWorld} tone="quiet">
                  Choose another world
                </TextButton>

                <TextButton onClick={handleKeepPlaying} tone="accent">
                  Keep playing
                </TextButton>
              </div>
            </Island>
          </AlertDialog.Popup>
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
