import "./shell.css";

/** Plain page shown when the visitor has left the gallery. */
export function LeavePage({ onEnter }: { onEnter: () => void }) {
  return (
    <main className="sg-leave">
      <h1>Until next time</h1>
      <p>You’ll return to the entrance. The radio will stay where you left it.</p>
      <button className="sg-text-btn sg-amber" onClick={onEnter}>
        Return to gallery
      </button>
    </main>
  );
}
