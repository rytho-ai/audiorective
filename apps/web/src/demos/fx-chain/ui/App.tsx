import { EngineProvider } from "../audio/engine";
import type { FxChain } from "../audio/FxChain";
import { Card, type CardSpec } from "./Card";
import { Transport } from "./Transport";
import "./styles.css";

const wet = (param: CardSpec["sliders"][number]["param"]) => ({ label: "Wet", param, min: 0, max: 1, step: 0.01 });

const cards: { title: string; pick: (chain: FxChain) => CardSpec }[] = [
  {
    title: "Pitch shift",
    pick: (c) => ({
      sliders: [
        wet(c.inserts.pitchShift.params.wet),
        { label: "Pitch", param: c.inserts.pitchShift.params.pitch, min: -24, max: 24, step: 1, format: (v) => `${v > 0 ? "+" : ""}${v} st` },
      ],
      engine: c.inserts.pitchShift.engine,
    }),
  },
  {
    title: "Filter",
    pick: (c) => ({
      sliders: [
        wet(c.inserts.filter.params.wet),
        { label: "Frequency", param: c.inserts.filter.params.frequency, min: 20, max: 20000, step: 10, format: (v) => `${Math.round(v)} Hz` },
      ],
    }),
  },
  {
    title: "Frequency shift",
    pick: (c) => ({
      sliders: [
        wet(c.inserts.frequencyShifter.params.wet),
        { label: "Shift", param: c.inserts.frequencyShifter.params.frequency, min: -2000, max: 2000, step: 10, format: (v) => `${v} Hz` },
      ],
    }),
  },
  {
    title: "Distortion",
    pick: (c) => ({
      sliders: [wet(c.inserts.distortion.params.wet), { label: "Drive", param: c.inserts.distortion.params.distortion, min: 0, max: 1, step: 0.01 }],
    }),
  },
  {
    title: "Phaser",
    pick: (c) => ({
      sliders: [
        wet(c.inserts.phaser.params.wet),
        { label: "Rate", param: c.inserts.phaser.params.frequency, min: 0, max: 20, step: 0.1, format: (v) => `${v.toFixed(1)} Hz` },
      ],
    }),
  },
  {
    title: "Delay send",
    pick: (c) => ({
      sliders: [
        { label: "Send", param: c.sends.delay.send.params.gain, min: 0, max: 1, step: 0.01 },
        { label: "Time", param: c.sends.delay.effect.params.delayTime, min: 0, max: 1, step: 0.01, format: (v) => `${(v * 1000).toFixed(0)} ms` },
      ],
    }),
  },
  {
    title: "Reverb send",
    pick: (c) => ({ sliders: [{ label: "Send", param: c.sends.reverb.send.params.gain, min: 0, max: 1, step: 0.01 }] }),
  },
  {
    title: "Compressor",
    pick: (c) => ({
      sliders: [{ label: "Threshold", param: c.compressor.params.threshold, min: -100, max: 0, step: 0.5, format: (v) => `${v.toFixed(1)} dB` }],
      reduction: c.compressor.cells.reduction,
    }),
  },
  {
    title: "Limiter",
    pick: (c) => ({
      sliders: [{ label: "Threshold", param: c.limiter.params.threshold, min: -100, max: 0, step: 0.5, format: (v) => `${v.toFixed(1)} dB` }],
      reduction: c.limiter.cells.reduction,
    }),
  },
];

export function App() {
  return (
    <EngineProvider>
      <section className="demo-panel demo-panel--lead">
        <div className="demo-panel-header">
          <span>Effects chain</span>
          <span className="demo-tool">FxChain · @audiorective/effects</span>
        </div>
        <Transport />
        <div className="fx-grid">
          {cards.map((card) => (
            <Card key={card.title} title={card.title} pick={card.pick} />
          ))}
        </div>
      </section>
    </EngineProvider>
  );
}
