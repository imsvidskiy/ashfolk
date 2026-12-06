import { Menu } from "@base-ui/react/menu";
import { BookOpen, Check, Download, Ellipsis, Map as MapIcon, Menu as MenuIcon, Settings } from "lucide-react";
import { type ReactNode, useCallback } from "react";
import { IconButton } from "../../design/buttons.tsx";
import { cn } from "../../design/cn.ts";
import { MENU_ITEM, MENU_POPUP } from "../../design/styles.ts";
import { useInstall } from "../install/install-store.ts";
import { useSidePanel } from "../journal/use-side-panel.ts";
import { useInterfaceStore } from "./interface-store.ts";
import { useFullscreen } from "./use-fullscreen.ts";

const GROUP_LABEL = "text-ink-muted px-2.5 pt-1.5 pb-1 text-xs font-semibold";
const SEPARATOR = "border-line mx-2 my-1.5 border-t";

interface MenuEntryProps {
  readonly children: ReactNode;
  readonly icon: ReactNode;
  readonly onClick: () => void;
}

function MenuEntry({ children, icon, onClick }: MenuEntryProps) {
  return (
    <Menu.Item className={MENU_ITEM} onClick={onClick}>
      <span className="text-ink-soft">{icon}</span>

      {children}
    </Menu.Item>
  );
}

function WorldViews() {
  const { openJournal } = useSidePanel();
  const isMapOpen = useInterfaceStore((state) => {
    return state.isMapOpen;
  });
  const toggleMap = useInterfaceStore((state) => {
    return state.toggleMap;
  });

  const handleJournal = useCallback(() => {
    openJournal("tribes");
  }, [openJournal]);

  return (
    <>
      <Menu.Group>
        <Menu.GroupLabel className={GROUP_LABEL}>World Views</Menu.GroupLabel>

        <MenuEntry icon={<BookOpen aria-hidden="true" size={17} />} onClick={handleJournal}>
          Journal
        </MenuEntry>

        <Menu.CheckboxItem checked={isMapOpen} className={MENU_ITEM} closeOnClick onCheckedChange={toggleMap}>
          <MapIcon aria-hidden="true" className="text-ink-soft" size={17} />
          Map
          <Menu.CheckboxItemIndicator className="text-dawn ml-auto">
            <Check aria-hidden="true" size={16} />
          </Menu.CheckboxItemIndicator>
        </Menu.CheckboxItem>
      </Menu.Group>

      <Menu.Separator className={SEPARATOR} />
    </>
  );
}

function FullscreenEntry() {
  const { canGoFullscreen, icon: Icon, label, toggleFullscreen } = useFullscreen();

  if (!canGoFullscreen) {
    return null;
  }

  return (
    <MenuEntry icon={<Icon aria-hidden="true" size={17} />} onClick={toggleFullscreen}>
      {label}
    </MenuEntry>
  );
}

function InstallEntry() {
  const { canInstall, install } = useInstall();

  if (!canInstall) {
    return null;
  }

  return (
    <>
      <Menu.Separator className={SEPARATOR} />

      <Menu.Group aria-label="App Installation">
        <MenuEntry icon={<Download aria-hidden="true" size={17} />} onClick={install}>
          Install the App
        </MenuEntry>
      </Menu.Group>
    </>
  );
}

export function GameMenu({ isCompact = false }: { readonly isCompact?: boolean }) {
  const openSettings = useInterfaceStore((state) => {
    return state.openSettings;
  });
  const Icon = isCompact ? MenuIcon : Ellipsis;
  const label = isCompact ? "Menu" : "More Options";

  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          <IconButton
            className="aria-expanded:bg-paper-hover aria-expanded:text-ink"
            icon={<Icon aria-hidden="true" size={19} />}
            label={label}
            title={label}
          />
        }
      />

      <Menu.Portal>
        <Menu.Positioner align="end" className="z-50" sideOffset={10}>
          <Menu.Popup
            className={cn(MENU_POPUP, "max-h-(--available-height) min-w-48 overflow-y-auto overscroll-contain")}
          >
            {isCompact ? <WorldViews /> : null}

            <Menu.Group aria-label="Game Controls">
              {isCompact ? <Menu.GroupLabel className={GROUP_LABEL}>Game Controls</Menu.GroupLabel> : null}

              <MenuEntry icon={<Settings aria-hidden="true" size={17} />} onClick={openSettings}>
                Settings
              </MenuEntry>

              <FullscreenEntry />
            </Menu.Group>

            <InstallEntry />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
