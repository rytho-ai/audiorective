import type { PCMData } from "./pcm";

/** Sample format of an encoded WAV: 16- or 24-bit signed integer, or 32-bit IEEE float. */
export interface EncodeWavOptions {
  /** Default 16. 16 and 24 write signed integer PCM, clamping to [-1, 1]; 32 writes IEEE float and keeps every sample as is. */
  bitDepth?: 16 | 24 | 32;
}

/** What a WAV header describes when the samples are written separately (`encodeWavHeader` with `encodeWavData`). */
export interface WavFormat extends EncodeWavOptions {
  /** Hz; a rate that is not an integer rounds to the nearest. */
  sampleRate: number;
  /** Interleaved channels in the file, 1 to 65535. */
  channelCount: number;
}

const HEADER = 44;
const MAX_BYTES = 0xffffffff - 36;

function writeAscii(view: DataView, at: number, value: string): void {
  for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
}

function checkBitDepth(bitDepth: number): asserts bitDepth is 16 | 24 | 32 {
  if (bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) throw new RangeError("encodeWav: bitDepth must be 16, 24 or 32");
}
function checkRate(sampleRate: number): number {
  if (!Number.isFinite(sampleRate) || Math.round(sampleRate) < 1 || Math.round(sampleRate) > 0xffffffff)
    throw new RangeError("encodeWav: sampleRate must be a finite positive number");
  return Math.round(sampleRate);
}
function checkChannels(pcm: PCMData): number {
  const { channels } = pcm;
  if (channels.length < 1 || channels.length > 0xffff) throw new RangeError("encodeWav: at least one channel is required");
  const frames = channels[0]!.length;
  if (channels.some((channel) => channel.length !== frames)) throw new RangeError("encodeWav: channels must have equal frame counts");
  return frames;
}

/** Write the 44-byte header for `dataBytes` of samples at `view[0..44)`; checks the sizes fit a WAV file. */
function writeHeader(view: DataView, rate: number, channelCount: number, bitDepth: 16 | 24 | 32, dataBytes: number): void {
  const blockAlign = channelCount * (bitDepth / 8);
  if (blockAlign > 0xffff || dataBytes > MAX_BYTES || rate * blockAlign > 0xffffffff)
    throw new RangeError("encodeWav: audio is too large for a WAV file; split it into shorter pieces");
  const pad = dataBytes & 1; // RIFF chunks are word aligned: an odd data chunk is followed by one pad byte
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes + pad, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
}

/** Write `channels` interleaved from byte `at`. */
function writeSamples(view: DataView, at: number, channels: readonly Float32Array[], frames: number, bitDepth: 16 | 24 | 32): void {
  const bytesPerSample = bitDepth / 8;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const sample = channel[frame]!;
      if (bitDepth === 32) view.setFloat32(at, sample, true);
      else {
        const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
        if (bitDepth === 16) view.setInt16(at, Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), true);
        else {
          const value = Math.round(clamped < 0 ? clamped * 0x800000 : clamped * 0x7fffff) | 0;
          view.setUint8(at, value & 0xff);
          view.setUint8(at + 1, (value >> 8) & 0xff);
          view.setUint8(at + 2, (value >> 16) & 0xff);
        }
      }
      at += bytesPerSample;
    }
  }
}

/**
 * The WAV bytes of `pcm`: a 44-byte header and interleaved little-endian samples. Same checks and layout as `encodeWav`, for callers that want bytes
 * (Node, workers, zip entries) instead of a `Blob`.
 * Throws the same error as `encodeWav` when the audio is over the 4 GiB limit.
 */
export function encodeWavBytes(pcm: PCMData, options: EncodeWavOptions = {}): Uint8Array<ArrayBuffer> {
  const bitDepth = options.bitDepth ?? 16;
  checkBitDepth(bitDepth);
  const rate = checkRate(pcm.sampleRate);
  const frames = checkChannels(pcm);
  const dataBytes = frames * pcm.channels.length * (bitDepth / 8);
  const header = new DataView(new ArrayBuffer(HEADER));
  writeHeader(header, rate, pcm.channels.length, bitDepth, dataBytes);
  const output = new Uint8Array(HEADER + dataBytes + (dataBytes & 1));
  output.set(new Uint8Array(header.buffer), 0);
  writeSamples(new DataView(output.buffer), HEADER, pcm.channels, frames, bitDepth);
  return output;
}

/**
 * Encode PCM as a WAV file (`Blob`, `audio/wav`). Pure: no `AudioContext` or DOM, so it runs in browsers, Node.js and workers.
 * Integer depths clamp to [-1, 1] and add no dither; 32-bit float keeps every sample as is.
 * A WAV file holds under 4 GiB of samples: longer audio throws and must be split, or written in pieces with `encodeWavHeader` and `encodeWavData`.
 * `encodeWav` needs the whole take as float PCM in memory (an hour of stereo at 48 kHz is about 1.4 GB).
 * Samples are interleaved little-endian after a classic 44-byte header, for any channel count (more than two channels carry no speaker mask).
 */
export function encodeWav(pcm: PCMData, options: EncodeWavOptions = {}): Blob {
  return new Blob([encodeWavBytes(pcm, options) as BlobPart], { type: "audio/wav" });
}

/**
 * The 44-byte header of a WAV file holding `frames` frames in `format`, for a file whose samples are written separately with `encodeWavData`
 * (a long recording streamed in chunks). The header counts the pad byte RIFF requires after an odd-sized data chunk; append one zero byte
 * after the samples when `frames * channelCount * bitDepth / 8` is odd (only 24-bit audio with an odd sample count).
 * `bitDepth` defaults to 16. A frame count past the 4 GiB limit throws the same error as `encodeWav`.
 * To write straight to a file, write `encodeWavHeader(format, 0)` first as a placeholder, append each chunk, then write the real header at position 0 before closing.
 */
export function encodeWavHeader(format: WavFormat, frames: number): Uint8Array<ArrayBuffer> {
  const bitDepth = format.bitDepth ?? 16;
  checkBitDepth(bitDepth);
  const rate = checkRate(format.sampleRate);
  if (!Number.isInteger(format.channelCount) || format.channelCount < 1 || format.channelCount > 0xffff)
    throw new RangeError("encodeWav: channelCount must be an integer from 1 to 65535");
  if (!Number.isSafeInteger(frames) || frames < 0) throw new RangeError("encodeWav: frames must be a non-negative safe integer");
  const header = new DataView(new ArrayBuffer(HEADER));
  writeHeader(header, rate, format.channelCount, bitDepth, frames * format.channelCount * (bitDepth / 8));
  return new Uint8Array(header.buffer);
}

/**
 * The interleaved little-endian samples of `pcm` with no header: one chunk of a WAV written in pieces. Converted exactly as `encodeWavBytes`
 * converts them, so `encodeWavHeader(format, totalFrames)` followed by every chunk in order (and the pad byte, if any) is the same file.
 * Pure, like `encodeWav`.
 */
export function encodeWavData(pcm: PCMData, options: EncodeWavOptions = {}): Uint8Array<ArrayBuffer> {
  const bitDepth = options.bitDepth ?? 16;
  checkBitDepth(bitDepth);
  const frames = checkChannels(pcm);
  const output = new Uint8Array(frames * pcm.channels.length * (bitDepth / 8));
  writeSamples(new DataView(output.buffer), 0, pcm.channels, frames, bitDepth);
  return output;
}
