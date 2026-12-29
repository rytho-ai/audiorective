/** Words to sounds, sounds to gestures, and the agent's `sing` with lyrics. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { agentTools } from "../src/agent";
import { RANGE } from "../src/input";
import { toNote, type Song } from "../src/songs";
import { faceCurves } from "../src/voice/face.js";
import { parseDictionary } from "../src/voice/lyrics/english.js";
import { loadData, needs, readLyrics, type LyricData } from "../src/voice/lyrics/index.js";
import { parseLexicon, withTraditional } from "../src/voice/lyrics/mandarin.js";
import { planSong } from "../src/voice/plan.js";
import { Singer } from "../src/voice/singer.js";

const unpacked = (name: string) => gunzipSync(readFileSync(new URL(`../public/data/${name}`, import.meta.url))).toString();
let data: LyricData;
beforeAll(() => {
  data = { dictionary: parseDictionary(unpacked("cmudict.txt.gz")), lexicon: parseLexicon(unpacked("mandarin.txt.gz")) };
});

const sung = (lyrics: string, beats = 1, midi = 60) => readLyrics(lyrics, data).map((syllable) => ({ midi, beats, syllable }));

describe("front ends", () => {
  it("read every line as the original program does, field by field", () => {
    const lines = readFileSync(new URL("./fixtures/original-syllables.jsonl", import.meta.url))
      .toString()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { text: string; syllables: unknown[] });
    expect(lines.length).toBeGreaterThan(10);
    for (const { text, syllables } of lines) expect(readLyrics(text, data), text).toStrictEqual(syllables);
  });
  it("asks only for the data the lyrics need", () => {
    expect(needs("さくら ~ nǐ hǎo")).toEqual([]);
    expect(needs("hello さくら")).toEqual(["dictionary"]);
    expect(needs("你好")).toEqual(["lexicon"]);
    expect(needs("你好 hello")).toEqual(["lexicon", "dictionary"]);
  });
  it("tells what it cannot sing", () => {
    const report: { unread?: { index: number; char: string }[] } = {};
    readLyrics("我有 3 只 猫, 빵!", data, report);
    expect(report.unread?.map((u) => u.char)).toEqual(["3", "빵"]);
  });
});

describe("traditional characters", () => {
  const sounds = (text: string, lexicon = data.lexicon) => readLyrics(text, { lexicon }).map(({ text: _, ...sound }) => sound);
  it("read as the same line in simplified ones", () => {
    const lexicon = withTraditional(data.lexicon!, unpacked("traditional.txt.gz"));
    for (const [traditional, simplified] of [
      ["看著銀行門口", "看着银行门口"],
      ["音樂響起，睡著了", "音乐响起，睡着了"],
      ["乾杯，還給我", "干杯，还给我"],
      ["頭髮很長，長大了", "头发很长，长大了"],
      ["執著，著急，沒關係", "执着，着急，没关系"],
    ] as const)
      expect(sounds(traditional, lexicon), traditional).toEqual(sounds(simplified));
    // where the traditional character means its own reading
    expect(sounds("著名", lexicon)[0]!.nucleus).toEqual({ ipa: "u̠" });
    expect(sounds("乾坤", lexicon)[0]!.nucleus).toEqual({ ipa: "iɛ" });
    expect(sounds("你好，银行长在哪儿", lexicon)).toEqual(sounds("你好，银行长在哪儿"));
  });
});

describe("timing", () => {
  it("brings the voice of an aspirated initial in on the beat", () => {
    const plan = planSong(sung("好 跑 快"), { bpm: 80, body: "man" });
    const vowels = plan.segments.filter((s) => s.ipa === "a");
    // 好's h lags 27 ms, 跑's p 90 ms: their vowels start that long before the beat
    expect(plan.notes[0]!.t - vowels[0]!.t0).toBeCloseTo(0.027, 6);
    expect(plan.notes[1]!.t - vowels[1]!.t0).toBeCloseTo(0.09, 6);
    // 快: the medial takes the lag and still ends on the beat
    expect(plan.segments.find((s) => s.ipa === "u̠")!.t1).toBeCloseTo(plan.notes[2]!.t, 6);
    expect(plan.phrases[0]!.start).toBeGreaterThanOrEqual(0);
  });
  it("closes a rhyme in one movement and holds the nasal at the end of a phrase", () => {
    const plan = planSong(sung("安", 2), { bpm: 60, body: "woman" });
    const labels = plan.gestures.map((g) => g.label);
    for (const label of ["nasal vowel", "coda approach", "coda held"]) expect(labels).toContain(label);
    const n = plan.segments.find((s) => s.ipa === "n")!;
    expect(n.t1 - n.t0).toBeCloseTo(0.07, 6);
  });
  it("breathes at punctuation and keeps a fast note its vowel", () => {
    const plan = planSong(sung("好，好", 1), { bpm: 120, body: "man" });
    const vowels = plan.segments.filter((s) => s.ipa === "a");
    expect(plan.gestures.filter((g) => g.label === "breath")).toHaveLength(2);
    expect(vowels).toHaveLength(2);
    const fast = planSong(sung("跑跑跑跑", 0.25), { bpm: 160, body: "man" });
    for (const s of fast.segments.filter((s) => s.kind === "vowel" && s.ipa === "a")) expect(s.t1 - s.t0).toBeGreaterThan(0.03);
  });
  it("sings every sound of the three languages, both bodies", { timeout: 60_000 }, () => {
    const notes = sung("知 吃 诗 日 鸡 七 西 鱼 绿 二 翁 四 嗯 ふ ひ にゃ じゃ ぎゃ ざ がっこう かん あっ little", 0.5);
    for (const body of ["man", "woman"] as const) {
      const plan = planSong(notes, { bpm: 150, body });
      const singer = new Singer(48000, body);
      singer.setScore(plan);
      const out = new Float32Array(Math.ceil((plan.end + 0.3) * 48000));
      singer.process(out, 0, out.length);
      expect(out.every(Number.isFinite)).toBe(true);
      expect(Math.max(...out.subarray(0, 48000).map(Math.abs))).toBeGreaterThan(0.02);
    }
  });
  it("rounds the lips for ü and curls the tongue for a retroflex", () => {
    const plan = planSong(sung("衣 鱼 是", 2), { bpm: 60, body: "woman" });
    const face = faceCurves(plan, { rate: 100 });
    const at = (curve: Float32Array, note: number) => curve[Math.round((plan.notes[note]!.t + 1) * 100)]!;
    expect(at(face.lipWidth, 1)).toBeLessThan(at(face.lipWidth, 0) * 0.6);
    expect(at(face.lipProtrusion, 1)).toBeGreaterThan(at(face.lipProtrusion, 0) + 0.3);
    expect(at(face.tongueCurl, 2)).toBeGreaterThan(0.5);
    expect(at(face.tongueCurl, 0)).toBeLessThan(0.1);
  });
});

describe("sing", () => {
  const songs: Song[] = [];
  const page = {
    audio: { context: { state: "running" } } as never,
    sing: async (song: Song) => (songs.push(song), true),
    stop: () => {},
    current: () => ({}),
  };
  const sing = async (args: unknown) => {
    const result = await agentTools(page)
      .find((t) => t.name === "sing")!
      .call(args as never);
    return { error: !!result.isError, text: result.content };
  };
  beforeAll(() => {
    vi.stubGlobal("fetch", async (url: string) => new Response(readFileSync(new URL(`../public/${url}`, import.meta.url))));
  });
  const line = (n: number, midi = 67) => Array.from({ length: n }, () => [midi, 1]);

  it("takes lyrics and shows them on stage", async () => {
    const answer = await sing({ bpm: 90, woman: { lyrics: "你好 ~ さくら, little", notes: line(8) } });
    expect(answer.error, answer.text).toBe(false);
    const part = songs.at(-1)!.parts.woman;
    expect(part.map((n) => n[2])).toEqual(["你-", "好", "", "さ-", "く-", "ら", "lit-", "tle"]);
    expect(planSong(part.map(toNote), { bpm: 90, body: "woman" }).notes).toHaveLength(8);
  });
  it("says which words or notes do not match", async () => {
    const many = await sing({ bpm: 90, woman: { lyrics: "床前明月光，疑是地上霜", notes: [...line(5), [0, 1], ...line(4)] } });
    expect(many.error).toBe(true);
    expect(many.text).toContain("Phrase 2 “疑 是 地 上 霜” has 5 syllables; its notes are 7 to 10 (4).");
    expect(many.text).toContain("No note is left for “霜”");
    const few = await sing({ bpm: 90, woman: { lyrics: "hello", notes: line(3) } });
    expect(few.text).toContain("Note 3 has no syllable");
    expect((await sing({ bpm: 90, woman: { lyrics: "we are 2", notes: line(3) } })).text).toContain("“2” (character 8");
    expect((await sing({ bpm: 90, woman: { lyrics: "你", notes: [[60]] } })).text).toContain("Note 1 is [60]");
    expect((await sing({ bpm: 90, woman: { lyrics: "la", notes: [["67", "1"]] } })).text).toContain("Note 1 is");
    expect((await sing({ bpm: 90, woman: { lyrics: "🎵 !", notes: line(1) } })).text).toContain("There are no words to sing");
  });
  it("names the whole word it cannot sing, and why", async () => {
    const answer = async (lyrics: string) => (await sing({ bpm: 90, woman: { lyrics, notes: line(3) } })).text;
    expect(await answer("shh, my love")).toContain("“shh” (character 1 of the lyrics) has no vowel");
    expect(await answer("사랑해 you")).toContain("“사랑해” (character 1");
    expect(await answer("100% you")).toContain("“100%” (character 1");
    expect(await answer("rock & roll")).toContain("“&” (character 6");
  });
  it("reads the page's own files: traditional characters, and tone marks typed apart", async () => {
    const part = async (lyrics: string) => {
      const answer = await sing({ bpm: 90, woman: { lyrics, notes: line(2) } });
      expect(answer.error, answer.text).toBe(false);
      return songs.at(-1)!.parts.woman.map((n) => ({ ...(n[3] as object), text: "" }));
    };
    expect(await part("銀行")).toEqual(await part("银行"));
    expect(await part("nǐ hǎo".normalize("NFD"))).toEqual(await part("nǐ hǎo"));
  });
  it("says which note is out of range and what transposition fits", async () => {
    const [low, high] = RANGE.man;
    const answer = await sing({
      bpm: 90,
      man: {
        lyrics: "你好吗",
        notes: [
          [67, 1],
          [72, 1],
          [74, 1],
        ],
      },
    });
    expect(answer.text).toContain(`Note 1 (“你”): midi 67 is above this singer (${low} to ${high}).`);
    expect(answer.text).toContain("Transposing every note of this part by -12 semitones fits.");
    const old = await sing({ bpm: 90, man: [{ midi: 40, beats: 1, nucleus: "a" }] });
    expect(old.text).toContain("Transposing every note of this part by +12 semitones fits.");
  });
  it("still takes notes and sounds", async () => {
    const answer = await sing({ bpm: 90, man: [{ midi: 55, beats: 2, text: "Oh", nucleus: "oʊ" }] });
    expect(answer.error, answer.text).toBe(false);
    expect(songs.at(-1)!.parts.man).toEqual([[55, 2, "Oh", "|oʊ|"]]);
  });
  it("fetches a dictionary once", async () => {
    const read = vi.fn(async () => "cat\tK AE1 T");
    await loadData("cat", "x/", read);
    await loadData("cat", "x/", read);
    expect(read.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe("connected diction", () => {
  it("joins a shared stop once and keeps the source available for another take", () => {
    const notes = sung("hot tea", 0.3);
    const original = structuredClone(notes);
    const fast = planSong(notes, { bpm: 120 });
    expect(fast.notes[0]!.syllable!.coda).toHaveLength(0);
    expect(fast.notes[1]!.syllable!.onset).toMatchObject([{ ipa: "t", dur: 0.066, vot: 0.032 }]);
    const separate = planSong([notes[0]!, { midi: 0, beats: 0.5 }, notes[1]!], { bpm: 60 });
    expect(separate.notes[0]!.syllable!.coda).toHaveLength(1);
    expect(separate.notes[1]!.syllable!.onset).toMatchObject([{ ipa: "t", vot: 0.044 }]);
    expect(notes).toEqual(original);
  });
  it("leaves the timing of Mandarin initials intact on short notes", () => {
    const part = sung("天空", 0.25);
    const plan = planSong(part, { bpm: 115, body: "woman" });
    expect(plan.notes.map((n) => n.syllable)).toEqual(part.map((n) => n.syllable));
  });
});
