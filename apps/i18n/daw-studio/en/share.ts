import type { Messages } from "../types";
import type { share as zh } from "../zh/share";

/** English messages: share notes and audio backup. */
export const share: Messages<typeof zh> = {
  "cmd.shareNotes": "Share notes",
  "cmd.exportBackup": "Export audio backup",
  "file.item.share": "Share notes…",
  "file.item.backup": "Export audio backup…",

  "share.title": "Share notes",
  "share.intro":
    "Before you hand a .dawproject to another music app, see what travels with it and what does not. This is worked out from this project, not tested in a particular app.",
  "share.kept": "Kept",
  "share.kept.sub": "The other app shows it and you can edit it",
  "share.partial": "Partly kept",
  "share.partial.sub": "The data is there, but you only hear it under a condition",
  "share.lost": "Lost",
  "share.lost.sub": "The other app will not have these",
  "share.other": "Notes from the file (original text)",
  "share.none": "None",
  "share.copy": "Copy text",
  "share.copied": "Share notes copied",
  "share.copyFailed": "Could not copy; select the text by hand",
  "share.close": "Close",
  "share.backupHint":
    "So the other person hears it without installing anything: attach an audio backup (mix and track WAVs) with Export audio backup.",
  "share.untested": "It has not been opened and saved again in a specific app, so whether it imports completely is only known once someone tries.",
  "share.text.heading": "Share notes: {title}",

  "share.k.session": "Session scenes and clip slots",
  "share.k.tempoMap": "Track layout and tempo changes",
  "share.k.tempoFixed": "Track layout and a fixed tempo",
  "share.k.audio": "Audio clips",
  "share.k.compressed": "Original compressed audio files (Ogg, MP3, FLAC...) byte for byte",
  "share.k.fades": "Audio clip fades",
  "share.k.gain": "Audio clip gain and gain automation",
  "share.k.midi": "MIDI notes and common controllers",
  "share.k.markers": "Section markers",
  "share.k.volAuto": "Track volume automation",
  "share.k.cc": "MIDI controller lanes (sustain, modulation, pitch bend...)",

  "share.p.baseline": "Audiorective-specific MIDI details and WebCLAP bundle locations",
  "share.p.baseline.why": "Other apps may not recognise this extra data and skip it on opening; the notes themselves are not affected.",
  "share.p.plugin": "Plug-in {name}",
  "share.p.plugin.why":
    "The notes and the plug-in's place are kept, but the sound needs the same CLAP plug-in on the other side; a WebCLAP plug-in's saved sound state only means something to that same plug-in.",
  "share.p.sampler": "The track's own sampler",
  "share.p.sampler.why":
    "The samples live in the file and are only heard in Audiorective apps; another app shows the notes with no sound unless the person gives it an instrument.",
  "share.p.gainMeta": "Gain and gain automation of looped audio clips",
  "share.p.gainMeta.why": "Stored in Audiorective's extra data, which other apps do not apply; attach the audio backup to keep how it sounds.",
  "share.p.gainAuto": "Gain automation of stretched or looped audio clips",
  "share.p.gainAuto.why": "Stored in Audiorective's extra data, which other apps do not apply; attach the audio backup to keep how it sounds.",
  "share.p.tuning": "Custom tuning tables",
  "share.p.tuning.why": "The tuning is stored in extra data; another app plays the notes in plain twelve-tone equal temperament.",
  "share.p.stretch": "Time-stretched audio clips",
  "share.p.stretch.why":
    "Kept as the original audio plus stretch markers; the other app stretches with its own engine, so it can sound a little different.",
  "share.p.tracks15": "Audio backup of a project with more than 15 tracks",
  "share.p.tracks15.why": "The audio backup holds the mix only, without a WAV per track.",

  "share.l.inserts": "Built-in effects (the inserts in a track's effect chain)",
  "share.l.inserts.why":
    "Only Audiorective knows them; in another app these tracks play dry (no effect). Attach the audio backup to keep the effects.",
  "share.l.generator": "Notes made by a generator",
  "share.l.generator.why":
    "The notes are made on the fly by the app that defines the generator and are not in the file; freeze them into a clip before sharing.",
  "share.l.paramAuto": "Automation of effect, plug-in and mixer parameters (except volume)",
  "share.l.paramAuto.why": "Stored in extra data; other apps do not play it.",

  "backup.title": "Export audio backup",
  "backup.intro":
    "Renders the whole song's mix and each track's sound after its fader into one ZIP: mix.wav, tracks/<track>.wav and manifest.json. For people who only want to listen, or as a backup when the other side has no plug-ins.",
  "backup.k.tail": "Tail",
  "backup.tailUnit": "seconds (lets reverb finish; starts from Settings)",
  "backup.tailLabel": "Tail seconds",
  "backup.notes.tracks": "{n} tracks: a mix and one WAV per track.",
  "backup.notes.many": "{n} tracks, more than 15: the mix only, without a WAV per track.",
  "backup.notes.filters": "The backup is a copy of the song itself; it ignores the current solo and mute.",
  "backup.go": "Export ZIP",
  "backup.cancel": "Cancel",
  "backup.close": "Close",
  "backup.rendering": "Rendering {pct}%",
  "backup.writing": "Writing the file…",
  "backup.done": "Audio backup exported ({name}, {size})",
  "backup.doneLine": "Done: {name}, {size}, {sec} s.",
  "backup.cancelled": "Cancelled; no file was left behind.",
  "backup.cancelledToast": "Audio backup cancelled",
  "backup.failed": "The backup was not exported",
  "backup.failedToast": "Audio backup failed",
  "backup.why": "Reason: {message}",
  "backup.unresolved":
    "Some plug-ins or effects cannot be found on this computer, so the backup would be missing sound; the app will not hand over an incomplete backup. Add the missing plug-in or effect, then export again.",
  "backup.unresolvedHow": "Missing: {message}",
  "backup.storage": "The browser's temporary storage is full or cannot be written; free some space and try again.",
  "backup.alloc": "The song is too long for the browser to allocate the memory to render it.",
  "backup.noPicker": "This browser has no Save As window; the file downloads when it is done.",
  "backup.pickerCancelled": "No place to save was chosen",
  "backup.busy": "A backup is exporting; wait for it to finish or cancel it.",
};
