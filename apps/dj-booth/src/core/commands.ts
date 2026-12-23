// Named commands. Every action the app can do is a command; buttons, keys and MIDI all call `commands.run(id, phase)`. The key map and
// the MIDI map are tables over command ids, so ids are stable (saved maps point at them). A feature registers its own from
// `Feature.commands` (core/features.ts); nothing in this file lists them.
import { t, tEn } from "../i18n";

/** One argument of a command, in the shape an MCP tool input needs (a flat JSON-schema property). */
export interface ArgSpec {
  type: "number" | "integer" | "string" | "boolean";
  description?: string;
  min?: number;
  max?: number;
  enum?: readonly (string | number)[];
}

/** What a tool generator (the planned MCP bridge) needs about a command, with no function in it. */
export interface CommandDescription {
  id: string;
  group: string;
  /** translated label in the current language */
  label: string;
  /** English label, stable for tool names and descriptions */
  labelEn: string;
  args: Record<string, ArgSpec>;
  /** hold-type commands have a release phase */
  hold: boolean;
  /** current state of what the command acts on (JSON-serialisable), when the command defines `state` */
  state?: unknown;
}

export interface CommandDef {
  /** stable id, dotted: "deck.A.play", "xfader.nudge.left", "ui.route.library" */
  id: string;
  /** which deck or area it belongs to; the `?` overlay and the key map settings group rows by it ("A", "B", "mixer", "browser", "ui") */
  group: string;
  /** i18n key of the label, with optional `{placeholders}` */
  label: string;
  params?: Record<string, string | number>;
  /** the press (or the one-shot action); `args` is present for a command that declares `args` (validated against their spec) */
  run: (args?: Record<string, unknown>) => void;
  /** typed arguments for an absolute control (hot cue slot, loop size, crossfader position ...); omit for plain buttons */
  args?: Record<string, ArgSpec>;
  /** reads the state this command changes (playing, loop size, crossfader position ...), for tools that report state */
  state?: () => unknown;
  /** the release, for hold-type commands (CUE preview, nudge) */
  release?: () => void;
  /** run again while the key is held (tempo steps) */
  repeat?: boolean;
}

export class Commands {
  private map = new Map<string, CommandDef>();

  register(def: CommandDef) {
    if (this.map.has(def.id)) throw new Error(`command already registered: ${def.id}`);
    this.map.set(def.id, def);
  }
  has(id: string) {
    return this.map.has(id);
  }
  get(id: string) {
    return this.map.get(id);
  }
  list(): CommandDef[] {
    return [...this.map.values()];
  }
  /** The translated label, resolved at call time so a language switch shows at once. */
  label(id: string): string {
    const c = this.map.get(id);
    return c ? t(c.label, c.params) : id;
  }
  /** Every command described without its functions, with its current state: the tool list of an MCP bridge is generated from this. */
  describe(): CommandDescription[] {
    return this.list().map((c) => ({
      id: c.id,
      group: c.group,
      label: t(c.label, c.params),
      labelEn: tEn(c.label, c.params),
      args: c.args ?? {},
      hold: !!c.release,
      state: c.state?.(),
    }));
  }
  /** Check `args` against a command's spec; returns the problem in plain text, or null. */
  validate(id: string, args: Record<string, unknown> = {}): string | null {
    const c = this.map.get(id);
    if (!c) return `unknown command: ${id}`;
    for (const [k, spec] of Object.entries(c.args ?? {})) {
      const v = args[k];
      if (v === undefined) return `missing argument "${k}"`;
      if (spec.type === "number" || spec.type === "integer") {
        if (typeof v !== "number" || Number.isNaN(v)) return `"${k}" must be a number`;
        if (spec.type === "integer" && !Number.isInteger(v)) return `"${k}" must be an integer`;
        if (spec.min !== undefined && v < spec.min) return `"${k}" must be at least ${spec.min}`;
        if (spec.max !== undefined && v > spec.max) return `"${k}" must be at most ${spec.max}`;
      } else if (spec.type === "boolean" ? typeof v !== "boolean" : typeof v !== "string") return `"${k}" must be a ${spec.type}`;
      if (spec.enum && !spec.enum.includes(v as string | number)) return `"${k}" must be one of ${spec.enum.join(", ")}`;
    }
    return null;
  }
  /** "down" runs the command, "up" runs its release. Unknown ids do nothing and say so in the console. */
  run(id: string, phase: "down" | "up" = "down", args?: Record<string, unknown>): boolean {
    const c = this.map.get(id);
    if (!c) {
      console.warn(`[commands] unknown command: ${id}`);
      return false;
    }
    if (phase === "down") c.run(args);
    else c.release?.();
    return true;
  }
}
