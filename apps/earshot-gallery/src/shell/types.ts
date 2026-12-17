import type { Ambience, LoopDisplay, Layer, Mix } from "../remix";
import type * as THREE from "three";
import type { ExhibitInfo } from "./models";

export type { ExhibitInfo };

export type ExhibitId = "radio" | "bird" | "fountain";
export type DropTarget = "table" | "turntable";
export type ViewMode = "firstPerson" | "topDown" | "remix";

export interface GalleryObjects {
  room: THREE.Group;
  turntable: THREE.Group;
  table: THREE.Group;
  tableSpot: THREE.Object3D;
  radio: THREE.Group;
  bird: THREE.Group;
  fountain: THREE.Group;
  visitor: THREE.Group;
  head: THREE.Object3D;
}

export interface GalleryEvents {
  pick: (id: ExhibitId) => void;
  drop: (target: DropTarget) => void;
  toggle: (id: ExhibitId) => void;
  view: (mode: ViewMode) => void;
  start: () => void;
  strike: (index: number, repeat: boolean) => void;
  clearNotes: () => void;
  birdCall: () => void;
  swim: (swimming: boolean) => void;
  ambience: (settings: Ambience) => void;
  remix: (mix: Mix | null) => void;
  frame: (dt: number) => void;
  afterRender: () => void;
}

export interface CompassItem {
  id: ExhibitId;
  /** Degrees from the facing direction, clockwise seen from above: 0 ahead, 90 right, -90 left, 180 behind. */
  angleDeg: number;
  /** Metres from the head. */
  distance: number;
  /** false draws the dot dim (muted). */
  on: boolean;
}

export interface Pose {
  x: number;
  z: number;
  /** `visitor.rotation.y` in radians (positive turns left). */
  yaw: number;
  /** `head.rotation.x` in radians (positive looks up). */
  pitch: number;
  /** Compass heading in degrees, 0 = north (-Z), 90 = east (+X), clockwise from above. */
  heading: number;
}

export interface Gallery {
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGLRenderer;
  readonly cameras: { firstPerson: THREE.PerspectiveCamera; topDown: THREE.PerspectiveCamera };
  /** The camera the last frame was rendered with (an internal blend camera during a view transition). */
  activeCamera(): THREE.Camera;
  readonly objects: GalleryObjects;

  on<K extends keyof GalleryEvents>(event: K, cb: GalleryEvents[K]): () => void;

  readonly keyLights: number[];
  readonly loopDisplay: LoopDisplay;
  setLayerLevel(key: Layer, level: number): void;
  setSounding(id: ExhibitId, level: number): void;
  setMuted(id: ExhibitId, muted: boolean): void;
  setSelected(id: ExhibitId | null): void;
  setPresent(id: ExhibitId, present: boolean): void;
  isPresent(id: ExhibitId): boolean;
  /** The in-scene label of an exhibit: kind and live distance while it is not picked; the grown card (description, action) while it is. */
  setLabel(id: ExhibitId, info: ExhibitInfo): void;
  setCompass(items: CompassItem[]): void;
  setLoadPercent(percent: number): void;
  setLoading(status: "idle" | "loading" | "failed"): void;
  setPlaying(playing: boolean): void;
  setView(mode: ViewMode): void;
  getView(): ViewMode;

  /** Visitor pose (position, yaw, pitch, compass heading). */
  pose(): Pose;
  /** Shell clock in seconds (drives the turntable and the bird). */
  time(): number;
}

/** What GalleryView holds; apps only ever see `Gallery`. */
export interface GalleryInternal extends Gallery {
  setGuide(open: boolean): void;
  jumpTo: (key: Layer) => void;
  changeSound(id: "bird" | "fountain"): void;
  setAmbience: (settings: Ambience) => void;
  callBird(): void;
  visit(id: "pool" | "radio"): void;
  toggleRecording(): void;
  clearNotes(): void;
  resetMix: () => void;
  readonly hud: import("./store").HudStore;
  emit<K extends keyof GalleryEvents>(event: K, ...args: Parameters<GalleryEvents[K]>): void;
  dispose(): void;
}

/** World layout, metres. Origin = room centre on the floor, +Y up, -Z = north. */
export const LAYOUT = {
  halfRoom: 4,
  ceiling: 3.5,
  eye: 1.6,
  walkSpeed: 1.4,
  visitorStart: { x: 0, z: 3.0, yaw: 0 },
  turntable: { x: 1.3, z: -1.2, radius: 0.9, platterTop: 0.24, period: 8 },
  radioHome: { x: 0.42, y: 0.24, z: 0 }, // local to the turntable
  fountain: { x: -2.0, z: -1.0 },
  table: { x: 0, z: -3.0, topY: 0.76, snapRadius: 0.9 },
  bird: { cx: 0, cz: 0, ax: 3, az: 2, y: 3, dy: 0.2, period: 6, phase0: -Math.PI / 2 },
} as const;
