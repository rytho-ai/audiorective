/* Shared by the WebKitGTK socket loop and the Cocoa main loop. */
#pragma once
#include "view.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>

static void asked(View *v, const char *line) {
  Ask a = {line[0], 0, 0};
  if (!line[0] || !strchr("bpeqno", a.type) || sscanf(line + 1, "%d %lf", &a.i, &a.v) < 1) return;
  const unsigned w = atomic_load_explicit(&v->ask_w, memory_order_relaxed);
  if (w - atomic_load_explicit(&v->ask_r, memory_order_acquire) >= RING) return;
  if ((a.type == 'n' || a.type == 'o') && a.i >= 0 && a.i < 128) { uint64_t *h = &v->held[a.i >> 6]; const uint64_t bit = 1ull << (a.i & 63); *h = a.type == 'n' ? *h | bit : *h & ~bit; }
  if ((a.type == 'b' || a.type == 'e') && v->hand && a.i >= 0 && a.i < v->knobs) v->hand[a.i] = a.type == 'b';
  v->ask[w % RING] = a;
  atomic_store_explicit(&v->ask_w, w + 1, memory_order_release);
  v->host->flush(v->plug);
}
/* one JSON object with whatever changed */
typedef struct { char *at; size_t n, room; } Text;
static void add(Text *t, const char *format, ...) {
  va_list a; va_start(a, format);
  const int k = vsnprintf(t->at + t->n, t->room - t->n, format, a);
  va_end(a);
  if (k > 0 && (size_t)k < t->room - t->n) t->n += (size_t)k;
}
static const char *comma(const Text *t) { return t->at[t->n - 1] == '{' || t->at[t->n - 1] == '[' ? "" : ","; }

static void release_held(View *v) {
  /* a window closed, or a page gone, with a key or a knob still held: let go of it */
  char off[64];
  for (int i = 0; i < 128; i++) if (v->held[i >> 6] >> (i & 63) & 1) { snprintf(off, sizeof off, "o %d 0", i); asked(v, off); }
  for (int i = 0; v->hand && i < v->knobs; i++) if (v->hand[i]) { snprintf(off, sizeof off, "e %d %.7f", i, v->host->knob(v->plug, i)); asked(v, off); }
}

typedef struct {
  Text text;
  double *last;
  unsigned seen[64];
  uint64_t was[2];
  float level;
  bool ready;
} Messages;

static bool messages_init(Messages *state, View *v) {
  *state = (Messages){.was = {~0ull, ~0ull}, .level = -1};
  state->text.room = RING * 256 + (size_t)v->knobs * 16 + 2048;
  state->text.at = malloc(state->text.room);
  state->last = malloc(sizeof(double) * (size_t)(v->knobs + 1));
  if (!state->text.at || !state->last) return false;
  for (int i = 0; i < v->knobs; i++) state->last[i] = -1;
  return true;
}
static void messages_free(Messages *state) {
  free(state->text.at);
  free(state->last);
}
static void receive_line(Messages *state, View *v, char *line) {
  if (!strcmp(line, "r")) state->ready = true;
  else if (*line == 'd' || *line == 'R' || *line == 'm') v->host->line(v->plug, line, state->seen);
  else asked(v, line);
}
static Text changes(Messages *state, View *v) {
  Text t = state->text;
  double *last = state->last;
  t.n = 0; add(&t, "{");
  bool moved = false;
  for (int i = 0; i < v->knobs; i++) { const double k = v->host->knob(v->plug, i); if (k != last[i]) { last[i] = k; moved = true; } }
  if (moved) { add(&t, "\"p\":["); for (int i = 0; i < v->knobs; i++) add(&t, "%s%.7f", comma(&t), last[i]); add(&t, "]"); }
  const uint64_t on[2] = {atomic_load(&v->notes[0]), atomic_load(&v->notes[1])};
  if (on[0] != state->was[0] || on[1] != state->was[1]) {
    state->was[0] = on[0]; state->was[1] = on[1];
    add(&t, "%s\"n\":[", comma(&t));
    for (int i = 0; i < 128; i++) if (on[i >> 6] >> (i & 63) & 1) add(&t, "%s%d", comma(&t), i);
    add(&t, "]");
  }
  unsigned r = atomic_load_explicit(&v->said_r, memory_order_relaxed);
  const unsigned w = atomic_load_explicit(&v->said_w, memory_order_acquire);
  if (r != w) {
    add(&t, "%s\"g\":[", comma(&t));
    for (; r != w; r++) { char one[256]; v->host->report(one, sizeof one, &v->said[r % RING]); add(&t, "%s%s", comma(&t), one); }
    atomic_store_explicit(&v->said_r, r, memory_order_release);
    add(&t, "]");
  }
  const float l = atomic_exchange(&v->peak, 0.0f);
  if (l != state->level) { state->level = l; add(&t, "%s\"l\":%.4f", comma(&t), l); }
  if (t.n > 1) add(&t, "}\n");
  else t.n = 0;
  return t;
}
