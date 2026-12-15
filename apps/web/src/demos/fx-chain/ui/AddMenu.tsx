import { useEffect, useRef, useState } from "react";
import type { FxKey } from "../audio/fxParams";
import { GROUPS, PEDALS } from "./pedals";

/** The dashed "+ Add pedal" tile and its popup, grouped Tone / Drive / Motion / Space / Dynamics. */
export function AddMenu({ available, onAdd }: { available: FxKey[]; onAdd: (id: FxKey) => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = at !== null;
  const close = (refocus = true) => {
    setAt(null);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onDown = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setAt(null);
    };
    const dismiss = () => setAt(null);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", dismiss);
    // the board scrolls sideways; a menu fixed to the tile would drift away from it
    document.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [open]);

  function toggle() {
    if (open) return close();
    const r = trigger.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 232)), top: Math.min(r.top, Math.max(8, window.innerHeight - 380)) });
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      return close();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>("button")];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  }

  if (!available.length) return null;
  return (
    <div className="fx-add">
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
        + Add pedal
      </button>
      {open && (
        <div ref={menu} className="fx-menu" role="menu" style={{ left: at.left, top: at.top }} onKeyDown={onKey}>
          {GROUPS.map((g) => {
            const items = available.filter((k) => PEDALS[k].group === g);
            return items.length ? (
              <div key={g} role="group" aria-label={g}>
                <div className="fx-menu-group">{g}</div>
                {items.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onAdd(k);
                      close();
                    }}
                  >
                    {PEDALS[k].name}
                  </button>
                ))}
              </div>
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}
