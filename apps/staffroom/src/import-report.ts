/**
 * What the import dialog says about a file: what the importer dropped, counted by kind with a plain-language label, and
 * the file name Staffroom exports to.
 */
import type { Dropped } from "@audiorective/score/musicxml";
import { locale, t, type MsgId } from "./i18n";

/** Plain labels for the kinds of thing a real file holds that the score does not keep. The raw name shows for any other. */
const LABELS: Record<string, MsgId> = {
  "page and system layout": "drop.page_and_system_layout",
  "page layout, scaling and fonts": "drop.page_layout_scaling_and_fonts",
  "identification (composer, encoding)": "drop.identification_composer_encoding",
  "part group (brackets)": "drop.part_group_brackets",
  "credit text": "drop.credit_text",
  beaming: "drop.beaming",
  "stem direction": "drop.stem_direction",
  fermata: "drop.fermata",
  "grace note": "drop.grace_note",
  "text direction": "drop.text_direction",
  "mid-piece key change": "drop.mid_piece_key_change",
  "mid-piece clef change": "drop.mid_piece_clef_change",
  "tempo change": "drop.tempo_change",
  "slur without a start": "drop.slur_without_a_start",
  "slur without an end": "drop.slur_without_an_end",
  "slur within one note": "drop.slur_within_one_note",
  "doubled unison note merged": "drop.doubled_unison_note_merged",
  "mark on a tied continuation note": "drop.mark_on_a_tied_continuation_note",
  "lyric on a tied continuation note": "drop.lyric_on_a_tied_continuation_note",
  "lyric verse written twice": "drop.lyric_verse_written_twice",
  "hairpin with no notes under it": "drop.hairpin_with_no_notes_under_it",
  "hairpin end without a start": "drop.hairpin_end_without_a_start",
  "percussion part": "drop.percussion_part",
  "unpitched note": "drop.unpitched_note",
  arpeggio: "drop.arpeggio",
  tremolo: "drop.tremolo",
  "pedal mark": "drop.pedal_mark",
  "dashed line": "drop.dashed_line",
  "cue note": "drop.cue_note",
  "octave shift": "drop.octave_shift",
  "rehearsal mark": "drop.rehearsal_mark",
  "jump mark at the start of measure 1 (kept on measure 1)": "drop.jump_mark_at_the_start_of_measure_1_kept",
  "approximated note: finer than a 64th": "drop.approximated_note_finer_than_a_64th",
  "approximated note: triplet in a compound meter": "drop.approximated_note_triplet_in_a_compound_",
  "approximated note: off the notation grid": "drop.approximated_note_off_the_notation_grid",
};

/** The kinds that are kept as they are and only drawn approximately, so the dialog lists them apart from what was dropped. */
export const isApproximated = (raw: string): boolean => raw.startsWith("approximated note");

const LABEL_PATTERNS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^ornament (.+)$/, (m) => t("drop.ornament", { name: m[1] })],
  [/^dynamic (.+) \(kept as (.+)\)$/, (m) => t("drop.dynamicKept", { name: m[1], as: m[2] })],
  [/^dynamic (.+)$/, (m) => t("drop.dynamic", { name: m[1] })],
  [/^sound attribute (.+)$/, (m) => t("drop.sound", { name: m[1] })],
  [/^articulation (.+)$/, (m) => t("drop.articulation", { name: m[1] })],
  [/^guitar technique (.+) on a part without a tab staff$/, (m) => t("drop.guitarOffTab", { name: m[1] })],
  [/^technical (.+)$/, (m) => t("drop.technical", { name: m[1] })],
  [/^unknown element (.+)$/, (m) => t("drop.unknown", { name: m[1] })],
];

export function droppedLabel(what: string): string {
  if (LABELS[what]) return t(LABELS[what]);
  for (const [re, make] of LABEL_PATTERNS) {
    const m = re.exec(what);
    if (m) return make(m);
  }
  return what;
}

export type DroppedRow = { label: string; raw: string; count: number };

/** The dropped list as one row per kind (the same kind in several parts adds up), the most numerous first. */
export function summarizeDropped(dropped: readonly Dropped[]): DroppedRow[] {
  const byKind = new Map<string, number>();
  for (const d of dropped) byKind.set(d.what, (byKind.get(d.what) ?? 0) + d.count);
  return [...byKind]
    .map(([raw, count]) => ({ raw, label: droppedLabel(raw), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, locale()));
}

/** A file name for a score title: no path separators or characters a file system refuses, never empty. */
export function exportFileName(title: string, extension = "musicxml"): string {
  const clean = [...title]
    .map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? " " : c))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  return `${clean.slice(0, 80).trim() || "score"}.${extension}`;
}
