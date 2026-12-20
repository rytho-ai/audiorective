/**
 * One shared room. The song holds an effect bus with daw's built-in reverb (`ROOM_BUS`) and every part sends to it after its
 * fader, so the dry level of a part never changes. One number, `amount` (0 to 1), is the whole control: it is stored in the
 * song (`roomExt`) and sets the level of every part's send. `syncRoom` makes the Project match it; call it inside the same
 * edit that adds or removes parts, and the playback mirror copies the bus and the sends.
 */
import { t } from "./i18n";
import { defineExtension, type EffectSlot, type Project, type ProjectTrack } from "@audiorective/daw/project";

export const ROOM_BUS = "room";
/** The room a song starts with: a quarter of the send range. */
export const DEFAULT_ROOM = 0.25;
/** Linear send gain at 100%. The built-in reverb is quiet: at a send of 1 (25%) its tail sits about 19 dB under a held note. */
export const ROOM_SEND_FULL = 4;
/** Seconds for the tail to fall 60 dB (a small hall) and the silence before it starts. */
export const ROOM_DECAY = 1.8;
export const ROOM_PREDELAY = 0.05;

export type RoomData = Readonly<{ amount: number }>;
/** The shared room's amount, 0 to 1, saved with the song. */
export const roomExt = defineExtension({
  id: "score.room",
  version: 1,
  defaultValue: (): RoomData => ({ amount: DEFAULT_ROOM }),
  validate: (data): RoomData => {
    const amount = (data as { amount?: unknown } | null)?.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount)) throw new TypeError("room amount must be a number");
    return { amount: clampRoom(amount) };
  },
  summary: (d) => ({ room: `${Math.round(d.amount * 100)}% of the shared room reverb (every part sends to it after its fader)` }),
});

export const clampRoom = (amount: number): number => Math.max(0, Math.min(1, Math.round(amount * 100) / 100));
/** The send gain every part uses for a room amount. */
export const roomGain = (amount: number): number => Math.round(clampRoom(amount) * ROOM_SEND_FULL * 10000) / 10000;

const isPart = (t: ProjectTrack) => t.kind === "midi";

/**
 * Make the Project hold the room: the bus with its reverb (added when missing), and one send from every MIDI track at the
 * song's amount (added, corrected or dropped when a part came or went). Changes nothing that is already right. Call inside an edit
 * when it adds or removes anything, or outside one for a level change alone.
 */
export function syncRoom(project: Project): void {
  const amount = project.extension(roomExt).value.amount;
  if (!project.tracks.some((t) => t.id === ROOM_BUS)) {
    project.addTrack(t("room.bus"), "bus", { id: ROOM_BUS, busRole: "effect" });
    const reverb: EffectSlot = { id: "room", type: "reverb", enabled: true, wet: 1, decay: ROOM_DECAY, preDelay: ROOM_PREDELAY };
    project.setTrackEffects(ROOM_BUS, [reverb]);
  }
  const gain = roomGain(amount);
  for (const track of project.tracks.filter(isPart)) {
    const send = track.routing.sends.find((s) => s.busId === ROOM_BUS);
    if (send?.gain === gain) continue;
    if (send) project.setTrackSendGain(track.id, ROOM_BUS, gain);
    else
      project.setTrackRouting(track.id, {
        outputBusId: track.routing.outputBusId,
        sends: [...track.routing.sends, { busId: ROOM_BUS, gain }],
      });
  }
}

/** Set the room's amount (clamped to 0..1) and bring every send to it. Like a volume move: outside `project.edit` it makes no Undo step. */
export function setRoom(project: Project, amount: number): void {
  project.extension(roomExt).set({ amount: clampRoom(amount) });
  syncRoom(project);
}

/** The room's amount in the song. */
export const roomAmount = (project: Project): number => project.extension(roomExt).value.amount;
