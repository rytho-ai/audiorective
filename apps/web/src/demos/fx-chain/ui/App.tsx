import { EngineProvider } from "../audio/engine";
import type { FxChain } from "../audio/FxChain";
import { GraphReadout } from "./GraphReadout";
import { Meter } from "./Meter";
import { Module, type ModuleSpec } from "./Module";
import { Transport } from "./Transport";
import "./styles.css";

const insertSpecs: { key: string; title: string; pick: (chain: FxChain) => ModuleSpec }[] = [
  {
    key: "pitchShift",
    title: "Pitch shift",
    pick: (chain) => ({
      fader: { label: "Wet", param: chain.inserts.pitchShift.params.wet, min: 0, max: 1, step: 0.01 },
      knob: { label: "Pitch", param: chain.inserts.pitchShift.params.pitch, min: -24, max: 24, step: 1, format: (v) => `${v > 0 ? "+" : ""}${v} st` },
      latency: chain.inserts.pitchShift.latency,
      engine: chain.inserts.pitchShift.engine,
    }),
  },
  {
    key: "filter",
    title: "Filter",
    pick: (chain) => ({
      fader: { label: "Wet", param: chain.inserts.filter.params.wet, min: 0, max: 1, step: 0.01 },
      knob: { label: "Frequency", param: chain.inserts.filter.params.frequency, min: 20, max: 20000, step: 10, format: (v) => `${Math.round(v)} Hz` },
      latency: chain.inserts.filter.latency,
    }),
  },
  {
    key: "frequencyShifter",
    title: "Frequency shift",
    pick: (chain) => ({
      fader: { label: "Wet", param: chain.inserts.frequencyShifter.params.wet, min: 0, max: 1, step: 0.01 },
      knob: { label: "Shift", param: chain.inserts.frequencyShifter.params.frequency, min: -2000, max: 2000, step: 10, format: (v) => `${v} Hz` },
      latency: chain.inserts.frequencyShifter.latency,
    }),
  },
  {
    key: "distortion",
    title: "Distortion",
    pick: (chain) => ({
      fader: { label: "Wet", param: chain.inserts.distortion.params.wet, min: 0, max: 1, step: 0.01 },
      knob: { label: "Drive", param: chain.inserts.distortion.params.distortion, min: 0, max: 1, step: 0.01, format: (v) => v.toFixed(2) },
      latency: chain.inserts.distortion.latency,
    }),
  },
  {
    key: "phaser",
    title: "Phaser",
    pick: (chain) => ({
      fader: { label: "Wet", param: chain.inserts.phaser.params.wet, min: 0, max: 1, step: 0.01 },
      knob: { label: "Rate", param: chain.inserts.phaser.params.frequency, min: 0, max: 20, step: 0.1, format: (v) => `${v.toFixed(1)} Hz` },
      latency: chain.inserts.phaser.latency,
    }),
  },
];

const sendSpecs: { key: string; title: string; pick: (chain: FxChain) => ModuleSpec }[] = [
  {
    key: "delay",
    title: "Delay send",
    pick: (chain) => ({
      fader: { label: "Send", param: chain.sends.delay.send.params.gain, min: 0, max: 1, step: 0.01 },
      knob: {
        label: "Time",
        param: chain.sends.delay.effect.params.delayTime,
        min: 0,
        max: 1,
        step: 0.01,
        format: (v) => `${(v * 1000).toFixed(0)} ms`,
      },
      latency: chain.sends.delay.effect.latency,
    }),
  },
  {
    key: "reverb",
    title: "Reverb send",
    pick: (chain) => ({
      fader: { label: "Send", param: chain.sends.reverb.send.params.gain, min: 0, max: 1, step: 0.01 },
      latency: chain.sends.reverb.effect.latency,
    }),
  },
];

export function App() {
  return (
    <EngineProvider>
      <main className="app">
        <header className="app__header">
          <h1 className="app__title">FX Chain</h1>
          <p className="app__subtitle">
            <code>@audiorective/effects</code> — five inserts, two sends, and a compensated signal graph
          </p>
        </header>

        <Transport />

        <div className="chain">
          {insertSpecs.map((spec) => (
            <Module key={spec.key} title={spec.title} pick={spec.pick} />
          ))}
          {sendSpecs.map((spec) => (
            <Module key={spec.key} title={spec.title} pick={spec.pick} />
          ))}
          <Meter
            title="Compressor"
            pick={(chain) => ({
              reduction: chain.compressor.cells.reduction,
              threshold: { param: chain.compressor.params.threshold, min: -100, max: 0 },
            })}
          />
          <Meter
            title="Limiter"
            pick={(chain) => ({
              reduction: chain.limiter.cells.reduction,
              threshold: { param: chain.limiter.params.threshold, min: -100, max: 0 },
            })}
          />
        </div>

        <GraphReadout />

        <footer className="app__footer">
          Every insert's wet fader crossfades a compensated dry arm against the effect — the graph solver delays the dry path to match, so 0 and 1
          never phase against each other, only the mix in between changes.
        </footer>
      </main>
    </EngineProvider>
  );
}
