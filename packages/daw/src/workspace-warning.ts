/** The structured form of `Workspace.cells.warnings`: a stable code, a severity, the readable sentence and the time it was recorded. */

/**
 * Every code a Workspace records, with its severity. A code names the cause, not the wording: sentences may change, codes do not, so branch on `code`.
 * `"error"` means audio is missing or wrong (a device that does not sound), `"warning"` means the song plays but differs from what the file or the caller asked for.
 */
export const WORKSPACE_WARNING_CODES = {
  /** A WebCLAP device has no bundle URL (or `resolveBundle` found none); it passes no audio. */
  "device.no-bundle": "error",
  /** The bundle loaded but holds a plug-in with another CLAP ID than the device names. */
  "device.clap-id-mismatch": "error",
  /** The device's bundle could not be fetched or started, or its saved state could not be restored. */
  "device.load-failed": "error",
  /** A device's parameter values could not be written to the song. */
  "device.state-not-stored": "warning",
  /** A custom insert plays dry: no definition in `WorkspaceOptions.effects`, a failing `create` or load, or an automation lane it cannot follow. */
  "effect.insert-dry": "warning",
  /** A track's generator has no definition in `WorkspaceOptions.generators`; the track plays its clips only. */
  "generator.not-defined": "warning",
  /** A generator's `generate` threw, or returned notes that break its rules, for one window. */
  "generator.failed": "warning",
  /** A track needs more latency compensation than the 1 second limit and is clamped. */
  "latency.clamped": "warning",
  /** A sidechain's source track is gone: the insert's input is silent. Undo of the delete, or a new source, brings it back. */
  "sidechain.source-missing": "warning",
  /** A sidechain names an input the live insert does not have (a Compressor's `"sidechain"` on a Filter, a rack insert without a Sidechain In module): it keys nothing. */
  "sidechain.input-missing": "warning",
  /** Stretched audio clips of an opened file play varispeed because no `stretch` processor was given. */
  "stretch.varispeed": "warning",
  /** The stretch processor failed on one clip; it plays varispeed. */
  "stretch.render-failed": "warning",
  /** `renderStems` only: a muted track's stem is silent. */
  "stem.muted": "warning",
  /** `renderStems` only: a MIDI track with no instrument, plug-in or saved sampler has a silent stem. */
  "stem.no-instrument": "warning",
  /** A sentence from the `.dawproject` reader, the audio decoder or the caller's `WorkspaceOptions.warnings`: read `message`; these are not split further. */
  "file.read": "warning",
} as const;

/** A code of `WORKSPACE_WARNING_CODES`. */
export type WorkspaceWarningCode = keyof typeof WORKSPACE_WARNING_CODES;

/** How serious a warning is; fixed per code. */
export type WorkspaceWarningSeverity = (typeof WORKSPACE_WARNING_CODES)[WorkspaceWarningCode];

/** One entry of `workspace.cells.warningEntries`. Frozen. */
export type WorkspaceWarning = Readonly<{
  /** Stable cause; see `WORKSPACE_WARNING_CODES`. */
  code: WorkspaceWarningCode;
  /** `"error"` when audio is missing or wrong, else `"warning"`. */
  severity: WorkspaceWarningSeverity;
  /** The readable sentence, the same string as the matching entry of `cells.warnings`. */
  message: string;
  /** When the Workspace recorded it, in milliseconds since the epoch (`Date.now()`). */
  time: number;
}>;

/** What the parts of the runtime call to report a problem. */
export type WarnFn = (message: string, code: WorkspaceWarningCode) => void;

/** A frozen entry for `message` under `code`, stamped now. */
export function makeWarning(message: string, code: WorkspaceWarningCode, time: number = Date.now()): WorkspaceWarning {
  return Object.freeze({ code, severity: WORKSPACE_WARNING_CODES[code], message, time });
}
