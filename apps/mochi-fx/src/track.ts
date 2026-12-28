// The DAW owns playback and persistence. The embedded editor sends parameters only.
import { openPlugin, type Plugin } from "@audiorective/plugin";
import type { Param } from "@audiorective/core";

export function track(plugin: Plugin) {
  const handle = openPlugin(plugin as Plugin<Record<string, Param<number>>, Record<string, unknown>, string, number>);
  const params = Object.values(handle.params);
  let sending = false;
  function write(values: number[]) {
    sending = true;
    try {
      values.forEach((value, i) => {
        const p = params[i];
        if (p && Math.abs(p.value - value) > 1e-6) p.value = value;
      });
    } finally {
      sending = false;
    }
  }
  return {
    level: () => handle.level.value,
    clock: () => handle.reports.fx?.value,
    watch(read: (v: number[]) => void) {
      let pending = false;
      function update() {
        if (sending || pending) return;
        pending = true;
        queueMicrotask(() => {
          pending = false;
          read(params.map((p) => p.value));
        });
      }
      params.forEach((p) => p.subscribe(update));
      update();
    },
    saved: handle.saved,
    data: handle.data,
    write,
  };
}
