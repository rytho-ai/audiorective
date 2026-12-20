import "./first-play.css";

type Step = {
  target: string | (() => DOMRect | null);
  title: string;
  hint: string;
  done: () => boolean;
  enter?: () => void;
};

/** The two words the cue shows itself. An app whose own text is not English passes both. */
type Labels = { open: string; skip: string };

/** A single live cue. The instrument remains playable and owns every action. */
export function firstPlay(id: string, accent: string, steps: Step[], optional = false, labels: Labels = { open: "How to play", skip: "Skip" }) {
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
  open.setAttribute("aria-label", labels.open);
  open.title = labels.open;
  root.querySelector(".fp-skip")!.textContent = labels.skip;
  const card = root.querySelector("aside")!;
  const ring = root.querySelector<HTMLElement>(".fp-ring")!;
  const title = root.querySelector("strong")!;
  const hint = root.querySelector("p")!;
  // A help gesture must never unlock an engine listening on document.
  for (const event of ["keydown", "pointerdown", "click", "touchstart"]) root.addEventListener(event, (e) => e.stopPropagation());
  let frame = 0;
  let index = 0;
  let reveal = false;
  function close() {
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
    const step = steps[i];
    if (!step) return close();
    index = i;
    reveal = true;
    step.enter?.();
    open.hidden = true;
    title.textContent = i + 1 + " / " + steps.length + "   " + step.title;
    hint.textContent = step.hint;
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
  root.querySelector(".fp-skip")!.addEventListener("click", close);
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
    dispose() {
      cancelAnimationFrame(frame);
      root.remove();
    },
  };
}
