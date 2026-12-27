/** Renders a whole piece through the page's own audio graph, offline. Loaded by tests/render.mjs through the dev server. */
import { createAudio } from "../src/audio";
import { PIECES, plan, strokes } from "../src/score";

export async function render(id: string) {
  const piece = plan(PIECES.find((p) => p.id === id)!);
  const rate = 48000;
  const context = new OfflineAudioContext(2, Math.ceil(piece.duration * rate), rate);
  const audio = await createAudio(context);
  for (const s of strokes(piece)) {
    const instrument = audio.keys[s.string]!;
    instrument.noteOn(s.midi, { velocity: s.velocity, when: s.on + 0.01, expression: s.expression });
    instrument.noteOff(s.midi, s.end + 0.01);
  }
  const start = performance.now();
  const out = await context.startRendering();
  const seconds = (performance.now() - start) / 1000;
  return {
    rate,
    data: Array.from(out.getChannelData(0)),
    cost: seconds / piece.duration,
    notes: piece.notes.map((n) => ({
      at: n.at + 0.01,
      end: n.end + 0.01,
      midi: n.midi,
      velocity: n.velocity,
      string: n.string,
      slide: !!n.slide,
      hammer: !!n.hammer,
    })),
  };
}
