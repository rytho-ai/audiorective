import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { denorm, norm, type Axis } from "./pedals";

/** A drag-up/down knob (arrow keys too) over one axis; role=slider with the formatted value as its text. */
export function Knob({ axis, value, onChange }: { axis: Axis; value: number; onChange: (v: number) => void }) {
  const p = norm(axis, value);
  const drag = useRef<{ y: number; p0: number } | null>(null);
  const set = (np: number) => onChange(denorm(axis, Math.min(1, Math.max(0, np))));
  const text = axis.format(value);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, p0: p };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) set(drag.current.p0 + (drag.current.y - e.clientY) / 180);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    set(p + step);
  };
  return (
    <div
      className="fx-knob"
      role="slider"
      tabIndex={0}
      aria-label={axis.label}
      aria-valuemin={axis.min}
      aria-valuemax={axis.max}
      aria-valuenow={Number(value.toFixed(3))}
      aria-valuetext={text}
      style={{ "--p": p } as CSSProperties}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={key}
    >
      <div className="fx-dial">
        <i className="fx-tick" />
      </div>
      <span>{axis.label}</span>
      <output>{text}</output>
    </div>
  );
}
