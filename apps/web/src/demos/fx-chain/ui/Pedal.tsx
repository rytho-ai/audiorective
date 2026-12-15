import { useValue } from "@audiorective/react";
import type { FxChain } from "../audio/FxChain";
import { FX, type FxKey } from "../audio/fxParams";
import { EngineSwitch } from "./EngineSwitch";
import { Knob } from "./Knob";
import { PEDALS } from "./pedals";

/** One pedal: name and LED, two knobs, an On/Off footswitch, and (inserts only) reorder buttons. */
export function Pedal({
  id,
  chain,
  onMove,
  onRemove,
}: {
  id: FxKey;
  chain: FxChain;
  /** Absent for sends and the compressor: they sit in a fixed section, so there is nothing to reorder. */
  onMove?: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const spec = PEDALS[id];
  const fx = FX[id];
  const wet = fx.wet(chain);
  const on = useValue(wet) > 0;
  const a = fx.a(chain);
  const b = fx.b(chain);
  const av = useValue(a);
  const bv = useValue(b);
  return (
    <section className={`fx-pedal${on ? " is-on" : ""}`} aria-label={spec.name}>
      <header>
        <i className="fx-led" aria-hidden="true" />
        <h2>{spec.name}</h2>
        <button type="button" className="fx-mini" aria-label={`Remove ${spec.name}`} onClick={onRemove}>
          ×
        </button>
      </header>
      <div className="fx-knobs">
        <Knob axis={spec.a} value={av} onChange={(v) => (a.value = v)} />
        <Knob axis={spec.b} value={bv} onChange={(v) => (b.value = v)} />
      </div>
      {id === "pitchShift" && <EngineSwitch engine={chain.inserts.pitchShift.engine} />}
      <div className="fx-foot">
        {onMove && (
          <button type="button" className="fx-mini" aria-label={`Move ${spec.name} earlier`} onClick={() => onMove(-1)}>
            ←
          </button>
        )}
        <button type="button" className="fx-switch" aria-pressed={on} onClick={() => (wet.value = on ? 0 : fx.on)}>
          {on ? "On" : "Off"}
        </button>
        {onMove && (
          <button type="button" className="fx-mini" aria-label={`Move ${spec.name} later`} onClick={() => onMove(1)}>
            →
          </button>
        )}
      </div>
    </section>
  );
}
