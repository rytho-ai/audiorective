import { useEffect, useState } from "react";
import { effect as alienEffect } from "alien-signals";
import { useValue } from "@audiorective/react";
import type { DrumVoiceId } from "../../sequencer/audio/drumKit";
import { useEngine } from "../audio/engine";
import { exportBars, readSettings } from "../audio/exportBars";

const PADS: { id: DrumVoiceId; label: string }[] = [
  { id: "kick", label: "Kick" },
  { id: "snare", label: "Snare" },
  { id: "hat", label: "Hat" },
  { id: "clap", label: "Clap" },
];

/** Total path latency (arrival at the limiter output), re-read whenever the graph re-solves. */
function useTotalLatency() {
  const { core, chain: chainCell } = useEngine();
  const chain = useValue(chainCell);
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => {
    const refresh = () => {
      try {
        setMs((chain.graph.arrivalOf(chain.limiter) / chain.context.sampleRate) * 1000);
      } catch {
        setMs(null);
      }
    };
    const stop = alienEffect(() => {
      core.latency.$();
      refresh();
    });
    const interval = setInterval(refresh, 500);
    return () => {
      stop();
      clearInterval(interval);
    };
  }, [chain, core]);
  return ms;
}

/** Play, drum pads, export, and the status/latency readout. */
export function Transport() {
  const { core, chain: chainCell } = useEngine();
  const chain = useValue(chainCell);
  const playing = useValue(chain.deck.cells.isPlaying);
  const state = useValue<AudioContextState>(core.state);
  const latency = useTotalLatency();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function togglePlay() {
    await core.resume();
    if (playing) chain.stop();
    else chain.play();
  }

  async function handleExport() {
    setExporting(true);
    setExportError(null);
    try {
      const blob = await exportBars(4, 120, readSettings(chain), chain.deck.buffer);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "fx-chain.wav";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  const status = exportError ?? (exporting ? "Rendering" : playing ? "Playing" : state === "running" ? "Ready" : "Press Play");

  return (
    <>
      <div className="demo-row">
        <button type="button" className="is-primary" onClick={() => void togglePlay()}>
          {playing ? "Stop" : "Play"}
        </button>
        {PADS.map((pad) => (
          <button key={pad.id} type="button" onClick={() => chain.hit(pad.id)} aria-label={`Hit ${pad.label}`}>
            {pad.label}
          </button>
        ))}
        <span className="demo-spacer" />
        <button type="button" onClick={() => void handleExport()} disabled={exporting}>
          {exporting ? "Rendering…" : "Export 4 bars"}
        </button>
      </div>
      <div className="demo-readout">
        <output aria-live="polite">{status}</output>
        <output>{latency !== null ? `Latency ${latency.toFixed(1)} ms` : "Latency —"}</output>
      </div>
    </>
  );
}
