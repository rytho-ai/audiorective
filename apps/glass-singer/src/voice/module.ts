// The singer as an audiorective module, live from MidiToCv or ahead of time from a plan.
import { defineModule, dsp, jack, param, renderOffline } from "@audiorective/core";
import { phrasePlan, type SongPlan } from "./plan.js";
import { packPlan, type Singer as SingerClass, type unpackPlan as Unpack } from "./singer.js";
import singerSource from "./singer.js?raw";

// these exist in the worklet, from the prelude; kernel functions are copied there as text
declare const Singer: typeof SingerClass;
declare const unpackPlan: typeof Unpack;
declare const sampleRate: number;

export const VOWEL_CHOICES = ["a", "e", "i", "o", "u", "ɑ", "ɛ", "ɔ", "ə"] as const;
/** Numbers one phrase's plan may take in the module's table (about 14 per gesture). */
export const PLAN_LENGTH = 65536;

/** One sample of the singer. A gate that rises starts a note, one that stays low ends it. */
export const kernel = dsp({
  prelude: singerSource.replace(/^export /gm, ""),
  tables: { plan: { length: PLAN_LENGTH } },
  state: () => ({
    singer: new Singer(sampleRate, "man"),
    body: 0,
    buf: new Float32Array(1),
    held: false,
    low: 0,
    midi: 0,
    serial: 0,
    sounding: false,
  }),
  sample({ inputs, outputs, params, state, tables, sampleRate, report }) {
    if (params.body !== state.body) {
      state.body = params.body;
      state.singer = new Singer(sampleRate, state.body ? "woman" : "man");
      state.serial = 0;
      state.held = false;
    }
    const s = state.singer;
    // a new serial in the table's fifth place is a new phrase: it starts now
    const serial = tables.plan.at(4);
    if (serial !== state.serial) {
      state.serial = serial;
      s.setScore(unpackPlan((i: number) => tables.plan.at(i)));
    }
    const high = inputs.gate > 0.5;
    s.live.vibrato = params.vibrato;
    const vowel = (["a", "e", "i", "o", "u", "ɑ", "ɛ", "ɔ", "ə"] as const)[params.vowel | 0]!;
    if (vowel !== s.live.vowel) s.vowel(vowel);
    if (high) {
      const midi = 60 + 12 * inputs.pitch;
      // a new note under a held one is legato: the singer goes over to it without a new onset
      if (!state.held || Math.abs(midi - state.midi) > 0.5) {
        state.held = true;
        state.midi = midi;
        s.noteOn({ midi, velocity: inputs.velocity || 0.8 });
      }
      state.low = 0;
    } else if (state.held && ++state.low > 0.006 * sampleRate) {
      // not at once: MidiToCv drops the gate for 4 ms at a new note under a held one, and that is no end of the breath
      state.held = false;
      s.noteOff();
    }
    state.buf[0] = 0;
    s.process(state.buf, 0, 1);
    outputs.out = state.buf[0]! * params.level;
    if (s.idle === state.sounding) {
      state.sounding = !s.idle;
      report({ sounding: state.sounding });
    }
  },
});

export const GlassSinger = defineModule({
  type: "glass-singer",
  title: "Glass singer",
  description: "A simulated larynx and airway that sings: held vowels from gate, pitch and velocity, or a planned phrase from its table.",
  params: {
    body: param.choice({ choices: ["man", "woman"], default: "man", label: "Singer" }),
    vowel: param.choice({ choices: VOWEL_CHOICES, default: "a", label: "Vowel" }),
    vibrato: param.number({ default: 32, min: 0, max: 100, unit: "ct", label: "Vibrato" }),
    level: param.number({ default: 1, min: 0, max: 1.5, label: "Level" }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", label: "Pitch", voices: true }),
    gate: jack.controlIn({ kind: "gate", label: "Gate", voices: true }),
    velocity: jack.controlIn({ label: "Velocity", voices: true }),
    out: jack.audioOut({ label: "Out" }),
  },
  dsp: kernel,
});

let serial = 0;

export interface RenderedPhrase {
  /** mono */
  buffer: AudioBuffer;
  /** where the buffer begins, seconds of song time */
  at: number;
}

/** Computes one breath of a song ahead of time. Play `buffer` at song time `at`. */
export async function renderPhrase(plan: SongPlan, i: number, options: { sampleRate?: number } = {}): Promise<RenderedPhrase> {
  const phrase = phrasePlan(plan, i);
  const buffer = await renderOffline({ seconds: phrase.seconds, channels: 1, sampleRate: options.sampleRate ?? 48000 }, async (context) => {
    await GlassSinger.load(context);
    const singer = new GlassSinger(context, { params: { body: plan.body } });
    const data = packPlan(phrase, PLAN_LENGTH);
    data[4] = ++serial;
    await singer.tables.plan.set(data, { fade: 0 });
    singer.output!.connect(context.destination);
  });
  return { buffer, at: phrase.start };
}
