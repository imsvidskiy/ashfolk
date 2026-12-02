import { Slider } from "@base-ui/react/slider";
import { useCallback, useId } from "react";
import type { ParameterUnit } from "../content/parameters.ts";
import { formatParameterValue } from "./format.ts";
import { useHeldDraft } from "./use-held-draft.ts";

interface RangeFieldProps {
  readonly description?: string | undefined;
  readonly format: ParameterUnit | ((value: number) => string);
  readonly label: string;
  readonly maximum: number;
  readonly minimum: number;
  readonly onChange: (value: number) => void;
  readonly step: number;
  readonly value: number;
}

export function RangeField({ description, format, label, maximum, minimum, onChange, step, value }: RangeFieldProps) {
  const labelId = useId();
  const [shown, hold] = useHeldDraft(value);
  const valueText = typeof format === "function" ? format(shown) : formatParameterValue(shown, format, step);

  const handleChange = useCallback(
    (next: number) => {
      hold(next);
      onChange(next);
    },
    [hold, onChange]
  );

  return (
    <div className="flex flex-col gap-1" title={description}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-ink font-medium" id={labelId}>
          {label}
        </span>

        <span className="text-ink-soft shrink-0 tabular-nums">{valueText}</span>
      </div>

      <Slider.Root
        aria-labelledby={labelId}
        max={maximum}
        min={minimum}
        onValueChange={handleChange}
        step={step}
        thumbAlignment="edge-client-only"
        value={shown}
      >
        <Slider.Control className="flex h-6 touch-none items-center select-none pointer-coarse:h-8">
          <Slider.Track className="bg-line h-1 w-full rounded-full">
            <Slider.Indicator className="bg-dawn rounded-full" />

            <Slider.Thumb
              aria-label={label}
              aria-valuetext={valueText}
              className="shadow-thumb has-focus-visible:ring-dawn bg-paper size-3.5 rounded-full transition-[scale,box-shadow] duration-100 has-focus-visible:ring-4 data-dragging:scale-115 pointer-coarse:size-5"
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
    </div>
  );
}
