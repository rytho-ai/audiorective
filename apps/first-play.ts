import "./first-play.css";

/** Text the cue shows: fixed, or read each time it is shown (an app whose language can change passes a function). */
type Text = string | (() => string);

type Step = {
  target: string | (() => DOMRect | null);
  title: Text;
  hint: Text;
  done: () => boolean;
  enter?: () => void;
  /** Runs when the cue leaves this step: it moved on, was skipped, or the guide ended. Undo here what the step asked the person to start. */
  leave?: () => void;
};

/** The two words the cue shows itself. An app whose own text is not English passes both (or a function that gives them). */
type Labels = { open: string; skip: string };

/** A single live cue. The instrument remains playable and owns every action. */
export function firstPlay(
  id: string,
  accent: string,
  steps: Step[],
  optional = false,
  labelsOf: Labels | (() => Labels) = { open: "How to play", skip: "Skip" },
) {
  const read = (text: Text) => (typeof text === "function" ? text() : text);
  const labelsNow = () => (typeof labelsOf === "function" ? labelsOf() : labelsOf);
  const key = "first-play:" + id;
  const root = document.createElement("div");
  root.className = "first-play";
  root.dataset.app = id;
  root.style.setProperty("--cue", accent);
  root.innerHTML = `
    <button type="button" class="fp-open">?</button>
    <div class="fp-ring"></div>
    <aside><button type="button" class="fp-skip"></button>
      <div role="status" aria-atomic="true"><strong></strong><p></p></div>
    </aside>`;
  const open = root.querySelector("button")!;
  const skip = root.querySelector(".fp-skip")!;
  function relabel() {
    const labels = labelsNow();
    open.setAttribute("aria-label", labels.open);
    open.title = labels.open;
    skip.textContent = labels.skip;
  }
  relabel();
  const card = root.querySelector("aside")!;
  const ring = root.querySelector<HTMLElement>(".fp-ring")!;
  const title = root.querySelector("strong")!;
  const hint = root.querySelector("p")!;
  // A help gesture must never unlock an engine listening on document.
  for (const event of ["keydown", "pointerdown", "click", "touchstart"]) root.addEventListener(event, (e) => e.stopPropagation());
  let frame = 0;
  let index = 0;
  let reveal = false;
  /** The step the cue is on (entered and not yet left). */
  let active: Step | null = null;
  function leave() {
    const step = active;
    active = null;
    step?.leave?.();
  }
  function close() {
    leave();
    cancelAnimationFrame(frame);
    card.hidden = ring.hidden = true;
    open.hidden = optional;
    if (!optional) {
      try {
        localStorage.setItem(key, "seen");
      } catch {
        /* Private browsing. */
      }
    }
  }
  function show(i: number) {
    leave();
    const step = steps[i];
    if (!step) return close();
    active = step;
    index = i;
    reveal = true;
    step.enter?.();
    open.hidden = true;
    title.textContent = i + 1 + " / " + steps.length + "   " + read(step.title);
    hint.textContent = read(step.hint);
    frame = requestAnimationFrame(update);
  }
  function update() {
    const step = steps[index]!;
    if (step.done()) return show(index + 1);
    const el = typeof step.target === "string" ? document.querySelector(step.target) : null;
    const width = document.documentElement.clientWidth,
      height = document.documentElement.clientHeight;
    let r = typeof step.target === "function" ? step.target() : el?.getBoundingClientRect();
    if (reveal && el && r?.width) {
      reveal = false;
      if (r.top < 0 || r.bottom > height || r.left < 0 || r.right > width) {
        el.scrollIntoView({ block: "center", inline: "center" });
        r = el.getBoundingClientRect();
      }
    }
    ring.hidden = !r?.width || r.bottom <= 0 || r.top >= height || r.right <= 0 || r.left >= width;
    card.hidden = false;
    if (r && !ring.hidden) {
      const w = card.offsetWidth,
        h = card.offsetHeight;
      const left = Math.max(8, Math.min(width - w - 8, r.left + (r.width - w) / 2));
      const top = r.bottom + h + 22 <= height ? r.bottom + 14 : Math.max(8, r.top - h - 14);
      card.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
      ring.style.transform = `translate(${r.left}px,${r.top}px)`;
      ring.style.width = r.width + "px";
      ring.style.height = r.height + "px";
    } else {
      card.style.transform = "translate(8px,8px)";
    }
    frame = requestAnimationFrame(update);
  }
  function start() {
    cancelAnimationFrame(frame);
    show(0);
  }
  document.body.append(root);
  open.onclick = start;
  skip.addEventListener("click", close);
  card.hidden = ring.hidden = true;
  open.hidden = optional;
  let seen = false;
  try {
    seen = !!localStorage.getItem(key);
  } catch {
    /* Show once for this visit. */
  }
  if (!optional && (!seen || new URLSearchParams(location.search).has("guide"))) start();
  return {
    start,
    close,
    /** Word the open card and the two labels again (after the app's language changed). */
    refresh() {
      relabel();
      const step = steps[index];
      if (!active || !step) return;
      title.textContent = index + 1 + " / " + steps.length + "   " + read(step.title);
      hint.textContent = read(step.hint);
    },
    dispose() {
      cancelAnimationFrame(frame);
      root.remove();
    },
  };
}
