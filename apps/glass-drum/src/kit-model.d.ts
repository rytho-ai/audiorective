export declare const SPOTS: Readonly<{ kick: number; snare: number; tom: number; hat: number; ride: number; crash: number }>;
export declare const PIECES: Readonly<Record<number, string>>;
export declare function packHit(velocity: number, spot?: number): number;
export declare function unpackHit(x: number): { velocity: number; spot: number | undefined };
export declare class Kit {
  constructor(sampleRate: number);
  open: number;
  idle: boolean;
  hit(note: number, velocity: number, spot?: number): void;
  pedal(openness: number): void;
  queue(frame: number, note: number, packed: number): void;
  tick(frame: number, foot: number): number;
  sample(): number;
}
