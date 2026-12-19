#!/usr/bin/env python3
"""Compare the MusicXML Staffroom exports with what music21, a separate reader, makes of it.

Not part of the app and not imported by it. Usage, from apps/staffroom:

    MUSICXML_DUMP_DIR=/some/dir npx vitest run tests/musicxml-oracle-dump.test.ts
    uv run --with music21 scripts/check-musicxml-music21.py /some/dir

The first command writes <case>.musicxml (the export) and <case>.expect.json (what the doc it came from holds).
This script parses each .musicxml with music21 and compares, per part: the multiset of (offset, sounding MIDI
pitch, quarter length) of notes and chord members with ties merged, the written key signature, the time
signatures with their measure numbers, the measure count, lyrics, dynamics, hairpins, slurs, chord symbols, the
tempo, and the length of the repeat expansion. It prints every mismatch and exits 1 if there is one.
"""
import json
import re
import sys
import warnings
from collections import Counter
from pathlib import Path

from music21 import clef, converter, dynamics, harmony, key, meter, percussion, spanner, stream, tempo

warnings.filterwarnings("ignore")
R = 6


def r(x):
    return round(float(x), R)


def is_tab(st):
    return any(isinstance(c, clef.TabClef) for c in st.recurse().getElementsByClass(clef.Clef))


def sounding(st):
    if getattr(st, "atSoundingPitch", True) is True:
        return st
    return st.toSoundingPitch(inPlace=False)


def note_tuples(st):
    flat = sounding(st).stripTies(inPlace=False).flatten()
    out = []
    for el in flat.notes:
        if isinstance(el, harmony.Harmony):  # a chord symbol is a zero-length chord to music21
            continue
        pitches = el.pitches if el.isChord else [el.pitch]
        for p in pitches:
            out.append((r(el.offset), p.midi, r(el.quarterLength)))
    return sorted(out)


def drum_hits(st):
    """Every unpitched note of a drum staff as (offset, place on the staff, notehead): a chord of unpitched notes counts each member."""
    out = []
    for el in st.flatten().notes:
        for n in list(el.notes) if isinstance(el, percussion.PercussionChord) else [el]:
            out.append((r(el.offset), f"{str(n.displayStep).lower()}/{n.displayOctave}", n.notehead))
    return sorted(out)


def merged_by_tie_marks(st):
    """The same merge `.stripTies()` does, from the Tie objects music21 read: a chain runs from a "start" to a "stop"
    within one voice, so two voices holding the same pitch at once stay apart."""
    st = sounding(st)
    rows = []
    ids = [str(v.id) for v in st.recurse().getElementsByClass(stream.Voice)]
    first = min(ids, key=lambda i: (len(i), i)) if ids else "1"  # a measure with one voice holds its notes without a Voice
    for m in st.getElementsByClass(stream.Measure):
        for v in list(m.voices) or [m]:
            voice = str(v.id) if isinstance(v, stream.Voice) else first
            for el in v.notes:
                if isinstance(el, harmony.Harmony):
                    continue
                for n in el.notes if el.isChord else [el]:
                    rows.append((float(el.getOffsetInHierarchy(st)), voice, n.pitch.midi, float(el.quarterLength), n.tie.type if n.tie else None))
    rows.sort()
    open_chain, out = {}, []
    for off, voice, midi, ql, tie_type in rows:
        chain = open_chain.get((voice, midi))
        if tie_type in ("continue", "stop") and chain and abs(chain[0] + chain[1] - off) < 1e-6:
            chain[1] += ql
            if tie_type == "stop":
                out.append((r(chain[0]), midi, r(chain[1])))
                del open_chain[(voice, midi)]
        else:
            if chain:  # a chain that never stopped
                out.append((r(chain[0]), midi, r(chain[1])))
                del open_chain[(voice, midi)]
            if tie_type == "start":
                open_chain[(voice, midi)] = [off, ql]
            else:
                out.append((r(off), midi, r(ql)))
    out.extend((r(c[0]), k[1], r(c[1])) for k, c in open_chain.items())
    return sorted(out)


def offset_of(el, st):
    return r(el.getOffsetInHierarchy(st))


def diff(label, expected, got, problems):
    if expected == got:
        return True
    e, g = Counter(map(json.dumps, expected)), Counter(map(json.dumps, got))
    problems.append(f"{label}: only expected {sorted((e - g).elements())[:8]}, only music21 {sorted((g - e).elements())[:8]}")
    return False


def group_parts(score):
    """music21 gives a part with several staves one PartStaff per staff, ids "<part>-Staff<n>"; others take their name."""
    groups, last = [], None
    for st in score.parts:
        m = re.match(r"^(.*)-Staff\d+$", str(st.id))
        if m and m.group(1) == last:
            groups[-1].append(st)
        else:
            groups.append([st])
        last = m.group(1) if m else None
    return groups


def check_case(path, expect):
    problems, notes = [], []
    score = converter.parse(str(path), forceSource=True)
    groups = group_parts(score)
    variant = []  # the same file without printed natural signs, parsed when a tie merge needs the proof

    def without_naturals():
        if not variant:
            text = Path(path).read_text().replace("<accidental>natural</accidental>", "")
            variant.append(group_parts(converter.parse(text, format="musicxml", forceSource=True)))
        return variant[0]

    exp_parts = expect["parts"]
    if len(groups) != len(exp_parts):
        problems.append(f"parts: expected {len(exp_parts)}, music21 {len(groups)}")
    for index, (ep, staves) in enumerate(zip(exp_parts, groups)):
        plain = [s for s in staves if not is_tab(s)]
        tag = f"part {ep['id']} ({ep['instrument']})"
        if len(plain) != ep["plainStaves"]:
            problems.append(f"{tag} staves: expected {ep['plainStaves']}, music21 {len(plain)}")
        drums = ep["instrument"] == "drums"
        if drums:
            # Drum hits have a place on the staff, not a pitch, and no length: compare how many there are, where they start, where they sit
            # and their noteheads.
            hits = sorted(t for s in plain for t in drum_hits(s))
            want_hits = sorted((r(o), pos, head) for o, pos, head, _ in ep["drums"])
            diff(f"{tag} drum hits (offset, staff position, notehead)", want_hits, hits, problems)
            # music21 keeps only the first instrument of a part and sets no instrument on the notes, so which piece each hit is
            # (its MIDI key) is not checked here; the importer's own tests read it back.
            want, got_notes = [], []
        else:
            want = sorted(map(tuple, ep["notes"]))
            got_notes = sorted(t for s in plain for t in note_tuples(s))
        if got_notes != want:
            # .stripTies() is known to merge badly in two situations; each is proven before it is excused:
            #  - notes overlap in time, so the staff has several voices (it does not look at voices; see the probe in main), or
            #  - the first piece of a tie prints a natural sign (it merges once the sign is removed).
            # In both the Tie objects music21 read must merge to the doc's notes.
            by_tie = sorted(t for s in plain for t in merged_by_tie_marks(s))
            twice = any(a[0] < b[0] + b[2] - 1e-9 and b[0] < a[0] + a[2] - 1e-9 for i, a in enumerate(want) for b in want[i + 1 :])
            if by_tie == want and twice:
                notes.append(f"{tag} notes: .stripTies() is not voice-aware and merges wrongly where notes overlap in two voices; the Tie objects music21 read merge to the doc's notes (not counted)")
                got_notes = by_tie
            elif by_tie == want:
                plain_variant = [s for s in without_naturals()[index] if not is_tab(s)]
                if sorted(t for s in plain_variant for t in note_tuples(s)) == want:
                    notes.append(f"{tag} notes: .stripTies() leaves ties unmerged where the first piece prints a natural sign (it merges them once the sign is removed); not counted")
                    got_notes = by_tie
        if not drums:
            diff(f"{tag} notes", want, got_notes, problems)
        first = plain[0]
        keys = list(first.recurse().getElementsByClass(key.KeySignature))
        if not drums and (not keys or keys[0].sharps != ep["writtenFifths"]):
            problems.append(f"{tag} key: expected {ep['writtenFifths']}, music21 {keys[0].sharps if keys else None}")
        sigs = []
        for ts in first.recurse().getElementsByClass(meter.TimeSignature):
            t = [ts.measureNumber, ts.numerator, ts.denominator]
            if not sigs or sigs[-1][1:] != t[1:]:
                sigs.append(t)
        if sigs != expect["timeSignatures"]:
            problems.append(f"{tag} time signatures: expected {expect['timeSignatures']}, music21 {sigs}")
        count = len(first.getElementsByClass(stream.Measure))
        if count != expect["measureCount"]:
            problems.append(f"{tag} measures: expected {expect['measureCount']}, music21 {count}")
        # lyrics
        got_ly = []
        for s in plain:
            for el in s.flatten().notes:
                if isinstance(el, harmony.Harmony):
                    continue
                for ly in el.lyrics:
                    got_ly.append([offset_of(el, s), int(ly.number), ly.text, ly.syllabic])
        exp_ly = [[o, v, t, sy] for o, v, t, sy in ep["lyrics"]]
        # a lyric without <syllabic> reads as "single" in music21
        norm = lambda rows, fix: sorted([[a, b, c, (d or "single") if fix else d] for a, b, c, d in rows], key=json.dumps)
        diff(f"{tag} lyrics", norm(exp_ly, True), norm(got_ly, True), problems)
        # dynamics
        got_dyn = sorted([offset_of(d, s), d.value] for s in plain for d in s.recurse().getElementsByClass(dynamics.Dynamic))
        diff(f"{tag} dynamics", sorted(ep["dynamics"]), got_dyn, problems)
        # hairpins: kind and first note
        got_hp = []
        for s in plain:
            for sp in s.recurse().getElementsByClass(dynamics.DynamicWedge):
                kind = "crescendo" if isinstance(sp, dynamics.Crescendo) else "diminuendo"
                got_hp.append([kind, offset_of(sp.getFirst(), s)])
        diff(f"{tag} hairpins (kind, first note)", sorted([[k, a] for k, a, _ in ep["hairpins"]]), sorted(got_hp), problems)
        # slurs: first and last note
        got_sl = []
        for s in plain:
            for sp in s.recurse().getElementsByClass(spanner.Slur):
                got_sl.append([offset_of(sp.getFirst(), s), offset_of(sp.getLast(), s)])
        diff(f"{tag} slurs", sorted(ep["slurs"]), sorted(got_sl), problems)
        # chord symbols
        got_ch = []
        for s in plain:
            for cs in s.recurse().getElementsByClass(harmony.ChordSymbol):
                bass = cs.bass().name if cs.bass() is not None and cs.bass().name != cs.root().name else None
                got_ch.append([offset_of(cs, s), cs.root().name, cs.chordKind, bass])
        diff(f"{tag} chord symbols (offset, root, kind, bass)", sorted(ep["chords"]), sorted(got_ch), problems)
        # repeats: the order the measures play in. Our convention (and MuseScore's default) is that repeats and endings
        # are not taken again after a D.C. or D.S. jump; music21 takes them again. Where the two orders differ for that
        # reason alone (ours with repeats taken again after the jump is music21's order), both are printed and the case
        # counts as neither a match nor a mismatch.
        if ep is exp_parts[0]:
            try:
                expanded = first.expandRepeats().getElementsByClass(stream.Measure)
                # the expander renumbers its copies; the origin of each copy is the written measure it plays
                played = [(m.derivation.origin if m.derivation.origin is not None else m).number for m in expanded]
            except Exception as e:  # music21 gives up on some jump forms
                played = f"{type(e).__name__}: {e}"
            ours = expect["order"]
            if played == ours:
                pass
            elif isinstance(played, list) and expect.get("hasJump") and played == expect["orderRepeatsAfterJump"]:
                notes.append(
                    f"{tag} repeat expansion differs by convention (neither match nor mismatch): music21 takes repeats again after the "
                    f"D.C./D.S. jump, we do not (we match MuseScore's default)\n          ours   {ours}\n          music21 {played}"
                )
            else:
                line = f"{tag} repeat expansion: playbackOrder plays {ours}, music21 {played}"
                if expect["expansion"]["check"]:
                    problems.append(line)
                else:  # a known difference of another kind, shown but not counted
                    notes.append(f"{line} (not counted: {expect['expansion']['note']})")
    marks = [m.number for m in score.recurse().getElementsByClass(tempo.MetronomeMark)]
    if not marks or abs(marks[0] - expect["tempo"]) > 1e-6:
        problems.append(f"tempo: expected {expect['tempo']}, music21 {marks[:1]}")
    return problems, notes


def stripties_voice_probe():
    """One tied C4 in each of two voices, overlapping: what .stripTies() gives, against what the Tie objects say."""

    def n(dur, voice, tie=""):
        t = "".join(f'<tie type="{x}"/>' for x in tie.split(",") if x)
        return f"<note><pitch><step>C</step><octave>4</octave></pitch><duration>{dur}</duration>{t}<voice>{voice}</voice></note>"

    rest = lambda dur: f"<note><rest/><duration>{dur}</duration><voice>2</voice></note>"
    back = "<backup><duration>4</duration></backup>"
    m1 = n(2, 1, "start") + n(2, 1, "stop,start") + back + rest(2) + n(2, 2, "start")
    m2 = n(4, 1, "stop") + back + n(2, 2, "stop") + rest(2)
    xml = (
        '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">'
        f'<measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>{m1}</measure>'
        f'<measure number="2">{m2}</measure></part></score-partwise>'
    )
    part = converter.parse(xml, format="musicxml").parts[0]
    strip = sorted((r(x.offset), r(x.quarterLength)) for x in part.stripTies(inPlace=False).flatten().notes)
    ties = [(o, q) for o, _, q in merged_by_tie_marks(part)]
    return strip, sorted(ties)


def checked(expect):
    """What was compared, so a case that compares nothing cannot pass unnoticed."""
    parts = expect["parts"]
    count = lambda k: sum(len(p[k]) for p in parts)
    return (
        f"{len(parts)} parts, {count('notes')} notes, {count('lyrics')} lyrics, {count('dynamics')} dynamics, "
        f"{count('hairpins')} hairpins, {count('slurs')} slurs, {count('chords')} chord symbols, plays {expect['playedMeasures']} of {expect['measureCount']} measures"
    )


def main():
    folder = Path(sys.argv[1])
    total = 0
    strip, ties = stripties_voice_probe()
    print(f"probe: two tied C4 in two overlapping voices, (offset, length): .stripTies() {strip}; Tie objects {ties}; true {[(0.0, 8.0), (2.0, 4.0)]}\n")
    for exp_file in sorted(folder.glob("*.expect.json")):
        expect = json.loads(exp_file.read_text())
        path = folder / (exp_file.name.replace(".expect.json", ".musicxml"))
        try:
            problems, notes = check_case(path, expect)
        except Exception as e:  # a parse failure is the loudest mismatch there is
            problems, notes = [f"music21 could not read it: {type(e).__name__}: {e}"], []
        total += len(problems)
        print(f"{'OK  ' if not problems else 'DIFF'} {expect['name']}  ({checked(expect)})")
        for p in problems:
            print(f"     - {p}")
        for n in notes:
            print(f"     . {n}")
    print(f"\n{total} mismatch(es)")
    sys.exit(1 if total else 0)


if __name__ == "__main__":
    main()
