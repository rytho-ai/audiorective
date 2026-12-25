/* The plugin window: a web page in a process of its own (webview_linux.c), so a stuck or crashed page cannot take the DAW down.
   The audio thread only touches lock-free rings here; one helper thread talks to the page about 30 times a second.
   Without a page (UI_HTML) or outside Linux this is all empty and the DAW shows its own sliders. */
#ifndef AR_VIEW_H
#define AR_VIEW_H
#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
typedef struct { int type, i; double v; } Ask; /* b, p, e: knob begin, move, end; q: set at once; n, o: note on, off */
typedef struct { int i; double v; } Report;
#define RING 512
typedef struct {
  Ask ask[RING]; _Atomic unsigned ask_w, ask_r;          /* page -> audio */
  Report rep[RING]; _Atomic unsigned rep_w, rep_r;       /* audio -> page */
  _Atomic float peak; _Atomic uint64_t notes[2]; _Atomic bool open, stop;
  int fd, pid, knobs; double (*knob)(void *, int); void (*flush)(void *); void (*sound)(void *, char *); int (*tell)(void *, unsigned *, char *, size_t); char *(*bulk)(void *, size_t *); void *plug; void *thread;
} View;
static inline bool view_ask(View *v, Ask *a) { unsigned r = atomic_load_explicit(&v->ask_r, memory_order_relaxed); if (r == atomic_load_explicit(&v->ask_w, memory_order_acquire)) return false; *a = v->ask[r % RING]; atomic_store_explicit(&v->ask_r, r + 1, memory_order_release); return true; }
static inline void view_report(View *v, int i, double x) { if (!atomic_load_explicit(&v->open, memory_order_relaxed)) return; unsigned w = atomic_load_explicit(&v->rep_w, memory_order_relaxed); if (w - atomic_load_explicit(&v->rep_r, memory_order_acquire) >= RING) return; v->rep[w % RING] = (Report){i, x}; atomic_store_explicit(&v->rep_w, w + 1, memory_order_release); }
static inline void view_level(View *v, const float *l, const float *r, int n) { if (!atomic_load_explicit(&v->open, memory_order_relaxed)) return; float p = atomic_load_explicit(&v->peak, memory_order_relaxed); for (int i = 0; i < n; i++) { float a = l[i] < 0 ? -l[i] : l[i], b = r[i] < 0 ? -r[i] : r[i]; if (a > p) p = a; if (b > p) p = b; } atomic_store_explicit(&v->peak, p, memory_order_relaxed); }
static inline void view_notes(View *v, const uint64_t on[2]) { atomic_store_explicit(&v->notes[0], on[0], memory_order_relaxed); atomic_store_explicit(&v->notes[1], on[1], memory_order_relaxed); }
#if defined(__linux__) && defined(HAS_UI)
#define VIEW CLAP_WINDOW_API_X11
#include "ui.h"
bool view_open(View *v, unsigned long parent, int knobs, double (*knob)(void *, int), void (*flush)(void *), void (*sound)(void *, char *), int (*tell)(void *, unsigned *, char *, size_t), char *(*bulk)(void *, size_t *), void *plug);
void view_close(View *v);
#else
static inline void view_close(View *v) { (void)v; }
#endif
#endif
