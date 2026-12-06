import { useState } from "react";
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

function Hint() {
  const { core } = useEngine();
  const state = useValue<AudioContextState>(core.state);
  if (state === "running") return null;
  return <p className="app__hint">Press Play to enable audio</p>;
}

export function Transport() {
  const { core, chain: chainCell } = useEngine();
  const chain = useValue(chainCell);
  const playing = useValue(chain.deck.cells.isPlaying);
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
      // Deferred so the browser has started the download before the URL it points to is revoked.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="transport">
      <Hint />
      <div className="transport__row">
        <button className="transport__button transport__button--primary" onClick={() => void togglePlay()}>
          {playing ? "Stop" : "Play"}
        </button>

        <div className="transport__pads">
          {PADS.map((pad) => (
            <button key={pad.id} className="transport__pad" onClick={() => chain.hit(pad.id)} aria-label={`Hit ${pad.label}`}>
              {pad.label}
            </button>
          ))}
        </div>

        <button className="transport__button transport__button--export" onClick={() => void handleExport()} disabled={exporting}>
          {exporting ? "Rendering…" : "Export 4 bars"}
        </button>
      </div>

      {exportError && <p className="transport__error">{exportError}</p>}
    </div>
  );
}
