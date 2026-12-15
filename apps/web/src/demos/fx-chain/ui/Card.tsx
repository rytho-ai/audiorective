import { useState } from "react";
import { useValue } from "@audiorective/react";
import type { PitchShiftEngine } from "@audiorective/effects";
import type { Param, SchedulableParam, ReadonlyCell } from "@audiorective/core";
import type { FxChain } from "../audio/FxChain";
import { useEngine } from "../audio/engine";
import { Slider } from "./Slider";

type NumParam = Param<number> | SchedulableParam;
interface SliderSpec {
  label: string;
  param: NumParam;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
}

export interface CardSpec {
  sliders: SliderSpec[];
  /** Dynamics cards also show their live gain reduction. */
  reduction?: ReadonlyCell<number>;
  /** The pitch-shift card also switches its engine; the chain is rebuilt with every setting kept. */
  engine?: PitchShiftEngine;
}

const fixed2 = (v: number) => v.toFixed(2);

function Reduction({ cell }: { cell: ReadonlyCell<number> }) {
  const db = useValue(cell);
  return (
    <div className="fx-reduction" role="meter" aria-label="Gain reduction" aria-valuemin={-30} aria-valuemax={0} aria-valuenow={db}>
      <span>Reduction</span>
      <i>
        <b style={{ width: `${Math.min(100, Math.max(0, (db / -30) * 100))}%` }} />
      </i>
      <output>{db.toFixed(1)} dB</output>
    </div>
  );
}

/** Granular or stretch: a two-button switch that rebuilds the chain on the other engine. */
function EngineSwitch({ engine }: { engine: PitchShiftEngine }) {
  const { setEngine } = useEngine();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function swap(next: PitchShiftEngine) {
    if (next === engine || pending) return;
    setPending(true);
    setError(null);
    try {
      await setEngine(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Engine switch failed");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="fx-engine" role="group" aria-label="Pitch-shift engine">
      {(["granular", "stretch"] as const).map((id) => (
        <button key={id} type="button" aria-pressed={engine === id} disabled={pending} onClick={() => void swap(id)}>
          {id}
        </button>
      ))}
      {error && <output className="fx-engine-error">{error}</output>}
    </div>
  );
}

/** One effect card: mono uppercase title, its sliders, and a reduction meter on dynamics. */
export function Card({ title, pick }: { title: string; pick: (chain: FxChain) => CardSpec }) {
  const { chain: chainCell } = useEngine();
  const chain = useValue(chainCell);
  const spec = pick(chain);
  return (
    <section className="fx-card">
      <h2>{title}</h2>
      {spec.sliders.map((s) => (
        <Slider key={s.label} {...s} format={s.format ?? fixed2} />
      ))}
      {spec.reduction && <Reduction cell={spec.reduction} />}
      {spec.engine && <EngineSwitch engine={spec.engine} />}
    </section>
  );
}
