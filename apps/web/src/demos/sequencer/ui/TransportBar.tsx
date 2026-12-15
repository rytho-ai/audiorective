import { useValue } from "@audiorective/react";
import { useEngine } from "../audio/engine";

export function TransportBar() {
  const { core, machine } = useEngine();
  const state = useValue(machine.state);
  const bpm = useValue(machine.bpm);
  const swing = useValue(machine.swing);

  const playing = state === "playing";

  // `autoStart` would resume the context on this same click anyway, but doing it
  // here first removes the ordering question: the transport never anchors itself
  // to a suspended context's frozen `currentTime`. Both paths are idempotent.
  async function toggle() {
    if (playing) {
      machine.stop();
      return;
    }
    await core.resume();
    machine.play();
  }

  return (
    <div className="demo-row">
      <button type="button" className="is-primary" onClick={() => void toggle()}>
        {playing ? "Stop" : "Play"}
      </button>
      <span className="demo-spacer" />
      <label>
        Tempo
        <input
          type="range"
          min={40}
          max={220}
          step={1}
          value={Math.round(bpm)}
          aria-label="Tempo"
          onChange={(e) => {
            // A plain Param write -- the beat axis re-derives from here on,
            // mid-playback, with nothing to reschedule by hand.
            machine.bpm.value = Number(e.target.value);
          }}
        />
        <output>{Math.round(bpm)} BPM</output>
      </label>
      <label>
        Swing
        <input
          type="range"
          min={0}
          max={60}
          step={1}
          value={Math.round(swing * 100)}
          aria-label="Swing"
          onChange={(e) => {
            machine.swing.value = Number(e.target.value) / 100;
          }}
        />
        <output>{Math.round(swing * 100)}%</output>
      </label>
    </div>
  );
}
