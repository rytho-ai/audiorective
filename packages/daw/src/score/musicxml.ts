/**
 * MusicXML in and out of the Project. `readScoreDoc` turns the song into the plain `ScoreDoc` the pure converter
 * writes; `applyScoreDoc` replaces the song's content with a `ScoreDoc` the converter read, as one edit.
 */
import { defineOperation, type Project, type SamplerZoneInput, type TimeSignatureChange } from "../project";
import {
  beatsOf,
  checkBpm,
  emptyMarks,
  type Fret,
  type InstrumentId,
  INSTRUMENTS,
  type MarksData,
  type Spelling,
  type Voice,
  positionOfBeat,
  supportedSignature,
  validFifths,
} from "@audiorective/score";
import {
  type Dropped,
  exportMusicXmlReport,
  type ExportOptions,
  importMusicXml,
  type ScoreDoc,
  type ScoreNote,
  type ScorePart,
} from "@audiorective/score/musicxml";
import { fretsExt, keyExt, layersExt, marksExt, partsExt, repeatsExt, spellingExt, voicesExt } from "./extensions";
import { effectiveMarks, measureMapOf, readParts } from "./parts";
import { trimRepeatMarks } from "./repeats";
import { syncScore, type ScoreEnv } from "./sync";

/** The text without control characters, which a Project title refuses. */
const withoutControls = (text: string): string => [...text].filter((c) => c.charCodeAt(0) >= 32 || c === "\t" || c === "\n" || c === "\r").join("");

/**
 * What an app writes into the file's miscellaneous fields (`ScoreDoc.metadata`): given the project and the parts as the file will
 * name them (`parts[i].id` is the part's MusicXML id, `P1`, `P2`...), returns name/value pairs. Return `{}` for none.
 */
export type ScoreMetadataWriter = (project: Project, parts: readonly ScorePart[]) => Record<string, string>;

/**
 * The song as a `ScoreDoc`: parts with sounding notes (the note IDs are the note keys), key, meters, tempo, marks, spelling, frets and
 * repeats; `metadata` adds the app's own fields.
 */
export function readScoreDoc(project: Project, metadata?: ScoreMetadataWriter): ScoreDoc {
  const parts = readParts(project);
  const map = measureMapOf(project, parts);
  const timeSignatures: ScoreDoc["timeSignatures"] = [];
  map.measures.forEach((m, i) => {
    const last = timeSignatures[timeSignatures.length - 1];
    if (!last || last.numerator !== m.numerator || last.denominator !== m.denominator)
      timeSignatures.push({ measure: i, numerator: m.numerator, denominator: m.denominator });
  });
  const alive = new Set<string>();
  const scoreParts = parts.map((p, i) => {
    const track = project.tracks.find((t) => t.id === p.trackId)!;
    const clip = track.clips.find((c) => c.id === p.clipId);
    const notes: ScoreNote[] =
      clip && clip.kind === "midi"
        ? [...clip.midi.notes.value]
            .sort((a, b) => a.start - b.start || b.pitch - a.pitch)
            .map((n) => {
              alive.add(n.id);
              return { key: n.id, pitch: n.pitch, start: n.start, duration: n.duration, velocity: n.velocity };
            })
        : [];
    const inst = INSTRUMENTS[p.instrument];
    return { id: `P${i + 1}`, name: track.name, instrument: p.instrument, staves: inst.staves.length, transpose: inst.transpose, notes };
  });
  const marks = effectiveMarks(project);
  const fields = metadata?.(project, scoreParts) ?? {};
  const only = <T>(record: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([id]) => alive.has(id)));
  return {
    title: project.title,
    tempo: project.tempoMap.initialBpm,
    ...(project.tempoMap.changes.length
      ? {
          tempoChanges: project.tempoMap.changes.map((c) => {
            const at = positionOfBeat(map, c.beat);
            return { measure: at.measure - 1, offset: at.beat, bpm: c.bpm };
          }),
        }
      : {}),
    key: { ...project.extension(keyExt).value },
    timeSignatures,
    measureCount: map.measures.length,
    parts: scoreParts,
    marks: {
      notes: only(marks.notes),
      ranges: marks.ranges.filter((r) => alive.has(r.from) && alive.has(r.to)),
      settings: marks.settings,
    },
    spelling: only(project.extension(spellingExt).value),
    ...(Object.keys(project.extension(voicesExt).value).some((id) => alive.has(id)) ? { voices: only(project.extension(voicesExt).value) } : {}),
    frets: only(project.extension(fretsExt).value),
    repeats: project.extension(repeatsExt).value,
    ...(Object.keys(fields).length ? { metadata: fields } : {}),
  };
}

/** The song as MusicXML text, and what the file format could not hold. */
export function exportScore(project: Project, options: ExportOptions & { metadata?: ScoreMetadataWriter } = {}): { xml: string; skipped: Dropped[] } {
  const { metadata, ...rest } = options;
  return exportMusicXmlReport(readScoreDoc(project, metadata), rest);
}

/** Every instrument a doc plays, so the caller can load their samplers before the edit. */
export const instrumentsOf = (doc: ScoreDoc): InstrumentId[] => [...new Set(doc.parts.map((p) => p.instrument))];

/** What a file's metadata hands an app on import. */
export type ScoreFileMetadata = {
  /** The file's miscellaneous fields by name; `{}` when it had none. */
  metadata: Readonly<Record<string, string>>;
  /** The tracks made for the file's parts, in file order. */
  parts: readonly {
    /** The part's MusicXML id (`P1`), as the field names use it. */
    id: string;
    /** The track made for it. */
    trackId: string;
  }[];
};

/** What `applyScoreDoc` and `importScore` take. */
export type ApplyScoreOptions = {
  /** The marks the song may use, the tempo, and the instrument names for the tracks it creates. */
  env: ScoreEnv;
  /** The sampler zones of each instrument. An instrument without an entry gets a track without a sampler (tests). */
  zones?: ReadonlyMap<InstrumentId, readonly SamplerZoneInput[]>;
  /** Who makes the edit, recorded in the history entry. Default: no author. */
  author?: string;
  /** The label of the Undo step. Default: "Import MusicXML". */
  label?: string;
  /**
   * Called inside the edit once the parts and their data are written, before the marks are laid out. The import removes every track of the
   * Project, so this is where an app puts back what it keeps beside the score (a shared reverb bus and the sends to it, for example).
   */
  restore?: (project: Project) => void;
  /**
   * Called inside the edit, after the tracks and the score's own data are written, with the file's metadata (`{}` when it had none)
   * and the tracks made for its parts in file order (`parts[i].id` is the MusicXML part id the metadata names). An app reads its own
   * fields here, and clears what it kept for the old tracks, which the import removed.
   */
  readMetadata?: (project: Project, file: ScoreFileMetadata) => void;
};

/**
 * Replace the score with `doc`: every part and its clip, the key, the time signatures, the tempo and its changes,
 * the marks, spelling, frets, lyrics and repeats, and the title. One undoable edit; nothing is changed if it throws.
 * Throws a RangeError for a doc with no part or a time signature, key or tempo the score cannot hold.
 */
export function applyScoreDoc(project: Project, doc: ScoreDoc, options: ApplyScoreOptions): void {
  if (!doc.parts.length) throw new RangeError("The file has no part to import.");
  for (const s of doc.timeSignatures)
    if (!supportedSignature(s.numerator, s.denominator))
      throw new RangeError(`Time signature ${s.numerator}/${s.denominator} is not supported (measure ${s.measure + 1}).`);
  if (!validFifths(doc.key.fifths)) throw new RangeError(`Key signature ${doc.key.fifths} is outside -7 to 7.`);
  const problem = checkBpm(doc.tempo);
  if (problem) throw new RangeError(problem);
  for (const c of doc.tempoChanges ?? []) {
    const bad = checkBpm(c.bpm);
    if (bad) throw new RangeError(`Tempo change at measure ${c.measure + 1}: ${bad}`);
  }

  const nameOf = (id: InstrumentId) => options.env.instrumentName?.(id) ?? INSTRUMENTS[id].name;
  project.edit(
    options.label ?? "Import MusicXML",
    () => {
      // Meters first: measure starts in beats. Measure 0 always has a signature.
      const sigs = [...doc.timeSignatures].sort((a, b) => a.measure - b.measure);
      let sig = sigs.find((s) => s.measure <= 0) ?? { measure: 0, numerator: 4, denominator: 4 };
      const changes: TimeSignatureChange[] = [{ beat: 0, numerator: sig.numerator, denominator: sig.denominator }];
      let beat = 0;
      const count = Math.max(1, doc.measureCount);
      const measureStarts: number[] = [];
      for (let m = 0; m < count; m++) {
        measureStarts.push(beat);
        const next = m > 0 ? sigs.find((s) => s.measure === m) : undefined;
        if (next && (next.numerator !== sig.numerator || next.denominator !== sig.denominator)) {
          sig = next;
          changes.push({ beat, numerator: sig.numerator, denominator: sig.denominator });
        }
        beat += beatsOf(sig.numerator, sig.denominator);
      }
      const total = beat;

      for (const track of [...project.tracks]) project.removeTrack(track.id);
      const prefix = `x${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
      const idOf = (key: string) => `${prefix}${key}`;
      const instruments: Record<string, InstrumentId> = {};
      const made: { id: string; trackId: string }[] = [];
      for (const part of doc.parts) {
        const track = project.addTrack(nameOf(part.instrument), "midi");
        const zones = options.zones?.get(part.instrument);
        if (zones) project.setTrackSampler(track.id, { zones: [...zones] });
        project.addMidiClip(
          track.id,
          {
            duration: total,
            notes: part.notes.map((n) => ({ id: idOf(n.key), pitch: n.pitch, start: n.start, duration: n.duration, velocity: n.velocity })),
          },
          0,
          { name: part.name || nameOf(part.instrument) },
        );
        instruments[track.id] = part.instrument;
        made.push({ id: part.id, trackId: track.id });
      }
      project.setTimeSignatureChanges(changes);
      const laterTempos = (doc.tempoChanges ?? [])
        .filter((c) => c.measure >= 0 && c.measure < count)
        .map((c) => ({ beat: measureStarts[c.measure] + c.offset, bpm: c.bpm }))
        .filter((c) => c.beat > 1e-9 && c.beat < total - 1e-9)
        .sort((a, b) => a.beat - b.beat)
        .filter((c, i, all) => i === 0 || c.beat - all[i - 1].beat > 1e-9);
      project.setTempoChanges([{ beat: 0, bpm: doc.tempo }, ...laterTempos]);
      if (doc.title.trim()) project.setTitle(withoutControls(doc.title).trim() || "Untitled");

      const remap = <T>(record: Readonly<Record<string, T>>): Record<string, T> =>
        Object.fromEntries(Object.entries(record).map(([key, v]) => [idOf(key), v]));
      project.extension(partsExt).set(instruments);
      project.extension(keyExt).set({ fifths: doc.key.fifths, ...(doc.key.mode === "minor" ? { mode: "minor" as const } : {}) });
      project.extension(spellingExt).set(remap<Spelling>(doc.spelling));
      project.extension(voicesExt).set(remap<Voice>(doc.voices ?? {}));
      project.extension(fretsExt).set(remap<Fret>(doc.frets));
      project.extension(layersExt).set({});
      project.extension(repeatsExt).set(doc.repeats);
      const marks: MarksData = {
        ...emptyMarks(),
        notes: remap(doc.marks.notes),
        ranges: doc.marks.ranges.map((r) => ({ ...r, from: idOf(r.from), to: idOf(r.to) })),
        settings: doc.marks.settings,
      };
      project.extension(marksExt).set(marks);
      trimRepeatMarks(project);
      options.restore?.(project);
      options.readMetadata?.(project, { metadata: doc.metadata ?? {}, parts: made });
      syncScore(project, { ...options.env, beatsPerSecond: doc.tempo / 60 });
    },
    options.author ? { author: options.author } : undefined,
  );
}

/** Read MusicXML text and replace the score with it. Returns what the model could not hold. Throws `MusicXmlError` for text that is not MusicXML this importer reads. */
export function importScore(project: Project, text: string, options: ApplyScoreOptions): Dropped[] {
  const { doc, dropped } = importMusicXml(text);
  applyScoreDoc(project, doc, options);
  return dropped;
}

/** The operation agents call to read the score as MusicXML. A query: it changes nothing. */
export function exportMusicXmlOperation(options: { metadata?: ScoreMetadataWriter } = {}) {
  return defineOperation<Record<string, never>, string>({
    name: "score.exportMusicXml",
    description:
      "Read the whole score as a MusicXML 4.0 (score-partwise) text: parts with their clefs and transposition, key and time signatures, tempo, ties, triplets, articulations, dynamics, hairpins, slurs, lyrics, chord symbols, guitar techniques and repeats. Returns the XML text; marks the file format cannot hold are left out.",
    readOnly: true,
    input: { type: "object", properties: {} },
    run: (project) => exportScore(project, options).xml,
  });
}
