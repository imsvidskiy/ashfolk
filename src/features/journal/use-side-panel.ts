import { currentEngine } from "../../app/use-engine.ts";
import type { Inspection } from "../../simulation/inspection.ts";
import { type JournalTab, useInterfaceStore } from "../interface/interface-store.ts";
import { useWorldStore } from "../world/world-store.ts";

export type SidePanelView = "card" | "closed" | "journal";

function viewOf(inspection: Inspection | null, isJournalOpen: boolean): SidePanelView {
  if (inspection !== null) {
    return "card";
  }

  if (isJournalOpen) {
    return "journal";
  }

  return "closed";
}

function clearSelection(): void {
  currentEngine()?.clearSelection();
}

export function closeSidePanel(): void {
  clearSelection();
  useInterfaceStore.getState().closeJournal();
}

export function openJournal(tab: JournalTab): void {
  if (useWorldStore.getState().snapshot?.inspection !== null) {
    clearSelection();
  }

  useInterfaceStore.getState().openJournal(tab);
}

export function toggleJournal(): void {
  const { isJournalOpen, journalTab } = useInterfaceStore.getState();

  if (isJournalOpen) {
    closeSidePanel();

    return;
  }

  openJournal(journalTab);
}

export function useSidePanel() {
  const inspection = useWorldStore((state) => {
    return state.snapshot === null ? null : state.snapshot.inspection;
  });
  const isJournalOpen = useInterfaceStore((state) => {
    return state.isJournalOpen;
  });

  return {
    back: clearSelection,
    close: closeSidePanel,
    inspection,
    isJournalOpen,
    view: viewOf(inspection, isJournalOpen),
  };
}
