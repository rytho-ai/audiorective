// The page on its own: the same patch, played by audiorective.
import { patch, build } from "../patch";
import { OWN_MAX, peaksOf, type Own } from "./sound";
import { toNorm, toValue, type Events, type Host, type Knob } from "./host";

const TAPE = `registerProcessor("tape", class extends AudioWorkletProcessor {
  constructor() { super(); this.on = false; this.port.onmessage = (e) => { this.on = e.data; if (!e.data) this.port.postMessage(null); }; }
  process([i]) { if (this.on && i[0]) this.port.postMessage(i[0].map((x, k) => 0.5 * (x + (i[1] ?? i[0])[k]))); return true; }
});`;

export function webHost(knobs: Knob[], e: Events): Host {
  const values = knobs.map((k) => toNorm(k, k.def));
  e.knobs(values);
  const down = new Set<number>();
  let m: Record<string, any> | undefined;
  let starting: Promise<void> | undefined;
  let tape: AudioWorkletNode | undefined;
  let taped: Float32Array[] = [];
  let recording = false;
  const stop = () => {
    if (!recording) return;
    recording = false;
    tape!.port.postMessage(false);
  };
  let own: Own | undefined;
  const putOwn = () => {
    if (!own) return;
    const full = new Float32Array(OWN_MAX);
    full.set(own.data);
    m!.grains.params.ownLength.value = own.data.length;
    void m!.grains.tables.own.set(full);
  };
  const put = (i: number) => {
    const k = knobs[i]!;
    const [mod, key] = k.id.split(".") as [string, string];
    const v = toValue(k, values[i]!);
    m![mod].params[key].value = k.choices.length ? k.choices[v] : v;
  };
  const start = () =>
    (starting ??= (async () => {
      const context = new AudioContext({ latencyHint: "interactive" });
      const meter = new AnalyserNode(context, { fftSize: 2048 });
      meter.connect(context.destination);
      m = await build(patch, context, meter);
      putOwn();
      knobs.forEach((_, i) => put(i));
      await context.audioWorklet.addModule(URL.createObjectURL(new Blob([TAPE], { type: "text/javascript" })));
      tape = new AudioWorkletNode(context, "tape", { numberOfOutputs: 0 });
      meter.connect(tape);
      tape.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
        if (data) {
          taped.push(data);
          if (taped.length * 128 >= (OWN_MAX * context.sampleRate) / 48000) stop();
          return;
        }
        const all = new Float32Array(taped.length * 128);
        taped.forEach((x, i) => all.set(x, i * 128));
        taped = [];
        e.take(all, context.sampleRate);
      };
      const seen = new Map<string, number>();
      m.grains.state.subscribe((s: Record<string, number>) => {
        const fresh: [number, number][] = [];
        for (const k in s)
          if (seen.get(k) !== s[k]) {
            seen.set(k, s[k]!);
            fresh.push([+k.slice(1), s[k]!]);
          }
        if (fresh.length) e.grains(fresh);
      });
      const b = new Float32Array(meter.fftSize);
      setInterval(() => {
        meter.getFloatTimeDomainData(b);
        let p = 0;
        for (const x of b) p = Math.max(p, Math.abs(x));
        e.level(p);
      }, 33);
      await context.resume();
    })());
  return {
    set(i, v) {
      values[i] = v;
      if (m) put(i);
      e.knobs(values);
    },
    async record(on) {
      if (!on) return stop();
      await start();
      taped = [];
      recording = true;
      tape!.port.postMessage(true);
    },
    own(o) {
      own = o;
      if (m) putOwn();
      e.own(o.name, peaksOf(o.data));
    },
    async note(n, v) {
      if (v > 0) down.add(n);
      else down.delete(n);
      e.notes([...down]);
      await start();
      if (v > 0) {
        if (down.has(n)) m!.keys.noteOn(n, { velocity: v });
      } else m!.keys.noteOff(n);
    },
  };
}
