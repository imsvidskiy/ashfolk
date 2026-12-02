import { useCallback } from "react";
import type { ParameterField, ParameterValue } from "../../content/parameters.ts";
import { ChoiceField, type ChoiceOption } from "../../design/choice-field.tsx";
import { GameIcon } from "../../design/game-icon.tsx";
import type { GameIconName } from "../../design/game-icon-sources.ts";
import { RangeField } from "../../design/range-field.tsx";
import { ToggleField } from "../../design/toggle-field.tsx";

const OPTION_ICON_SIZE = 20;

type OptionIcons = Readonly<Record<string, GameIconName>>;

interface ParameterControlProps {
  readonly field: ParameterField;
  readonly onChange: (key: string, value: ParameterValue) => void;
  readonly optionIcons?: OptionIcons | undefined;
  readonly value: ParameterValue | undefined;
}

function withIcons(options: readonly ChoiceOption[], icons: OptionIcons | undefined): readonly ChoiceOption[] {
  if (icons === undefined) {
    return options;
  }

  return options.map((option) => {
    const icon = icons[option.value];

    if (icon === undefined) {
      return option;
    }

    return { ...option, icon: <GameIcon name={icon} size={OPTION_ICON_SIZE} /> };
  });
}

export function ParameterControl({ field, onChange, optionIcons, value }: ParameterControlProps) {
  const { metadata } = field;

  const handleChange = useCallback(
    (next: ParameterValue) => {
      onChange(field.key, next);
    },
    [field.key, onChange]
  );

  switch (metadata.kind) {
    case "choice":
      return (
        <ChoiceField
          description={metadata.description}
          label={metadata.label}
          onChange={handleChange}
          options={withIcons(metadata.options, optionIcons)}
          value={typeof value === "string" ? value : metadata.defaultValue}
        />
      );
    case "range":
      return (
        <RangeField
          description={metadata.description}
          format={metadata.unit}
          label={metadata.label}
          maximum={metadata.maximum}
          minimum={metadata.minimum}
          onChange={handleChange}
          step={metadata.step}
          value={typeof value === "number" ? value : metadata.defaultValue}
        />
      );
    case "toggle":
      return (
        <ToggleField
          description={metadata.description}
          isChecked={typeof value === "boolean" ? value : metadata.defaultValue}
          label={metadata.label}
          onChange={handleChange}
        />
      );
    default:
      return metadata satisfies never;
  }
}
