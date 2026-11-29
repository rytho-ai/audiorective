import { describe, expect, it } from "vitest";
import { defineOperation, type ProjectEditOperation } from "../src/project";
import { fingerprint, version, world } from "./edit-ops-support";

describe("an edit that changes nothing does not advance the version", () => {
  const send = (w: ReturnType<typeof world>, ops: ProjectEditOperation[], expectedVersion = version(w.project)) =>
    w.project.applyEdits({ expectedVersion, label: "Redundant", ops });
  const expectUntouched = (w: ReturnType<typeof world>, v: string, entries: number, before: string, receipt: ReturnType<typeof send>) => {
    expect(receipt).toMatchObject({ status: "applied", version: v, created: [], changed: [], removed: [] });
    expect(receipt).not.toHaveProperty("id");
    expect(version(w.project)).toBe(v);
    expect(w.project.cells.historyEntries.value).toHaveLength(entries);
    expect(fingerprint(w.project)).toBe(before);
  };

  it("keeps the version for a track volume set to its current value", () => {
    const w = world();
    const v = version(w.project);
    const entries = w.project.cells.historyEntries.value.length;
    const before = fingerprint(w.project);
    const receipt = send(w, [{ type: "setTrackVolume", trackId: w.drums.id, volume: w.drums.volume }]);
    expectUntouched(w, v, entries, before, receipt);
  });

  it("keeps the version for a clip moved to its own position", () => {
    const w = world();
    const v = version(w.project);
    const entries = w.project.cells.historyEntries.value.length;
    const before = fingerprint(w.project);
    const receipt = send(w, [{ type: "moveClip", clip: { clipId: w.take.id }, position: { atBeat: 4 } }]);
    expectUntouched(w, v, entries, before, receipt);
  });

  it("keeps the version for an operation that changes nothing", () => {
    const w = world();
    w.project.operations.register(
      defineOperation({
        name: "same-volume",
        description: "Sets the drums to the volume they have",
        input: { type: "object" },
        run: (target) => target.setTrackVolume(w.drums.id, w.drums.volume),
      }),
    );
    const v = version(w.project);
    const entries = w.project.cells.historyEntries.value.length;
    w.project.operations.call("same-volume", {});
    expect(version(w.project)).toBe(v);
    expect(w.project.cells.historyEntries.value).toHaveLength(entries);
  });

  it("advances the version once and records one entry when any op changes something", () => {
    const w = world();
    const v = version(w.project);
    const receipt = send(w, [
      { type: "setTrackVolume", trackId: w.drums.id, volume: w.drums.volume },
      { type: "setTrackVolume", trackId: w.keys.id, volume: 0.25 },
    ]);
    expect(receipt.status).toBe("applied");
    expect(version(w.project)).not.toBe(v);
    expect(w.project.cells.historyEntries.value).toHaveLength(1);
    expect(w.project.cells.version.value).toBe((receipt as { version: string }).version);
  });

  it("does not stale another writer's expectedVersion", () => {
    const w = world();
    const read = version(w.project);
    send(w, [{ type: "setTrackVolume", trackId: w.drums.id, volume: w.drums.volume }], read);
    const other = send(w, [{ type: "setTrackVolume", trackId: w.keys.id, volume: 0.3 }], read);
    expect(other.status).toBe("applied");
    expect(w.project.tracks.find((track) => track.id === w.keys.id)!.volume).toBe(0.3);
  });
});

describe("a clip selector error says what is expected", () => {
  it("names the { clipId } form", () => {
    const w = world();
    const receipt = w.project.applyEdits({
      expectedVersion: version(w.project),
      label: "Bad selector",
      ops: [{ type: "moveClip", clip: w.take.id, position: { atBeat: 1 } } as unknown as ProjectEditOperation],
    });
    expect(receipt).toMatchObject({
      status: "rejected",
      code: "invalid-operation",
      reason: expect.stringContaining('Edit needs a clip selector such as { clipId: "…" }.'),
    });
  });
});
