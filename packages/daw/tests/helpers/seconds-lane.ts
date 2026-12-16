import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/**
 * `b-bitwig-native` with its audio clip's lane in seconds instead of beats (100 BPM: a beat is 0.6 s). A beat-warped clip follows the song's tempo and
 * is read as a warped clip; the same clip on a seconds lane is a fixed stretch, which is what the offline stretch tests below are about.
 */
export function secondsLane(archive: Uint8Array): Uint8Array {
  const entries = unzipSync(archive);
  let xml = strFromU8(entries["project.xml"]);
  const swaps: Array<[string, string]> = [
    ['<Clips id="id39">', '<Clips id="id39" timeUnit="seconds">'],
    [
      '<Clip time="1.0" duration="8.0" playStart="0.0" loopStart="0.0" loopEnd="8.0" fadeTimeUnit="beats"',
      '<Clip time="0.6" duration="4.8" playStart="0.0" loopStart="0.0" loopEnd="4.8" fadeTimeUnit="seconds"',
    ],
    [
      '<Clip time="0.0" duration="8.0" contentTimeUnit="beats" playStart="0.0" fadeTimeUnit="beats"',
      '<Clip time="0.0" duration="4.8" contentTimeUnit="seconds" playStart="0.0" fadeTimeUnit="seconds"',
    ],
    ['<Warps contentTimeUnit="seconds" timeUnit="beats"', '<Warps contentTimeUnit="seconds" timeUnit="seconds"'],
    ['<Warp time="8.0" contentTime="4.0"/>', '<Warp time="4.8" contentTime="4.0"/>'],
  ];
  for (const [from, to] of swaps) {
    if (!xml.includes(from)) throw new Error(`secondsLane: ${from} is not in the fixture`);
    xml = xml.replace(from, to);
  }
  entries["project.xml"] = strToU8(xml);
  return zipSync(entries);
}
