/** The shared room as data: one effect bus with a reverb, a send from every part at the song's amount, kept through edits, the playback mirror and a .dawproject file. */
import { openDawProject, saveDawProject } from "@audiorective/daw/dawproject";
import { describe, expect, it } from "vitest";
import { createPlayback } from "@audiorective/daw/score";
import { DEFAULT_ROOM, ROOM_BUS, ROOM_SEND_FULL, roomAmount, roomExt, roomGain, setRoom, syncRoom } from "../src/room";
import { createScore } from "../src/templates";

const parts = (p: ReturnType<typeof createScore>["project"]) => p.tracks.filter((t) => t.kind === "midi");
const gains = (p: ReturnType<typeof createScore>["project"]) => parts(p).map((t) => t.routing.sends.find((s) => s.busId === ROOM_BUS)?.gain);

describe("the room in a song", () => {
  it("is an effect bus with a reverb, and every part sends to it at the default amount", () => {
    const { project } = createScore("quartet");
    const bus = project.tracks.find((t) => t.id === ROOM_BUS)!;
    expect(bus.kind).toBe("bus");
    expect(bus.busRole).toBe("effect");
    expect(bus.effects).toMatchObject([{ type: "reverb", enabled: true, wet: 1 }]);
    expect(roomAmount(project)).toBe(DEFAULT_ROOM);
    expect(gains(project)).toEqual(Array(4).fill(roomGain(DEFAULT_ROOM)));
    expect(roomGain(DEFAULT_ROOM)).toBeCloseTo(0.25 * ROOM_SEND_FULL, 6);
  });

  it("leaves the dry path alone: parts keep their level and main output, the sends are the only addition", () => {
    const { project } = createScore("winds");
    for (const t of parts(project)) {
      expect(t.volume).toBe(1);
      expect(t.routing.outputBusId).toBeNull();
      expect(t.routing.sends).toHaveLength(1);
    }
    setRoom(project, 1);
    for (const t of parts(project)) expect([t.volume, t.routing.outputBusId]).toEqual([1, null]);
  });

  it("moves every send with the amount, clamps it, and stores it in the song", () => {
    const { project } = createScore("satb");
    setRoom(project, 0.5);
    expect(gains(project)).toEqual(Array(4).fill(roomGain(0.5)));
    setRoom(project, 7);
    expect(roomAmount(project)).toBe(1);
    setRoom(project, 0);
    expect(gains(project)).toEqual(Array(4).fill(0));
    expect(project.extension(roomExt).value).toEqual({ amount: 0 });
  });

  it("keeps the sends consistent when a part is added or removed", () => {
    const { project } = createScore("quartet");
    setRoom(project, 0.4);
    const added = project.addTrack("New", "midi");
    expect(project.tracks.find((t) => t.id === added.id)!.routing.sends).toEqual([]);
    syncRoom(project);
    expect(gains(project)).toEqual(Array(5).fill(roomGain(0.4)));
    project.removeTrack(parts(project)[0].id);
    syncRoom(project);
    expect(gains(project)).toEqual(Array(4).fill(roomGain(0.4)));
    expect(project.tracks.filter((t) => t.id === ROOM_BUS)).toHaveLength(1);
    const before = JSON.stringify(project.tracks.map((t) => t.routing));
    syncRoom(project); // nothing to correct: nothing changes
    expect(JSON.stringify(project.tracks.map((t) => t.routing))).toBe(before);
  });

  it("is rebuilt when a track set is replaced, as an import does", () => {
    const { project } = createScore("quartet");
    for (const t of [...project.tracks]) project.removeTrack(t.id);
    project.addTrack("Only", "midi");
    syncRoom(project);
    expect(project.tracks.map((t) => t.id)).toContain(ROOM_BUS);
    expect(gains(project)).toEqual([roomGain(DEFAULT_ROOM)]);
  });
});

describe("the room in the playback Project", () => {
  it("copies the bus with its reverb and every send, and follows the amount", () => {
    const { project } = createScore("winds");
    const mirror = createPlayback(project);
    const bus = mirror.project.tracks.find((t) => t.id === ROOM_BUS)!;
    expect(bus.busRole).toBe("effect");
    expect(bus.effects).toEqual(project.tracks.find((t) => t.id === ROOM_BUS)!.effects);
    const sent = () => mirror.project.tracks.filter((t) => t.kind === "midi").map((t) => t.routing.sends.map((s) => [s.busId, s.gain]));
    expect(sent()).toEqual(Array(3).fill([[ROOM_BUS, roomGain(DEFAULT_ROOM)]]));
    setRoom(project, 0.8);
    mirror.refresh();
    expect(sent()).toEqual(Array(3).fill([[ROOM_BUS, roomGain(0.8)]]));
    expect(mirror.project.tracks.at(-1)!.id).toBe(ROOM_BUS); // the parts keep their places
  });
});

describe("the room in a .dawproject file", () => {
  it("keeps the bus, its reverb, the sends and the amount", () => {
    const { project } = createScore("quartet");
    setRoom(project, 0.6);
    const reopened = openDawProject(saveDawProject(project)).project;
    const bus = reopened.tracks.find((t) => t.id === ROOM_BUS)!;
    expect(bus.kind).toBe("bus");
    expect(bus.busRole).toBe("effect");
    expect(bus.effects).toMatchObject([{ type: "reverb", decay: 1.8, preDelay: 0.05, wet: 1 }]);
    expect(gains(reopened).map((g) => +g!.toFixed(4))).toEqual(Array(4).fill(roomGain(0.6)));
    expect(roomAmount(reopened)).toBe(0.6);
  });
});
