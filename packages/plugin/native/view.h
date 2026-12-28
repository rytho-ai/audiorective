/* The window: a web page in a process of its own, so a stuck or crashed page cannot take the DAW down. The audio thread only touches the lock-free
   rings here; one thread talks to the page about 30 times a second. The lines are described in README.md. */
#ifndef AR_VIEW_H
#define AR_VIEW_H
#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
typedef struct { int type, i; double v; } Ask;            /* b, p, e: knob begin, move, end; q: set without a drag; n, o: note on, off */
typedef struct { int key, index, isBool; double v; } Said; /* what a kernel reported */
#define RING 512
typedef struct {
  double (*knob)(void *plug, int i);                /* 0 to 1 */
  void (*flush)(void *plug);                        /* asks are waiting; there may be no audio to fetch them */
  void (*line)(void *plug, char *line, unsigned *seen); /* "d ..." data, "m ..." what the page keeps and "R ..." record */
  char *(*news)(void *plug, unsigned *seen, size_t *size); /* one long message that is due, or NULL; the caller frees it */
  void (*report)(char *out, size_t room, const Said *s); /* "module","key",value */
} ViewHost;
typedef struct {
  Ask ask[RING]; _Atomic unsigned ask_w, ask_r;    /* page -> audio */
  Said said[RING]; _Atomic unsigned said_w, said_r; /* audio -> page */
  _Atomic float peak; _Atomic uint64_t notes[2]; _Atomic bool open, stop;
  uint64_t held[2]; unsigned char *hand;                     /* the keys and the knobs the page holds; its own thread's */
  int fd, pid, knobs; const ViewHost *host; void *plug, *thread;
} View;

static inline bool view_ask(View *v, Ask *a) {
  const unsigned r = atomic_load_explicit(&v->ask_r, memory_order_relaxed);
  if (r == atomic_load_explicit(&v->ask_w, memory_order_acquire)) return false;
  *a = v->ask[r % RING];
  atomic_store_explicit(&v->ask_r, r + 1, memory_order_release);
  return true;
}
static inline void view_say(View *v, Said s) {
  if (!atomic_load_explicit(&v->open, memory_order_relaxed)) return;
  const unsigned w = atomic_load_explicit(&v->said_w, memory_order_relaxed);
  if (w - atomic_load_explicit(&v->said_r, memory_order_acquire) >= RING) return;
  v->said[w % RING] = s;
  atomic_store_explicit(&v->said_w, w + 1, memory_order_release);
}
static inline void view_level(View *v, const float *l, const float *r, int n) {
  if (!atomic_load_explicit(&v->open, memory_order_relaxed)) return;
  float p = atomic_load_explicit(&v->peak, memory_order_relaxed);
  for (int i = 0; i < n; i++) {
    const float a = l[i] < 0 ? -l[i] : l[i], b = r[i] < 0 ? -r[i] : r[i];
    if (a > p) p = a;
    if (b > p) p = b;
  }
  atomic_store_explicit(&v->peak, p, memory_order_relaxed);
}
static inline void view_notes(View *v, const uint64_t on[2]) {
  atomic_store_explicit(&v->notes[0], on[0], memory_order_relaxed);
  atomic_store_explicit(&v->notes[1], on[1], memory_order_relaxed);
}
#if defined(HAS_UI) && (defined(__linux__) || defined(__APPLE__) || defined(_WIN32) || defined(AR_WEBCLAP))
#ifdef AR_WEBCLAP
#include <clap/ext/draft/webview.h>
#define VIEW CLAP_WINDOW_API_WEBVIEW
#elif defined(__APPLE__)
#define VIEW CLAP_WINDOW_API_COCOA
#elif defined(_WIN32)
#define VIEW CLAP_WINDOW_API_WIN32
bool view_visible(View *v, bool visible);
#else
#define VIEW CLAP_WINDOW_API_X11
#endif
#include "ui.h"
bool view_open(View *v, uintptr_t parent, int knobs, const ViewHost *host, void *plug);
void view_close(View *v);
#else
static inline void view_close(View *v) { (void)v; }
#endif
#endif
