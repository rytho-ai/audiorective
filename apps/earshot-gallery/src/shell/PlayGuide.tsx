import { useLayoutEffect, useRef } from "react";
import type { GalleryInternal } from "./types";

const moves = [
  ["WASD", "Space", "Move with WASD and jump with Space."],
  ["1–4", "Records", "Tap a record to jump to it. Land to mute or unmute its part."],
  ["5–9", "Keys", "Tap the ivory keys to play notes."],
  ["T", "Loop", "Tap the recorder, then jump on the ivory keys. Tap again to stop recording. Your notes keep looping every four bars."],
  ["P", "Pool", "Tap to dive in or swim. Use WASD to steer and Space to jump out."],
  ["B", "Bird", "Tap to call or release the bird."],
] as const;

export function PlayGuide({ g }: { g: GalleryInternal }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="sg-guide" ref={ref} aria-labelledby="sg-guide-title" onCancel={() => g.setGuide(false)}>
      <header>
        <span className="sg-guide-record" aria-hidden="true" />
        <div>
          <small>Jump Remix</small>
          <h2 id="sg-guide-title">How to play</h2>
        </div>
      </header>
      <p>Click or tap the yellow record to add vocals. Try the shortcuts below.</p>
      <dl>
        {moves.map(([shortcut, action, description]) => (
          <div key={shortcut}>
            <dt>
              <kbd>{shortcut}</kbd>
              {action === "Space" ? <kbd>Space</kbd> : action}
            </dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
      <p className="sg-guide-extra">
        <kbd>L</kbd> Start/stop recording · <kbd>R</kbd> Reset mix and loop
      </p>
      <footer>
        <span>
          Press <kbd>H</kbd> for help anytime.
        </span>
        <button className="sg-start" onClick={() => g.setGuide(false)}>
          Got it
        </button>
      </footer>
    </dialog>
  );
}
