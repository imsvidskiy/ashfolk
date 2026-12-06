import { BookOpen, Map as MapIcon } from "lucide-react";
import { TextButton } from "../../design/buttons.tsx";
import { Island } from "../../design/island.tsx";
import { WithTooltip } from "../../design/tooltip.tsx";
import { toggleJournal } from "../journal/use-side-panel.ts";
import { GameMenu } from "./game-menu.tsx";
import { useInterfaceStore } from "./interface-store.ts";

const VIEW_BUTTON =
  "h-10 gap-1.5 px-3 font-semibold aria-pressed:bg-dawn-soft aria-pressed:text-ink aria-pressed:[&_svg]:text-dawn pointer-coarse:h-11";

export function PanelBar() {
  const isJournalOpen = useInterfaceStore((state) => {
    return state.isJournalOpen;
  });
  const isMapOpen = useInterfaceStore((state) => {
    return state.isMapOpen;
  });
  const toggleMap = useInterfaceStore((state) => {
    return state.toggleMap;
  });

  return (
    <Island>
      <nav aria-label="Panels" className="flex h-12 items-center gap-1 px-1.5 pointer-coarse:h-13">
        <fieldset aria-label="World Views" className="flex items-center gap-0.5">
          <WithTooltip content="Tribes, relations and chronicle" side="bottom">
            <TextButton aria-pressed={isJournalOpen} className={VIEW_BUTTON} onClick={toggleJournal} tone="quiet">
              <BookOpen aria-hidden="true" size={17} />
              Journal
            </TextButton>
          </WithTooltip>

          <WithTooltip content="Map of the island" side="bottom">
            <TextButton aria-pressed={isMapOpen} className={VIEW_BUTTON} onClick={toggleMap} tone="quiet">
              <MapIcon aria-hidden="true" size={17} />
              Map
            </TextButton>
          </WithTooltip>
        </fieldset>

        <span aria-hidden="true" className="bg-line h-5 w-px" />

        <GameMenu />
      </nav>
    </Island>
  );
}
