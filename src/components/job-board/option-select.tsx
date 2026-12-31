import type { ReactNode } from "react";

import type { FilterOption } from "./filter-model";

/** A labelled `<select>` that hands its typed option value to `onChange`. */
export function OptionSelect<Value extends string>({
  className,
  label,
  onChange,
  options,
  ...attributes
}: {
  "aria-label"?: string;
  className: string;
  id: string;
  label: ReactNode;
  name: string;
  onChange: (value: Value) => void;
  options: readonly FilterOption<Value>[];
  value: Value;
}) {
  return (
    <label className={className}>
      {label}
      <select
        {...attributes}
        onChange={(event) => {
          const option = options[event.currentTarget.selectedIndex];
          if (option) onChange(option.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}
