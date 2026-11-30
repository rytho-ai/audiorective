import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { Project, openDawProject, saveDawProject } from "../src";

const BEATS = [4, 16, 48, 64.5, 100];

describe("markers and automation saved in seconds are written as the beats they were made from", () => {
  for (const bpm of [120, 93, 127.3, 110, 100]) {
    test(`${bpm} BPM with tempo changes`, async () => {
      const project = new Project({ bpm });
      project.setTempoChanges([
        { beat: 32, bpm: bpm + 17 },
        { beat: 56, bpm: bpm - 11 },
      ]);
      const track = project.addTrack("Keys", "midi");
      project.setMarkers(BEATS.map((beat) => ({ time: project.tempoMap.beatToSeconds(beat), name: `m${beat}` })));
      project.setVolumeAutomation(
        track.id,
        BEATS.map((beat) => ({ time: project.tempoMap.beatToSeconds(beat), value: 0.5, shape: "linear" as const })),
      );

      const first = await saveDawProject(project);
      const reopened = (await openDawProject(first)).project;
      const second = await saveDawProject(reopened);
      // The file stores the beats the times were made from, on the first save and after a round trip through seconds.
      for (const bytes of [first, second]) {
        const xml = strFromU8(unzipSync(bytes)["project.xml"]!);
        const times = [...xml.matchAll(/<(?:Marker|RealPoint) time="([^"]+)"/g)].map((match) => Number(match[1]));
        expect(times.slice(0, BEATS.length * 2).sort((x, y) => x - y)).toEqual([...BEATS, ...BEATS].sort((x, y) => x - y));
      }
      const map = reopened.tempoMap;
      reopened.markers.forEach((marker, i) => expect(map.secondsToBeat(marker.time)).toBeCloseTo(BEATS[i]!, 9));
      reopened.tracks[0]!.volumeAutomation!.forEach((point, i) => expect(map.secondsToBeat(point.time)).toBeCloseTo(BEATS[i]!, 9));
    });
  }
});
