import { summarizePeaks, type PeakSummary } from "@audiorective/core/peaks";
import { warpedSourceAt, type AudioClip, type BeatRange } from "@audiorective/daw/project";
import { HEADER_W } from "../../layout";
import { activeTheme, token } from "../../theme";

/**
 * Zoom-aware arrangement waveform of one audio clip: paints only the part of the clip that is on screen, one peak pair per
 * pixel. File-backed clips draw from their overview peaks until the zoom outgrows it; then the visible source window is
 * read in tiles and summarised finer. In-memory (PCM) clips are summarised straight from their samples.
 * All five skins draw from those same peaks into the same canvas without changing its bounds.
 */

type Bins = Pick<PeakSummary, "min" | "max" | "framesPerPeak">;
type AudioMediaLike = NonNullable<AudioClip["media"]>;
type MediaTiles = { tiles: Map<number, PeakSummary | null>; tileFrames: number };

const FINE_PX_PER_SECOND = 100; // beyond this a file-backed clip asks for finer peaks than the overview
const TILE_SECONDS = 2;
const TILE_LIMIT = 24;
const READ_LIMIT = 4;

const mediaTiles = new WeakMap<AudioMediaLike, MediaTiles>();
const pcmOverview = new WeakMap<readonly Float32Array[], PeakSummary>();
let pending = 0;

function tilesFor(media: AudioMediaLike): MediaTiles {
  let t = mediaTiles.get(media);
  if (!t) mediaTiles.set(media, (t = { tiles: new Map(), tileFrames: Math.round(media.sampleRate * TILE_SECONDS) }));
  return t;
}

function pcmBins(clip: Extract<AudioClip, { channels: readonly Float32Array[] }>): PeakSummary | undefined {
  const channels = clip.channels;
  if (!channels?.[0]?.length) return undefined;
  let s = pcmOverview.get(channels);
  if (!s) {
    s = summarizePeaks(
      { channels, sampleRate: clip.sampleRate },
      { framesPerPeak: Math.max(1, Math.floor(clip.sampleRate / 3000), Math.ceil(channels[0].length / 500_000)) },
    );
    pcmOverview.set(channels, s);
  }
  return s;
}

const extentOf = new WeakMap<object, number>();
function extent(peaks: { min: ArrayLike<number>; max: ArrayLike<number> }): number {
  let e = extentOf.get(peaks);
  if (e === undefined) {
    e = 0.05;
    for (let i = 0; i < peaks.max.length; i++) e = Math.max(e, peaks.max[i]!, -peaks.min[i]!);
    extentOf.set(peaks, e);
  }
  return e;
}

export interface ZoomThumb {
  /** Repaint on the next frame. */
  schedule(): void;
  dispose(): void;
}

type Thumb = ZoomThumb & { paintNow(): void };
interface Registry {
  thumbs: Set<Thumb>;
  ro: ResizeObserver;
  onScroll: () => void;
}
const registries = new WeakMap<HTMLElement, Registry>();

function register(scroll: HTMLElement, thumb: Thumb): () => void {
  let r = registries.get(scroll);
  if (!r) {
    const thumbs: Registry["thumbs"] = new Set();
    const all = () => thumbs.forEach((t) => t.schedule());
    const ro = new ResizeObserver(all);
    ro.observe(scroll);
    scroll.addEventListener("scroll", all, { passive: true });
    registries.set(scroll, (r = { thumbs, ro, onScroll: all }));
  }
  r.thumbs.add(thumb);
  const reg = r;
  return () => {
    reg.thumbs.delete(thumb);
    if (!reg.thumbs.size) {
      reg.ro.disconnect();
      scroll.removeEventListener("scroll", reg.onScroll);
      registries.delete(scroll);
    }
  };
}

export function attachZoomThumb(opts: {
  box: HTMLElement;
  scroll: HTMLElement;
  clip: () => AudioClip | undefined;
  /** Overview peaks of a file-backed clip's window; undefined while they are still being read. */
  overview: () => { min: Float32Array; max: Float32Array; duration: number } | undefined;
}): ZoomThumb {
  const { box, scroll } = opts;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;top:0;height:100%";
  box.append(canvas);
  let frame = 0;
  let disposed = false;

  const requestTile = (media: AudioMediaLike, t: MediaTiles, index: number) => {
    if (pending >= READ_LIMIT || t.tiles.has(index)) return;
    const start = index * t.tileFrames;
    const count = Math.min(t.tileFrames, media.frameCount - start);
    if (count <= 0) return;
    t.tiles.set(index, null);
    pending++;
    void media
      .readFrames(start, count)
      .then((channels) => {
        t.tiles.set(
          index,
          summarizePeaks({ channels, sampleRate: media.sampleRate }, { framesPerPeak: Math.max(1, Math.floor(media.sampleRate / 3000)) }),
        );
        if (t.tiles.size > TILE_LIMIT) {
          const old = [...t.tiles.entries()].find(([k, v]) => k !== index && v);
          if (old) t.tiles.delete(old[0]);
        }
      })
      .catch(() => t.tiles.delete(index))
      .finally(() => {
        pending--;
        if (!disposed) thumb.schedule();
      });
  };

  const paint = () => {
    frame = 0;
    const clip = opts.clip();
    const boxRect = box.getBoundingClientRect();
    const view = scroll.getBoundingClientRect();
    const left = view.left + HEADER_W;
    const start = Math.max(0, Math.floor(left - boxRect.left));
    const end = Math.min(Math.ceil(boxRect.width), Math.ceil(view.left + scroll.clientWidth - boxRect.left));
    if (!clip || end <= start || !boxRect.height || boxRect.bottom < view.top || boxRect.top > view.bottom) {
      canvas.hidden = true;
      return;
    }
    const frames = clip.media ? clip.frameCount : (clip.channels?.[0]?.length ?? 0);
    const coarse: Bins | undefined = clip.media
      ? (() => {
          const o = opts.overview();
          return o && { min: o.min, max: o.max, framesPerPeak: Math.max(1, Math.ceil(frames / o.min.length)) };
        })()
      : pcmBins(clip as never);
    const width = boxRect.width;
    const fpp = frames / width;
    const media = clip.media;
    // frame of the window drawn at pixel `px` of the clip: straight, or through the markers of a warped clip (a looped one repeats its loop)
    const warp = clip.warp;
    const loop = warp && clip.loop && "startBeat" in clip.loop ? (clip.loop as BeatRange) : undefined;
    const frameAt = warp
      ? (px: number) => (warpedSourceAt(warp, loop, clip.time, clip.time + (clip.duration * px) / width) - clip.sourceOffset) * clip.sampleRate
      : (px: number) => px * fpp;
    // pixels per second of the recording: a warped clip's duration is in beats, so measure what its width spans in the recording
    const pxPerSecond = warp ? width / Math.max(1e-6, Math.abs(frameAt(width) - frameAt(0)) / clip.sampleRate) : width / clip.duration;
    const tiles = media && pxPerSecond > FINE_PX_PER_SECOND ? tilesFor(media) : undefined;
    if (tiles && media) {
      const first = Math.floor((clip.startFrame + Math.max(0, Math.min(frames - 1, frameAt(start)))) / tiles.tileFrames);
      const last = Math.floor((clip.startFrame + Math.max(0, Math.min(frames - 1, frameAt(end)))) / tiles.tileFrames);
      for (let t = first; t <= last; t++) requestTile(media, tiles, t);
    }
    canvas.hidden = false;
    canvas.style.left = `${start}px`;
    canvas.style.width = `${end - start}px`;
    const dpr = devicePixelRatio || 1;
    const cw = Math.max(1, Math.round((end - start) * dpr));
    const ch = Math.max(1, Math.round(boxRect.height * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, end - start, boxRect.height);
    g.strokeStyle = getComputedStyle(box).getPropertyValue("--waveform-accent").trim() || token("--clip-ink");
    const theme = activeTheme();
    g.lineWidth = theme === "slate" ? 2.4 : 1;
    g.lineCap = theme === "slate" ? "round" : "butt";
    const mid = boxRect.height / 2;
    const scale = (mid * 0.9) / (coarse ? extent(coarse) : 1);
    const pcm = !clip.media ? clip.channels : undefined;
    // Keep sampling at full resolution. Group the resulting peaks for Slate so warp and
    // tile boundaries are identical to the other skins, even when scrolled into a bar.
    const barWidth = 4;
    const first = theme === "slate" ? start - (start % barWidth) : start;
    const lower: number[] = [];
    let peak = 0;
    let largest = 0;
    g.beginPath();
    for (let x = first; x < end; x++) {
      const a = frameAt(x);
      // a column that falls outside the window (a warp's extrapolation) or on a loop wrap draws nothing
      if (a < 0 || a >= frames) continue;
      const next = frameAt(x + 1);
      const b = Math.min(frames, next > a ? next : a + 1);
      let lo = 0;
      let hi = 0;
      const include = (d: Bins | undefined, from: number, to: number) => {
        if (!d) return;
        largest = Math.max(largest, d.framesPerPeak);
        const n = Math.min(d.min.length, Math.ceil(to / d.framesPerPeak));
        for (let i = Math.floor(from / d.framesPerPeak); i < n; i++) {
          lo = Math.min(lo, d.min[i]!);
          hi = Math.max(hi, d.max[i]!);
        }
      };
      if (tiles && media) {
        const s0 = clip.startFrame + a;
        const s1 = clip.startFrame + b;
        const index = Math.floor(s0 / tiles.tileFrames);
        const tileStart = index * tiles.tileFrames;
        const tile = tiles.tiles.get(index);
        const boundary = tileStart + tiles.tileFrames;
        const after = s1 > boundary ? tiles.tiles.get(index + 1) : undefined;
        if (tile && (s1 <= boundary || after)) {
          include(tile, s0 - tileStart, Math.min(s1, boundary) - tileStart);
          if (after) include(after, 0, s1 - boundary);
        } else include(coarse, a, b);
      } else if (pcm && coarse && b - a < coarse.framesPerPeak) {
        // zoomed past the cached summary: read the samples of this column directly
        largest = Math.max(largest, 1);
        const i0 = Math.floor(a);
        const i1 = Math.max(i0 + 1, Math.min(frames, Math.ceil(b)));
        for (const ch of pcm) for (let i = i0; i < i1; i++) ((lo = Math.min(lo, ch[i]!)), (hi = Math.max(hi, ch[i]!)));
      } else include(coarse, a, b);
      const col = x - start + 0.5;
      const top = Math.max(1, mid - hi * scale - 0.5);
      const bottom = Math.min(boxRect.height - 1, mid - lo * scale + 0.5);
      switch (theme) {
        case "midnight":
          g.moveTo(col, top);
          g.lineTo(col, bottom);
          break;
        case "canvas":
        case "gold":
          g.lineTo(col, top);
          lower.push(col, bottom);
          break;
        case "slate": {
          peak = Math.max(peak, hi, -lo);
          if ((x + 1) % barWidth === 0 || x + 1 === end) {
            const center = x - (x % barWidth) - start + barWidth / 2;
            const radius = Math.max(0, peak * scale - g.lineWidth / 2);
            if (peak > 0) {
              g.moveTo(center, mid - radius);
              g.lineTo(center, mid + radius);
            }
            peak = 0;
          }
          break;
        }
        case "orchid":
          g.lineTo(col, Math.max(1, boxRect.height - 1 - Math.max(hi, -lo) * scale * 2));
          break;
      }
    }
    if (theme === "canvas" || theme === "gold") {
      for (let i = lower.length - 2; i >= 0; i -= 2) g.lineTo(lower[i]!, lower[i + 1]!);
      g.closePath();
      g.fillStyle = g.strokeStyle;
      g.globalAlpha = theme === "gold" ? 0.62 : 0.24;
      g.fill();
      g.globalAlpha = 1;
    }
    g.stroke();
    if (theme === "orchid" && largest > 0) {
      g.lineTo(end - start, boxRect.height);
      g.lineTo(0, boxRect.height);
      const fade = g.createLinearGradient(0, 0, 0, boxRect.height);
      fade.addColorStop(0, g.strokeStyle as string);
      fade.addColorStop(1, "transparent");
      g.fillStyle = fade;
      g.fill();
    }
    canvas.dataset.framesPerPeak = String(largest);
  };

  const thumb = {
    schedule() {
      if (disposed || frame) return;
      frame = requestAnimationFrame(paint);
    },
    paintNow: paint,
    dispose() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      unregister();
      canvas.remove();
    },
  };
  const unregister = register(scroll, thumb);
  thumb.schedule();
  return thumb;
}
