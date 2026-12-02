import { type ChangeEvent, type PointerEvent, useId, useLayoutEffect, useRef } from "react";
import { useSendCommand } from "../../app/use-engine.ts";
import { cn } from "../../design/cn.ts";
import { clockMinutes, formatClock } from "../../design/format.ts";
import { GameIcon } from "../../design/game-icon.tsx";
import type { GameIconName } from "../../design/game-icon-sources.ts";
import { useHeldDraft } from "../../design/use-held-draft.ts";
import type { CalendarView } from "../../simulation/nature/calendar.ts";

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_PIXEL = 2;

const RING_RADIUS = 21;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

interface ClockDrag {
  minute: number;
  readonly pointerId: number;
  x: number;
}

interface IslandClockProps {
  readonly calendar: CalendarView;
  readonly isCompact?: boolean;
}

function daylightIcon(hours: number): GameIconName {
  if (hours >= 5 && hours < 8) {
    return "sunrise";
  }

  if (hours >= 8 && hours < 18) {
    return "sun";
  }

  if (hours >= 18 && hours < 21) {
    return "sunset";
  }

  return "moon";
}

function DayRing({ hours }: { readonly hours: number }) {
  const elapsed = (RING_LENGTH * hours) / 24;

  return (
    <span className="relative grid size-12 shrink-0 place-items-center">
      <svg aria-hidden="true" className="absolute inset-0 -rotate-90" viewBox="0 0 48 48">
        <circle className="stroke-ink/8 fill-none" cx="24" cy="24" r={RING_RADIUS} strokeWidth="3" />

        <circle
          className="stroke-dawn fill-none"
          cx="24"
          cy="24"
          r={RING_RADIUS}
          strokeDasharray={`${elapsed} ${RING_LENGTH}`}
          strokeLinecap="round"
          strokeWidth="3"
        />
      </svg>

      <GameIcon name={daylightIcon(hours)} size={28} />
    </span>
  );
}

function useClockScrub(hours: number) {
  const send = useSendCommand();
  const [minute, hold] = useHeldDraft(clockMinutes(hours));
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<ClockDrag | null>(null);

  useLayoutEffect(() => {
    if (drag.current !== null) {
      drag.current.minute = minute;
    }
  }, [minute]);

  function changeMinute(next: number): void {
    hold(next);
    send({ hours: next / 60, type: "setHours" });
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    changeMinute(event.currentTarget.valueAsNumber);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || !event.isPrimary || drag.current !== null) {
      return;
    }

    event.preventDefault();
    input.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { minute, pointerId: event.pointerId, x: event.clientX };
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    const gesture = drag.current;

    if (gesture === null || gesture.pointerId !== event.pointerId) {
      return;
    }

    const delta = Math.trunc((event.clientX - gesture.x) * MINUTES_PER_PIXEL);

    if (delta === 0) {
      return;
    }

    gesture.x += delta / MINUTES_PER_PIXEL;
    gesture.minute = (((gesture.minute + delta) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    changeMinute(gesture.minute);
  }

  function handleDragEnd(event: PointerEvent<HTMLDivElement>): void {
    if (drag.current?.pointerId === event.pointerId) {
      drag.current = null;
    }
  }

  return { handleDragEnd, handleChange, handlePointerDown, handlePointerMove, input, minute };
}

export function IslandClock({ calendar, isCompact = false }: IslandClockProps) {
  const { handleDragEnd, handleChange, handlePointerDown, handlePointerMove, input, minute } = useClockScrub(
    calendar.hours
  );
  const dateId = useId();
  const hours = minute / 60;
  const clock = formatClock(hours);

  return (
    <div className={cn("flex items-center", isCompact ? "@container min-w-0 flex-1 gap-2" : "gap-3")}>
      {isCompact ? <GameIcon className="@max-[6.5rem]:hidden" name={daylightIcon(hours)} /> : <DayRing hours={hours} />}

      <div className={cn("flex min-w-0 flex-col leading-none", { "gap-1": !isCompact })}>
        <div
          className={cn(
            "has-focus-visible:ring-dawn text-ink relative cursor-ew-resize touch-none self-start rounded-sm font-semibold tabular-nums select-none has-focus-visible:ring-2",
            isCompact ? "text-sm" : "text-2xl"
          )}
          onLostPointerCapture={handleDragEnd}
          onPointerCancel={handleDragEnd}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handleDragEnd}
          title="Drag left or right to change the time of day"
        >
          {clock}

          <input
            aria-describedby={dateId}
            aria-label="Island clock"
            aria-valuetext={clock}
            className="pointer-events-none absolute inset-0 m-0 size-full opacity-0"
            max={MINUTES_PER_DAY - 1}
            min={0}
            onChange={handleChange}
            ref={input}
            type="range"
            value={minute}
          />
        </div>

        <span className={cn("text-ink-muted", isCompact ? "text-2xs truncate" : "text-xs")} id={dateId}>
          <span className={isCompact ? "@max-[5rem]:hidden" : undefined}>{calendar.seasonName} · </span>
          Day {calendar.dayOfSeason}
          {isCompact ? null : ` · Year ${calendar.year}`}
        </span>
      </div>
    </div>
  );
}
