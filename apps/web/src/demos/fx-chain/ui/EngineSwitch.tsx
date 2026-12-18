import { useState } from "react";
import type { PitchShiftEngine } from "@audiorective/effects";
import { useEngine } from "../audio/engine";

/** Granular or stretch: a two-button switch that rebuilds the chain on the other engine. */
export function EngineSwitch({ engine }: { engine: PitchShiftEngine }) {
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
