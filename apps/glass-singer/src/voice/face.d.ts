import type { SongPlan } from "./plan.js";
import type { Body, Singer } from "./singer.js";

export type OutlinePart = "tongue" | "upperLip" | "lowerLip" | "velum" | "lowerTeeth" | "jawBone";

export interface FaceCurves {
  rate: number;
  frames: number;
  /** jaw opening at the incisors, cm */
  jaw: Float32Array;
  /** gap between the lips, cm */
  lipOpening: Float32Array;
  lipWidth: Float32Array;
  lipProtrusion: Float32Array;
  tongueBodyX: Float32Array;
  tongueBodyY: Float32Array;
  tongueTipX: Float32Array;
  tongueTipY: Float32Array;
  /** 0 flat, 1 the tip curled back (retroflex consonants, r) */
  tongueCurl: Float32Array;
  /** 0 shut, 1 fully lowered (nasal) */
  velum: Float32Array;
  /** larynx height offset, cm */
  larynx: Float32Array;
  /** 1 while the vocal folds are apart (voiceless sounds, silence) */
  foldsOpen: Float32Array;
  voiced: Float32Array;
  /** 0..1 */
  breath: Float32Array;
  /** Hz, without vibrato */
  pitch: Float32Array;
  /** vibrato depth, cents */
  vibrato: Float32Array;
  /** 0..1, estimated from the posture */
  loudness: Float32Array;
  /** the air in the throat and mouth: per frame STATIONS times x, y (cm), area (cm2) */
  airway: Float32Array;
  outlines: Float32Array;
  stride: number;
  layout: Record<OutlinePart, { offset: number; points: number }>;
  fixed: { palate: Float32Array; pharynxWall: Float32Array; upperTeeth: Float32Array };
}

export function faceCurves(plan: SongPlan, options?: { rate?: number }): FaceCurves;
export function outlineAt(face: FaceCurves, part: OutlinePart, seconds: number): Float32Array;
export const STATIONS: number;
export interface MouthNow {
  jaw: number;
  lipOpening: number;
  lipWidth: number;
  lipProtrusion: number;
  tongueBodyX: number;
  tongueBodyY: number;
  tongueTipY: number;
  tongueCurl: number;
  pitch: number;
  voiced: number;
  loudness: number;
}
export class Mouth {
  constructor(body: Body);
  readonly singer: Singer;
  readonly now: MouthNow;
  /** STATIONS times x, y (cm), area (cm2) */
  readonly airway: Float32Array;
  step(seconds: number): MouthNow;
}
