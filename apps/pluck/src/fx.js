import { Channel, Filter, Compressor, FeedbackDelay, Distortion } from "@audiorective/effects";
import { Lfo } from "@audiorective/synth";
export async function effects(ctx, own = (node) => node) {
  const nodes = [],
    channels = [],
    modulations = [];
  function add(node) {
    nodes.push(node);
    return own(node);
  }
  const gain = (gain) => add(new Channel(ctx, { gain }));
  const filter = (type, frequency, Q = 0.7) => add(new Filter(ctx, { type, frequency, Q, wet: 1 }));
  function delay(delayTime, feedback, level, rate) {
    const echo = add(new FeedbackDelay(ctx, { delayTime, feedback, wet: 1 }));
    if (level) modulations.push({ echo, rate, level });
    return echo;
  }
  const input = gain(1),
    master = gain(0.65);
  const comp = add(new Compressor(ctx, { threshold: -7, ratio: 9, knee: 4, attack: 0.003, release: 0.13, makeup: 2.7, wet: 1 }));
  comp.connect(master);
  function voice() {
    const channel = gain(0);
    channel.connect(comp);
    channels.push(channel);
    return (...chain) =>
      chain.concat(channel).reduce((a, b) => {
        a.connect(b);
        return b;
      }, input);
  }
  voice()(gain(0.98));
  voice()(filter("lowpass", 1050, 1.25), delay(0.025, 0, 0.005, 1.2), gain(1.04));
  const silver = voice();
  silver(filter("highpass", 420), delay(0.0068, 0.72), gain(0.59));
  silver(filter("bandpass", 3400, 1.3), gain(0.41));
  const drive = add(new Distortion(ctx, { curve: (x) => Math.tanh(x * 8), distortion: 0, oversample: "2x", wet: 1 }));
  voice()(filter("lowpass", 3800), drive, filter("lowpass", 2300), gain(0.23));
  const plasma = voice();
  plasma(gain(0.63));
  plasma(filter("highpass", 280), delay(0.317, 0.48, 0.003, 2.2), gain(0.64));
  plasma(filter("bandpass", 2300, 0.55), delay(0.159, 0.25), gain(0.39));
  await Promise.all([Lfo.load(ctx), ...nodes.map((n) => n.ready)]);
  for (const { echo, rate, level } of modulations) {
    const lfo = add(new Lfo(ctx, { params: { rate, level } }));
    lfo.connect(echo.params.delayTime);
  }
  return {
    input: input.input,
    bus: input,
    master,
    choose(i) {
      channels.forEach((n, j) => n.params.gain.setTargetAtTime(+(i === j), ctx.currentTime, 0.016));
    },
    dispose() {
      nodes.reverse().forEach((n) => n.dispose());
    },
  };
}
