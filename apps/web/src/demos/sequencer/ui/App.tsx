import { useEffect, useState } from "react";
import { useValue } from "@audiorective/react";
import { EngineProvider, engine, useEngine } from "../audio/engine";
import { StepGrid } from "./StepGrid";
import { TransportBar } from "./TransportBar";
import { GraphDiagram } from "./GraphDiagram";
import { LatencyControls } from "./LatencyControls";
import { PATTERN_PRESETS } from "../audio/presets";
import "./styles.css";

/**
 * The latency lab renders only once the limiter's worklet has loaded and been
 * wired in. The sequencer above it does not wait: until then the machine
 * plays through the dry-only graph, exactly as if the limiter were bypassed.
 */
function LatencyLab() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    engine.ready.then(
      () => {
        if (!cancelled) setReady(true);
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="demo-block lab">
      <p className="demo-hint">
        The output splits into a limited path and a dry path; delay compensation (PDC) keeps them in sync as the graph rewires.
      </p>
      {error ? (
        <p className="demo-hint">Limiter failed to load: {error}</p>
      ) : !ready ? (
        <p className="demo-hint">Loading limiter…</p>
      ) : (
        <>
          <GraphDiagram />
          <LatencyControls />
        </>
      )}
    </div>
  );
}

function Presets() {
  const { machine } = useEngine();
  // re-derive whenever any track's hits change, so the pressed state drops on edit
  for (const track of machine.tracks) {
    useValue(track.pattern);
    useValue(track.velocity);
  }
  const current = machine.currentPresetId;
  return (
    <div className="demo-row presets" role="group" aria-label="Pattern presets">
      {PATTERN_PRESETS.map((preset) => (
        <button key={preset.id} type="button" aria-pressed={current === preset.id} onClick={() => machine.loadPreset(preset)}>
          {preset.label}
        </button>
      ))}
    </div>
  );
}

function Panel() {
  const { machine } = useEngine();
  const state = useValue(machine.state);
  const bar = useValue(machine.currentBar);
  const bpm = useValue(machine.bpm);
  const [labOpen, setLabOpen] = useState(false);

  return (
    <section className="demo-panel demo-panel--lead seq">
      <div className="demo-panel-header">
        <span>Step sequencer</span>
        <span className="demo-tool">Clock</span>
      </div>
      <TransportBar />
      <StepGrid />
      <Presets />
      <p className="demo-hint">Click a cell to add a hit; click again for soft, again to remove. M mutes a track.</p>
      <div className="demo-row">
        <button type="button" aria-expanded={labOpen} onClick={() => setLabOpen((open) => !open)}>
          {labOpen ? "Hide latency lab" : "Show latency lab"}
        </button>
      </div>
      {labOpen && <LatencyLab />}
      <div className="demo-readout">
        <span>{state}</span>
        <span>
          Bar {bar.bar + 1} : {Math.floor(bar.beatInBar) + 1} · {Math.round(bpm)} BPM
        </span>
      </div>
    </section>
  );
}

export function App() {
  return (
    <EngineProvider>
      <Panel />
    </EngineProvider>
  );
}
