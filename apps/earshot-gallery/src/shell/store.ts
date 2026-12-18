import { galleryAmbience, type Ambience, initialMix, type Mix } from "../remix";
import type { CompassItem, ExhibitId, ViewMode } from "./types";

export interface HudState {
  view: ViewMode;
  playing: boolean;
  guide: boolean;
  swimming: boolean;
  following: boolean;
  recording: boolean;
  noteCount: number;
  loadPercent: number;
  loading: "idle" | "loading" | "failed";
  mix: Mix;
  ambience: Ambience;
  present: Record<ExhibitId, boolean>;
  compass: CompassItem[];
}

/** Tiny external store: the gallery writes, the React HUD reads. */
export class HudStore {
  private state: HudState = {
    view: "firstPerson",
    playing: false,
    guide: true,
    swimming: false,
    following: false,
    recording: false,
    noteCount: 0,
    loadPercent: 0,
    loading: "idle",
    mix: initialMix(),
    ambience: galleryAmbience,
    present: { radio: true, bird: true, fountain: true },
    compass: [],
  };
  private listeners = new Set<() => void>();

  get = (): HudState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  set(patch: Partial<HudState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
}
