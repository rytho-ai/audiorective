import type { App } from "../../app";
import { t } from "../../i18n";
import { callTool, type Plan } from "./agent";

/** Canned agent jobs: each reads the song (project.overview() / the agent's own read tools) and builds real ops. */
export interface Task {
  id: string;
  /** Resolved on read, so it follows the language. */
  readonly label: string;
  plan(app: App): Promise<Plan | string>;
}

type OClip = ReturnType<App["project"]["overview"]>["tracks"][number]["clips"][number];
interface Section {
  name: string;
  start: number;
  end: number;
}

// Existing projects can still contain the original demo markers. Never rename saved song data.
const originalSections = new Map([
  ["前奏", "Intro"],
  ["主歌", "Verse"],
  ["副歌", "Chorus"],
  ["尾奏", "Outro"],
]);

function sections(app: App): Section[] {
  const o = app.project.overview();
  const map = app.project.tempoMap;
  const end = Math.max(0, ...o.tracks.flatMap((t) => t.clips.map((c) => c.startBeat + c.durationBeats)));
  const ms = [...o.markers].sort((a, b) => a.time - b.time);
  return ms.map((m, i) => ({
    name: originalSections.get(m.name) ?? m.name,
    start: map.secondsToBeat(m.time),
    end: i + 1 < ms.length ? map.secondsToBeat(ms[i + 1]!.time) : Math.ceil(end / 4) * 4,
  }));
}

const trackNamed = (app: App, name: string) => app.project.overview().tracks.find((t) => t.name === name);
const inside = (c: OClip, s: Section) => c.startBeat >= s.start - 1e-6 && c.startBeat < s.end - 1e-6;
const overlaps = (c: OClip, a: number, b: number) => c.startBeat < b - 1e-6 && c.startBeat + c.durationBeats > a + 1e-6;
const need = (s: Section | undefined, name: string) => (s ? null : t("assistant.task.noSection", { name }));

export const TASKS: Task[] = [
  {
    id: "copy-keys",
    get label() {
      return t("assistant.task.copyKeys");
    },
    async plan(app) {
      const [chorus, outro] = ["Chorus", "Outro"].map((n) => sections(app).find((s) => s.name === n));
      const err = need(chorus, "Chorus") ?? need(outro, "Outro");
      if (err) return err;
      const keys = trackNamed(app, "Keys");
      if (!keys) return t("assistant.task.noTrack", { name: "Keys" });
      const src = keys.clips.filter((c) => inside(c, chorus!));
      if (!src.length) return t("assistant.task.noClip", { section: "Chorus", name: "Keys" });
      const ops: unknown[] = [];
      // the outro already has Keys clips: clear the span first, because an apply_edits request may not overlap clips
      const span = Math.max(...src.map((c) => c.startBeat + c.durationBeats)) - chorus!.start;
      for (const c of keys.clips.filter((c) => overlaps(c, outro!.start, outro!.start + span)))
        ops.push({ type: "removeClip", clip: { clipId: c.id } });
      for (const c of src) ops.push({ type: "duplicateClip", clip: { clipId: c.id }, atBeat: outro!.start + (c.startBeat - chorus!.start) });
      return { label: t("assistant.task.copyKeys"), ops, focus: { trackId: keys.id, beat: outro!.start } };
    },
  },
  {
    id: "bass-octave",
    get label() {
      return t("assistant.task.bassOctave");
    },
    async plan(app) {
      const verse = sections(app).find((s) => s.name === "Verse");
      const err = need(verse, "Verse");
      if (err) return err;
      const bass = trackNamed(app, "Bass");
      if (!bass) return t("assistant.task.noTrack", { name: "Bass" });
      const clip = bass.clips.find((c) => inside(c, verse!));
      if (!clip) return t("assistant.task.noClip", { section: "Verse", name: "Bass" });
      const read = await callTool(app, "read_notes", { clipId: clip.id });
      const rows: Array<{ pitch: number; start: number; duration: number; velocity: number }> = read.data?.notes ?? read.data?.rows ?? [];
      if (!rows.length) return t("assistant.task.noBassNotes");
      // idempotent: skip a note whose octave is already there (running the task twice must not stack a second octave)
      const have = new Set(rows.map((n) => `${n.pitch}@${n.start}`));
      const notes = rows
        .filter((n) => n.pitch + 12 <= 127 && !have.has(`${n.pitch + 12}@${n.start}`))
        .map((n) => ({ pitch: n.pitch + 12, start: n.start, duration: n.duration, velocity: n.velocity }));
      if (!notes.length) return t("assistant.task.octaveDone");
      const linked = clip.linkedTo?.length ? t("assistant.task.linked", { clips: clip.linkedTo.join(", ") }) : "";
      return {
        label: t("assistant.task.bassOctaveEdit"),
        ops: [{ type: "addNotes", clip: { clipId: clip.id }, notes }],
        focus: { trackId: bass.id, beat: clip.startBeat },
        note: t("assistant.task.notesPlus12", { n: notes.length }) + linked,
      };
    },
  },
  {
    id: "lead-fill",
    get label() {
      return t("assistant.task.leadFill");
    },
    async plan(app) {
      const chorus = sections(app).find((s) => s.name === "Chorus");
      const err = need(chorus, "Chorus");
      if (err) return err;
      const lead = trackNamed(app, "Lead");
      if (!lead) return t("assistant.task.noTrack", { name: "Lead" });
      const at = chorus!.end;
      if (lead.clips.some((c) => overlaps(c, at, at + 4))) return t("assistant.task.fillNoRoom");
      const scale = [60, 63, 65, 67, 70, 72, 75, 77];
      const notes = scale.map((pitch, i) => ({ pitch, start: i * 0.5, duration: 0.5, velocity: 0.55 + i * 0.05 }));
      return {
        label: t("assistant.task.leadFillEdit"),
        ops: [{ type: "addMidiClip", trackId: lead.id, atBeat: at, duration: 4, notes, name: "Lead fill" }],
        focus: { trackId: lead.id, beat: at },
      };
    },
  },
  {
    id: "riser-early",
    get label() {
      return t("assistant.task.riserEarly");
    },
    async plan(app) {
      const fx = trackNamed(app, "FX");
      if (!fx) return t("assistant.task.noTrack", { name: "FX" });
      const chorus = sections(app).find((s) => s.name === "Chorus");
      const bar = app.project.meterMap.barBeatsAt(0);
      const risers = fx.clips.filter((c) => (c.name ?? "").includes("Riser"));
      // the riser that leads into the chorus, else the first one that has room
      const ordered = [...risers].sort(
        (a, b) =>
          Number(Math.abs(b.startBeat + b.durationBeats - (chorus?.start ?? -1)) < 1e-6) -
          Number(Math.abs(a.startBeat + a.durationBeats - (chorus?.start ?? -1)) < 1e-6),
      );
      const pick = ordered.find(
        (c) => c.startBeat - bar >= 0 && !fx.clips.some((o) => o.id !== c.id && overlaps(o, c.startBeat - bar, c.startBeat - bar + c.durationBeats)),
      );
      if (!pick) return t("assistant.task.noRiser");
      return {
        label: t("assistant.task.riserEarlyEdit"),
        ops: [{ type: "moveClip", clip: { clipId: pick.id }, position: { byBeats: -bar } }],
        focus: { trackId: fx.id, beat: pick.startBeat - bar },
      };
    },
  },
  {
    id: "pad-fade",
    get label() {
      return t("assistant.task.padFade");
    },
    async plan(app) {
      const outro = sections(app).find((s) => s.name === "Outro");
      const err = need(outro, "Outro");
      if (err) return err;
      const pad = trackNamed(app, "Pad");
      if (!pad) return t("assistant.task.noTrack", { name: "Pad" });
      // setVolumeAutomation replaces the whole curve: keep what is already before the outro
      const read = await callTool(app, "read_automation", { trackId: pad.id });
      const rows: Array<{ atBeat: number; value: number; shape?: string }> = read.data?.points ?? [];
      const keep = rows.filter((p) => p.atBeat < outro!.start - 1e-6).map((p) => ({ atBeat: p.atBeat, value: p.value, shape: p.shape ?? "linear" }));
      const points = [...keep, { atBeat: outro!.start, value: 1, shape: "linear" }, { atBeat: outro!.end, value: 0, shape: "linear" }];
      return {
        label: t("assistant.task.padFadeEdit"),
        ops: [{ type: "setVolumeAutomation", trackId: pad.id, points }],
        focus: { trackId: pad.id, beat: outro!.start },
      };
    },
  },
];
