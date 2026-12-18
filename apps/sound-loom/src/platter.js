import { RollingAudioBuffer } from "@audiorective/recorder";

// Retain the rendered signal, including reversals, in a bounded circular buffer.
class Platter extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.song = processorOptions.samples;
    this.ratio = processorOptions.rate / sampleRate;
    this.tape = new RollingAudioBuffer({ channels: 1, capacityFrames: sampleRate * 60 });
    this.pos = this.speed = this.target = this.tick = this.travel = this.amplitude = 0;
    this.run = this.touch = false;
    this.yarn = 0;
    this.needle = 0;
    this.blend = new Float64Array([1, 0, 0, 0, 0]);
    this.wood = this.body = this.chip = this.holdCount = 0;
    this.rounding = 1 - Math.exp((-2 * Math.PI * 1450) / sampleRate);
    this.grain = Math.max(2, Math.round(sampleRate / 6300));
    // Independent resonators. Keep the glass tail longer than the steel ring.
    this.steel = this.resonator(683, 0.064);
    this.crystal = [this.resonator(1175, 0.38), this.resonator(1760, 0.28)];
    this.mix = new Float64Array([1, 0, 0, 0]);
    this.slew = 1 - Math.exp(-1 / (sampleRate * 0.009));
    this.lowpass = 1 - Math.exp((-2 * Math.PI * 680) / sampleRate);
    this.low = this.warm = this.head = this.phase = 0;
    this.delay = new Float32Array(Math.round(sampleRate * 0.32));
    this.port.onmessage = ({ data: d }) => {
      if (d.type === "seek") this.pos = this.target = d.pos;
      if (d.type === "run") this.run = d.on;
      if (d.type === "close") this.closed = true;
      if (d.type === "needle") this.needle = d.index;
      if (d.type === "yarn") this.yarn = d.index;
      if (d.type === "key") {
        this.key = d.speed;
        this.heldFrames = 0;
      }
      if (d.type === "touch") {
        this.touch = d.on;
        this.target = this.pos;
      }
      if (d.type === "drag") this.target += d.delta;
      if (d.type === "clear") {
        this.tape.clear();
        this.travel = 0;
      }
      if (d.type === "take") {
        const [audio] = this.tape.latest(sampleRate * 60);
        this.port.postMessage({ audio, action: d.action }, [audio.buffer]);
      }
    };
  }
  resonator(frequency, decay) {
    const line = new Float32Array(Math.round(sampleRate / frequency));
    const feedback = Math.exp((-6.9 * line.length) / (decay * sampleRate));
    let pos = 0;
    return (x) => {
      const v = line[pos];
      line[pos] = x + feedback * v;
      pos = (pos + 1) % line.length;
      return v;
    };
  }
  texture(x) {
    const w = this.blend;
    for (let i = 0; i < 5; i++) w[i] += ((i === this.needle ? 1 : 0) - w[i]) * this.slew;
    this.wood += (x - this.wood) * this.rounding;
    this.body += (this.wood - this.body) * this.rounding;
    const edge = x - this.wood;
    const steel = 0.82 * x + 0.6 * edge + 0.31 * Math.tanh(this.steel(edge * w[2]));
    const sparkle = this.crystal[0](edge * w[3]) + this.crystal[1](edge * w[3]);
    const glass = 0.82 * x + 0.33 * Math.tanh(0.46 * sparkle);
    if (this.holdCount-- <= 0) {
      this.holdCount = this.grain - 1;
      this.chip = Math.round(Math.tanh(x * 1.55) * 32) / 32;
    }
    return w[0] * x + w[1] * 0.82 * Math.tanh(1.52 * this.body) + w[2] * steel + w[3] * glass + w[4] * (0.28 * x + 0.62 * this.chip);
  }
  // Crossfade before the recorder so a take retains the original performance.
  effect(x) {
    const w = this.mix,
      line = this.delay,
      h = this.head;
    for (let i = 0; i < 4; i++) w[i] += ((i === this.yarn ? 1 : 0) - w[i]) * this.slew;
    this.low += (x - this.low) * this.lowpass;
    this.warm += (this.low - this.warm) * this.lowpass;
    this.phase = (this.phase + 0.68 / sampleRate) % 1;
    const tap = h + line.length - sampleRate * (0.018 + 0.005 * Math.sin(2 * Math.PI * this.phase));
    const j = Math.floor(tap);
    const silk = line[j % line.length] * (1 - (tap - j)) + line[(j + 1) % line.length] * (tap - j);
    const echo = line[h];
    line[h] = x + echo * 0.43 * w[3];
    this.head = (h + 1) % line.length;
    const y = x * w[0] + (0.62 * x + 0.52 * silk) * w[1] + 0.68 * Math.tanh(this.warm * 2.3) * w[2] + (0.74 * x + 0.55 * echo) * w[3];
    return Math.max(-1, Math.min(1, y));
  }
  process(_, outputs) {
    const out = outputs[0][0],
      song = this.song;
    let captured = out.length;
    for (let i = 0; i < out.length; i++) {
      let desired = Number(this.run);
      if (this.touch) desired = Math.max(-6, Math.min(6, (this.target - this.pos) / (sampleRate * 0.014 * this.ratio)));
      else if (this.run && this.key) {
        // Count audio frames so acceleration is independent of key repeat and drawing speed.
        const t = Math.min(1, this.heldFrames++ / (2 * sampleRate));
        desired = this.key + (Math.sign(this.key) * 6 - this.key) * t * t * (3 - 2 * t);
      }
      this.speed += (desired - this.speed) * 0.006;
      if (!this.run && !this.touch && Math.abs(this.speed) < 0.001) {
        this.speed = 0;
        captured = i;
        break;
      }
      this.pos += this.speed * this.ratio;
      this.travel += Math.abs(this.speed) * this.ratio;
      const p = ((this.pos % song.length) + song.length) % song.length,
        j = Math.floor(p);
      const a = song[j] + (song[(j + 1) % song.length] - song[j]) * (p - j);
      out[i] = this.effect(this.texture(a * 0.84 * Math.min(1, Math.abs(this.speed) * 12)));
      this.amplitude = Math.max(this.amplitude, Math.abs(out[i]));
    }
    // A stop can finish partway through the block. Leave paused frames out of the take.
    if (captured) this.tape.write(captured === out.length ? out : out.subarray(0, captured));
    this.tick += out.length;
    if (this.tick >= sampleRate / 40) {
      this.port.postMessage({
        needle: this.needle,
        pen: this.yarn,
        pos: this.pos,
        speed: this.speed,
        travel: this.travel,
        written: this.tape.endFrame,
        amp: this.amplitude,
      });
      this.tick = this.amplitude = 0;
    }
    return !this.closed;
  }
}
registerProcessor("platter", Platter);
