/** Collects everything a view sets up (listeners, subscriptions, frame callbacks) so one `dispose()` undoes it all. */
export class Scope {
  private fns: (() => void)[] = [];

  /** Run `fn` on dispose; returns `fn`. */
  add<T extends () => void>(fn: T): T {
    this.fns.push(fn);
    return fn;
  }

  /** `addEventListener` that is removed on dispose. */
  on<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions): void;
  on<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    fn: (e: HTMLElementEventMap[K]) => void,
    opts?: AddEventListenerOptions,
  ): void;
  on(target: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): void;
  on(target: EventTarget, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn as EventListener, opts);
    this.fns.push(() => target.removeEventListener(type, fn as EventListener, opts));
  }

  /** Subscribe to anything with `subscribe(listener, { immediate }) => unsubscribe` (cells, params). */
  sub<T>(source: { subscribe(l: (v: T) => void, o?: { immediate?: boolean }): () => void }, fn: (v: T) => void, immediate = true): void {
    this.fns.push(source.subscribe(fn, { immediate }));
  }

  dispose() {
    const fns = this.fns;
    this.fns = [];
    for (const f of fns.reverse()) {
      try {
        f();
      } catch (e) {
        console.error(e);
      }
    }
  }
}
