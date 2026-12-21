import { VexFlow, Beam, Dot, Formatter, Articulation, ModifierPosition, Renderer, Stave, StaveNote, Voice, type Tickable } from "vexflow/bravura";
import { drawDrumEvent, layoutDrumStaff, uniformMap, TICKS_PER_BEAT, type DrumEvent, type SourceNote } from "@audiorective/score";

/** One place on the staff where something sounds (or rests), for the playhead. */
export type Column = { tick: number; x: number };
export type DrawnScore = { width: number; height: number; columns: Column[]; bars: { x: number; end: number }[] };

/**
 * VexFlow measures glyphs while it lays a note out. If Bravura has not finished loading it measures a fallback font, and the heads end up
 * a few pixels away from their stems once the real glyphs paint. So nothing is drawn until this has resolved.
 */
export const fontsReady: Promise<void> = VexFlow.loadFonts("Bravura", "Academico");

const TOP = 34;
const HEIGHT = 170;
const EDGE = 8;

/**
 * Draw the landing pattern as a drum staff into `host`, replacing what is there.
 * `layoutDrumStaff` decides what is written (rests, dots, the hands in one voice and the feet in the other); this only draws it.
 */
export function drawDrumScore(host: HTMLElement, notes: readonly SourceNote[], bars: number, options: { width: number; ink: string }): DrawnScore {
  const map = uniformMap([4, 4], bars);
  const layout = layoutDrumStaff(notes, map);
  const style = { fillStyle: options.ink, strokeStyle: options.ink };

  host.replaceChildren();
  const renderer = new Renderer(host as HTMLDivElement, Renderer.Backends.SVG);
  renderer.resize(options.width, HEIGHT);
  const ctx = renderer.getContext();
  ctx.setFillStyle(options.ink);
  ctx.setStrokeStyle(options.ink);

  const barWidth = (options.width - EDGE * 2) / bars;
  const columns = new Map<number, number>();
  const drawnBars: DrawnScore["bars"] = [];

  layout.measures.forEach((measure, m) => {
    const stave = new Stave(EDGE + m * barWidth, TOP, barWidth);
    if (m === 0) stave.addClef("percussion").addTimeSignature("4/4");
    stave.setStyle(style).setContext(ctx).draw();

    const voices: Voice[] = [];
    const beams: Beam[] = [];
    const placed: { event: DrumEvent; note: Tickable }[] = [];
    for (const voiceName of ["up", "down"] as const) {
      const events = measure[voiceName];
      if (!events.length) continue;
      const stemmed: StaveNote[] = [];
      const tickables = events.map((event) => {
        const draw = drawDrumEvent(event, event.length === map.measures[m].ticks);
        const note = new StaveNote({
          keys: [...draw.keys],
          duration: draw.duration + (draw.rest ? "r" : ""),
          dots: draw.dots,
          clef: "percussion",
          stemDirection: draw.stem,
          ...(draw.rest && event.length === map.measures[m].ticks ? { alignCenter: true } : {}),
        });
        if (draw.dots) Dot.buildAndAttach([note], { all: true });
        for (const i of draw.open) note.addModifier(new Articulation("ao").setPosition(ModifierPosition.ABOVE), i);
        note.setStyle(style);
        if (!draw.rest) stemmed.push(note);
        placed.push({ event, note });
        return note;
      });
      beams.push(...Beam.generateBeams(stemmed, { groups: Beam.getDefaultBeamGroups("4/4"), stemDirection: voiceName === "up" ? 1 : -1 }));
      const voice = new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT);
      voice.addTickables(tickables);
      voices.push(voice);
    }
    if (voices.length) {
      new Formatter().joinVoices(voices).format(voices, stave.getNoteEndX() - stave.getNoteStartX() - 16);
      voices.forEach((voice) => voice.draw(ctx, stave));
      beams.forEach((beam) => beam.setStyle(style).setContext(ctx).draw());
    }
    for (const { event, note } of placed) if (!columns.has(event.start)) columns.set(event.start, note.getAbsoluteX());
    drawnBars.push({ x: stave.getX(), end: stave.getX() + stave.getWidth() });
  });

  return {
    width: options.width,
    height: HEIGHT,
    columns: [...columns].map(([tick, x]) => ({ tick, x })).sort((a, b) => a.tick - b.tick),
    bars: drawnBars,
  };
}

/** Ticks of one step (a sixteenth), so a pattern step maps to a column. */
export const TICKS_PER_STEP = TICKS_PER_BEAT / 4;
