import { useId } from "react";
import { useValue } from "@audiorective/react";
import type { Param, SchedulableParam } from "@audiorective/core";

/** One labelled range input bound to a param; the value reads out in mono beside the label. */
export function Slider({
  label,
  param,
  min,
  max,
  step,
  format,
}: {
  label: string;
  param: Param<number> | SchedulableParam;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}) {
  const value = useValue(param);
  const id = useId();
  return (
    <label className="fx-slider" htmlFor={id}>
      <span>
        {label}
        <output>{format(value)}</output>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          param.value = Number(e.target.value);
        }}
      />
    </label>
  );
}
