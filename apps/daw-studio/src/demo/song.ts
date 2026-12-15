// Demo song: 12 tracks, 32 bars of 4/4 in C minor, one tempo change, sections, buses, scenes.
// Everything audible is synthesized on the page (see sounds.ts); deterministic.
import { Project, sessionFor } from "@audiorective/daw/project";
import type { SamplerZoneInput } from "@audiorective/daw/project";
import { PALETTE, setTrackColor } from "../colors";
import * as S from "./sounds";
import { loopRegionExt } from "../views/arrange/loop-region";

type Notes = Array<{ pitch: number; velocity: number; start: number; duration: number }>;
const BAR = 4; // beats per bar (4/4)

/** Chord roots in semitones above C, one per bar: Cm | Ab | Eb | Bb. */
const ROOT_OFFSET = [0, -4, 3, -2];
/** Mid-register voicings (MIDI) per bar of the 4-bar loop. */
const VOICING: number[][] = [
  [60, 63, 67, 70],
  [56, 60, 63, 67],
  [55, 58, 63, 67],
  [58, 62, 65, 69],
];

function note(pitch: number, start: number, duration: number, velocity = 0.85) {
  return { pitch, velocity, start, duration };
}

// ---------------------------------------------------------------- patterns

function drums(bars: number, variant: "A" | "B" | "C"): Notes {
  const r = S.rng(variant === "A" ? 101 : variant === "B" ? 202 : 303);
  const out: Notes = [];
  for (let b = 0; b < bars; b++) {
    const o = b * BAR;
    const v = () => 0.78 + r() * 0.2;
    if (variant === "C") for (let k = 0; k < 4; k++) out.push(note(36, o + k, 0.2, v()));
    else {
      out.push(note(36, o, 0.2, 1));
      out.push(note(36, o + 2.5, 0.2, v()));
      if (variant === "B" && b % 2 === 1) out.push(note(36, o + 3.5, 0.2, v()));
    }
    out.push(note(38, o + 1, 0.2, v()), note(38, o + 3, 0.2, v()));
    if (variant !== "A") out.push(note(39, o + 3, 0.2, 0.7));
    if (variant === "B" && b === bars - 1) for (let k = 0; k < 4; k++) out.push(note(41, o + 3 + k * 0.25, 0.2, 0.7 + k * 0.08));
  }
  return out;
}

function hats(bars: number, open: boolean): Notes {
  const r = S.rng(open ? 11 : 12);
  const out: Notes = [];
  for (let b = 0; b < bars; b++) {
    for (let k = 0; k < 8; k++) {
      const t = b * BAR + k * 0.5;
      if (open && k % 4 === 3) out.push(note(46, t, 0.4, 0.8));
      else out.push(note(42, t, 0.2, k % 2 === 0 ? 0.85 : 0.5 + r() * 0.15));
    }
  }
  return out;
}

function shaker(bars: number): Notes {
  const out: Notes = [];
  for (let b = 0; b < bars; b++) for (let k = 0; k < 16; k++) out.push(note(70, b * BAR + k * 0.25, 0.1, k % 4 === 2 ? 0.8 : 0.4));
  return out;
}

function percLoop(bars: number): Notes {
  const out: Notes = [];
  for (let b = 0; b < bars; b++) {
    out.push(note(37, b * BAR + 2.5, 0.1, 0.8), note(56, b * BAR + 3.75, 0.2, 0.6));
    if (b % 2 === 1) out.push(note(37, b * BAR + 1.75, 0.1, 0.6));
  }
  return out;
}

function bass(bars: number, drive: boolean): Notes {
  const out: Notes = [];
  for (let b = 0; b < bars; b++) {
    const root = 36 + ROOT_OFFSET[b % 4]!;
    const o = b * BAR;
    out.push(
      note(root, o, 0.9, 0.95),
      note(root, o + 1.5, 0.45, 0.8),
      note(root + (drive ? 12 : 0), o + 2, 0.45, 0.75),
      note(root, o + 3, 0.9, 0.85),
    );
    if (drive) out.push(note(root + 7, o + 2.5, 0.4, 0.7), note(root, o + 3.5, 0.4, 0.7));
  }
  return out;
}

function keys(bars: number, wide: boolean): Notes {
  const out: Notes = [];
  for (let b = 0; b < bars; b++) {
    const chord = VOICING[b % 4]!;
    const o = b * BAR;
    const stab = (t: number, d: number, vel: number) => {
      for (const p of chord) out.push(note(p, o + t, d, vel));
      if (wide) for (const p of chord.slice(0, 3)) out.push(note(p + 12, o + t, d, vel * 0.7));
    };
    stab(0, 1.4, 0.8);
    stab(1.5, 0.9, 0.65);
    stab(3, 0.9, 0.7);
  }
  return out;
}

function strings(bars: number): Notes {
  const out: Notes = [];
  for (let b = 0; b < bars; b++) for (const p of VOICING[b % 4]!.slice(0, 3)) out.push(note(p + 12, b * BAR, BAR - 0.1, 0.7));
  return out;
}

/** Four-bar C-minor melody, [pitch, start, dur] per note. */
const MELODY: Array<[number, number, number]> = [
  [67, 0, 1.5],
  [70, 1.5, 0.5],
  [72, 2, 1],
  [70, 3, 1],
  [68, 4, 2],
  [67, 6, 1],
  [63, 7, 1],
  [67, 8, 1.5],
  [70, 9.5, 0.5],
  [74, 10, 1],
  [72, 11, 1],
  [70, 12, 1],
  [67, 13, 1],
  [65, 14, 2],
];
function lead(bars: number, sparse: boolean): Notes {
  const out: Notes = [];
  for (let rep = 0; rep < bars / 4; rep++) {
    MELODY.forEach(([p, s, d], i) => {
      if (sparse && i % 2 === 1) return;
      out.push(note(p + (rep % 2 === 1 && s > 8 ? 2 : 0), rep * 16 + s, sparse ? d * 1.6 : d, 0.85));
    });
  }
  return out;
}

// ------------------------------------------------------------------- vocal

function vocalNotes(bars: number, bpmAt: (bar: number) => number, high: boolean): S.VocalNote[] {
  // phrase per 2 bars; times in seconds from the phrase start
  const lines: Array<Array<[number, number, number, string, string?]>> = [
    [
      [67, 0, 1.5, "o", "a"],
      [70, 1.5, 0.5, "e"],
      [72, 2, 1.5, "a", "o"],
      [70, 3.5, 1, "i"],
      [68, 4.5, 3, "o", "u"],
    ],
    [
      [67, 0, 1, "a"],
      [65, 1, 1, "e"],
      [63, 2, 1.5, "o", "a"],
      [65, 3.5, 0.5, "i"],
      [67, 4, 4, "a", "o"],
    ],
  ];
  const out: S.VocalNote[] = [];
  let tSec = 0;
  for (let b = 0; b < bars; b += 2) {
    const secPerBeat = 60 / bpmAt(b);
    const line = lines[(b / 2) % 2]!;
    for (const [m, s, d, v, to] of line) {
      const nn: S.VocalNote = { midi: m + (high ? 12 : 0), start: tSec + s * secPerBeat, dur: d * secPerBeat * 0.95, vowel: v };
      if (to) nn.to = to;
      out.push(nn);
    }
    tSec += 2 * BAR * secPerBeat;
  }
  return out;
}

function chopPcm(sr: number, bars: number, bpm: number): S.Pcm {
  const spb = 60 / bpm;
  const picks: Array<[number, string]> = [
    [72, "a"],
    [75, "o"],
    [79, "e"],
    [75, "a"],
    [72, "i"],
    [70, "o"],
    [74, "a"],
    [72, "u"],
  ];
  const notes: S.VocalNote[] = [];
  for (let k = 0; k < bars * 8; k++) {
    const [m, v] = picks[k % picks.length]!;
    if (k % 4 === 3) continue; // rests
    notes.push({ midi: m, start: k * 0.5 * spb, dur: 0.32 * spb, vowel: v });
  }
  return S.vocalPhrase(sr, notes, bars * BAR * spb, 17);
}

// -------------------------------------------------------------------- song

export function buildDemoSong(sampleRate: number): Project {
  const sr = sampleRate;
  // Audio-track PCM is band-limited, so it is synthesized at lower rates to keep the saved file small.
  const SR_PAD = 16000;
  const SR_SUB = 8000;
  const SR_VOX = 24000;
  const project = new Project({ title: "Demo song · C minor", bpm: 120, signature: [4, 4] });
  // One tempo change: 118 BPM from bar 25 (beat 96). Set first so audio clip seconds are exact.
  project.setTempoChanges([{ beat: 96, bpm: 118 }]);
  const sec = (beat: number) => project.tempoMap.beatToSeconds(beat);
  const bar = (n: number) => (n - 1) * BAR; // bar number -> beat
  const barLens = (fromBar: number, count: number) => Array.from({ length: count }, (_, i) => sec(bar(fromBar + i + 1)) - sec(bar(fromBar + i)));
  const bpmAtBar = (b: number) => (b >= 24 ? 118 : 120);

  const mk = (id: string, name: string, kind: "midi" | "audio", volume: number, color: string, pan = 0) => {
    const t = project.addTrack(name, kind, { id, volume, pan });
    setTrackColor(project, t.id, color);
    return t;
  };
  const drumsT = mk("drums", "Drums", "midi", 0.8, PALETTE.blue);
  const hatsT = mk("hats", "Hats", "midi", 0.5, PALETTE.blue, 0.15);
  const percT = mk("perc", "Perc", "midi", 0.55, PALETTE.green, -0.2);
  const bassT = mk("bass", "Bass", "midi", 0.85, PALETTE.amber);
  const subT = mk("sub", "Sub", "audio", 0.8, PALETTE.amber);
  const keysT = mk("keys", "Keys", "midi", 0.3, PALETTE.orange, -0.1);
  const padT = mk("pad", "Pad", "audio", 0.5, PALETTE.pink);
  const stringsT = mk("strings", "Strings", "midi", 0.4, PALETTE.pink, 0.1);
  const leadT = mk("lead", "Lead", "midi", 0.55, PALETTE.purple);
  const vocalT = mk("vocal", "Vocal", "audio", 0.6, PALETTE.cyan);
  const chopsT = mk("chops", "Vox chops", "audio", 0.5, PALETTE.cyan, 0.2);
  const fxT = mk("fx", "FX", "audio", 0.45, PALETTE.red);

  // --- saved samplers (the sound travels with the file)
  const kit = (...hits: Array<[number, string, S.Pcm, number?]>): SamplerZoneInput[] =>
    hits.map(([key, name, pcm, volume]) => ({
      id: `k${key}`,
      name,
      audio: { sampleRate: sr, channels: [pcm] },
      lowNote: key,
      highNote: key,
      volume: volume ?? 1,
      release: 0.05,
      ...(key === 42 || key === 46 ? { chokeGroup: "hat" } : {}),
    }));
  project.setTrackSampler(drumsT.id, {
    zones: kit([36, "Kick", S.kick(sr)], [38, "Snare", S.snare(sr)], [39, "Clap", S.clap(sr), 0.8], [41, "Tom", S.tom(sr), 0.9]),
  });
  project.setTrackSampler(hatsT.id, { zones: kit([42, "Closed hat", S.hat(sr, false)], [46, "Open hat", S.hat(sr, true)]) });
  project.setTrackSampler(percT.id, { zones: kit([37, "Rim", S.rim(sr)], [56, "Cowbell", S.cowbell(sr)], [70, "Shaker", S.shaker(sr)]) });
  const pitched = (id: string, name: string, pcm: S.Pcm, root: number, low: number, high: number, release: number) =>
    project.setTrackSampler(id, {
      zones: [{ id: "main", name, audio: { sampleRate: sr, channels: [pcm] }, rootNote: root, lowNote: low, highNote: high, release }],
    });
  pitched(bassT.id, "Bass", S.bassNote(sr), 36, 24, 60, 0.08);
  pitched(keysT.id, "Keys", S.keysNote(sr), 60, 48, 96, 0.4);
  pitched(stringsT.id, "Strings", S.stringsNote(sr), 60, 48, 96, 0.5);
  pitched(leadT.id, "Lead", S.leadNote(sr), 72, 60, 96, 0.25);

  // --- arrangement: MIDI clips (beats), linked copies for repeated patterns
  const clip = (trackId: string, name: string, startBar: number, bars: number, notes: Notes) =>
    project.addMidiClip(trackId, { duration: bars * BAR, notes }, bar(startBar), { name });
  const linked = (source: { id: string }, name: string, atBar: number) => {
    const c = project.duplicateClip(source.id, bar(atBar), { linked: true });
    project.setClipName(c.id, name);
    return c;
  };

  const beatA = clip(drumsT.id, "Beat A", 1, 8, drums(8, "A"));
  clip(drumsT.id, "Beat B", 9, 8, drums(8, "B"));
  clip(drumsT.id, "Beat C", 17, 8, drums(8, "C"));
  linked(beatA, "Beat A", 25);

  const hatsA = clip(hatsT.id, "Hats", 5, 4, hats(4, false));
  linked(hatsA, "Hats", 9);
  linked(hatsA, "Hats", 13);
  clip(hatsT.id, "Hats open", 17, 8, hats(8, true));
  linked(hatsA, "Hats", 25);

  clip(percT.id, "Shaker", 9, 4, shaker(4));
  clip(percT.id, "Perc loop", 17, 4, percLoop(4));

  const bassA = clip(bassT.id, "Bass", 9, 8, bass(8, false));
  clip(bassT.id, "Bass drive", 17, 8, bass(8, true));
  const bassOut = linked(bassA, "Bass", 25);
  project.resizeClip(bassOut.id, { end: bar(29) });

  const keysA = clip(keysT.id, "Keys", 1, 8, keys(8, false));
  linked(keysA, "Keys", 9);
  clip(keysT.id, "Keys wide", 17, 8, keys(8, true));
  linked(keysA, "Keys", 25);

  const stringsA = clip(stringsT.id, "Strings", 17, 8, strings(8));
  linked(stringsA, "Strings", 25);

  clip(leadT.id, "Lead in", 13, 4, lead(4, true));
  clip(leadT.id, "Lead", 17, 8, lead(8, false));

  // --- arrangement: audio clips (seconds), PCM synthesized here
  project.addAudioClip(subT.id, { sampleRate: SR_SUB, channels: [S.subLoop(SR_SUB, barLens(17, 8))] }, sec(bar(17)), { name: "Sub 808" });
  project.addAudioClip(padT.id, { sampleRate: SR_PAD, channels: [S.padLoop(SR_PAD, barLens(1, 16))] }, sec(bar(1)), { name: "Warm pad" });
  project.addAudioClip(padT.id, { sampleRate: SR_PAD, channels: [S.padLoop(SR_PAD, barLens(17, 16), 6)] }, sec(bar(17)), { name: "Warm pad" });

  const vocal = (name: string, fromBar: number, bars: number, high: boolean, seed: number) => {
    const lens = barLens(fromBar, bars);
    const pcm = S.vocalPhrase(
      SR_VOX,
      vocalNotes(bars, (b) => bpmAtBar(fromBar - 1 + b), high),
      lens.reduce((a, b) => a + b, 0),
      seed,
    );
    return project.addAudioClip(vocalT.id, { sampleRate: SR_VOX, channels: [pcm] }, sec(bar(fromBar)), { name });
  };
  vocal("Verse take 3", 9, 8, false, 3);
  vocal("Chorus dbl", 17, 8, true, 4);
  vocal("Adlibs", 25, 5, true, 5);

  const chops = (name: string, fromBar: number, bars: number) =>
    project.addAudioClip(chopsT.id, { sampleRate: SR_VOX, channels: [chopPcm(SR_VOX, bars, bpmAtBar(fromBar - 1))] }, sec(bar(fromBar)), { name });
  chops("Chop", 15, 2);
  chops("Chops", 21, 4);
  chops("Chop", 31, 2);

  const riserAt = (fromBar: number, seed: number) => {
    const seconds = sec(bar(fromBar + 2)) - sec(bar(fromBar));
    return project.addAudioClip(fxT.id, { sampleRate: SR_VOX, channels: [S.riser(SR_VOX, seconds, seed)] }, sec(bar(fromBar)), { name: "Riser" });
  };
  riserAt(7, 9);
  riserAt(15, 10);
  riserAt(23, 11);

  // --- sections (markers are project seconds)
  project.setMarkers([
    { time: sec(bar(1)), name: "Intro" },
    { time: sec(bar(9)), name: "Verse" },
    { time: sec(bar(17)), name: "Chorus" },
    { time: sec(bar(25)), name: "Outro" },
  ]);

  // --- buses: group + two effect returns (added last so lanes stay 1-12)
  const group = project.addTrack("Drum bus", "bus", { id: "bus-drums", volume: 0.9 });
  setTrackColor(project, group.id, PALETTE.blue);
  project.setTrackEffects(group.id, [
    { id: "comp", type: "compressor", enabled: true, wet: 1, threshold: -18, ratio: 3, knee: 6, attack: 0.012, release: 0.15 },
  ]);
  const reverb = project.addTrack("Reverb", "bus", { id: "bus-reverb", busRole: "effect", volume: 0.8 });
  setTrackColor(project, reverb.id, PALETTE.purple);
  project.setTrackEffects(reverb.id, [{ id: "rev", type: "reverb", enabled: true, wet: 1, decay: 2.4, preDelay: 0.02 }]);
  const delay = project.addTrack("Delay", "bus", { id: "bus-delay", busRole: "effect", volume: 0.7 });
  setTrackColor(project, delay.id, PALETTE.cyan);
  project.setTrackEffects(delay.id, [{ id: "dly", type: "delay", enabled: true, wet: 1, delayTime: 0.375, feedback: 0.35 }]);

  // The master has no effects, so a Main bus carries the master limiter and every strip routes into it.
  const main = project.addTrack("Main", "bus", { id: "bus-main", volume: 1 });
  setTrackColor(project, main.id, PALETTE.grey);
  project.setTrackEffects(main.id, [{ id: "lim", type: "limiter", enabled: true, wet: 1, threshold: -1, release: 0.05 }]);
  const route = (id: string, outputBusId: string | null, sends: Array<[string, number]> = []) =>
    project.setTrackRouting(id, { outputBusId: outputBusId ?? main.id, sends: sends.map(([busId, gain]) => ({ busId, gain })) });
  route(group.id, null);
  route(reverb.id, null);
  route(delay.id, null);
  route(drumsT.id, group.id, [[reverb.id, 0.12]]);
  route(hatsT.id, group.id);
  route(percT.id, group.id, [[delay.id, 0.1]]);
  route(keysT.id, null, [[reverb.id, 0.2]]);
  route(padT.id, null, [[reverb.id, 0.3]]);
  route(stringsT.id, null, [[reverb.id, 0.35]]);
  route(leadT.id, null, [
    [delay.id, 0.28],
    [reverb.id, 0.12],
  ]);
  route(vocalT.id, null, [
    [reverb.id, 0.25],
    [delay.id, 0.12],
  ]);
  route(chopsT.id, null, [[delay.id, 0.3]]);
  route(fxT.id, null, [[reverb.id, 0.3]]);

  // --- session scenes with slot clips
  const session = sessionFor(project);
  const scenes = [session.addScene({ name: "Intro" }), session.addScene({ name: "Verse" }), session.addScene({ name: "Chorus" })];
  const slotMidi = (trackId: string, sceneIdx: number, name: string, bars: number, notes: Notes) =>
    session.setMidiClip({ trackId, sceneId: scenes[sceneIdx]!.id }, { duration: bars * BAR, notes }, { name });
  slotMidi(drumsT.id, 0, "Beat A", 2, drums(2, "A"));
  slotMidi(drumsT.id, 1, "Beat B", 2, drums(2, "B"));
  slotMidi(drumsT.id, 2, "Beat C", 2, drums(2, "C"));
  slotMidi(hatsT.id, 1, "Hats", 2, hats(2, false));
  slotMidi(hatsT.id, 2, "Hats open", 2, hats(2, true));
  slotMidi(bassT.id, 1, "Bass", 4, bass(4, false));
  slotMidi(bassT.id, 2, "Bass drive", 4, bass(4, true));
  slotMidi(keysT.id, 0, "Keys", 4, keys(4, false));
  slotMidi(keysT.id, 1, "Keys", 4, keys(4, false));
  slotMidi(keysT.id, 2, "Keys wide", 4, keys(4, true));
  slotMidi(leadT.id, 2, "Lead", 4, lead(4, false));
  const slotLens = Array.from({ length: 4 }, () => (BAR * 60) / 120);
  session.setAudioClip(
    { trackId: padT.id, sceneId: scenes[0]!.id },
    { sampleRate: SR_PAD, channels: [S.padLoop(SR_PAD, slotLens, 7)] },
    { name: "Warm pad" },
  );
  session.setAudioClip(
    { trackId: padT.id, sceneId: scenes[2]!.id },
    { sampleRate: SR_PAD, channels: [S.padLoop(SR_PAD, slotLens, 8)] },
    { name: "Warm pad" },
  );
  session.setAudioClip({ trackId: fxT.id, sceneId: scenes[2]!.id }, { sampleRate: SR_VOX, channels: [S.riser(SR_VOX, 4, 12)] }, { name: "Riser" });

  project.setMasterVolume(0.5); // the master has no limiter slot, so leave headroom for the chorus
  project.clearHistory(); // building the demo is not an Undo step
  // default loop range: bars 17-25 (saved in the song; the loop stays off until the 循環 pill turns it on)
  project.extension(loopRegionExt).set({ startBeat: project.meterMap.barToBeat(17), endBeat: project.meterMap.barToBeat(25) });
  return project;
}
