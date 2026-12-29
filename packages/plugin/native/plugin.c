/* A plugin made by @audiorective/plugin: the generated synth.h as a CLAP. clap-wrapper turns it into a VST3 and an AU, and compiled to WebAssembly it is
   a WebCLAP. No allocation, lock or file access in process(). */
#include <clap/clap.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#if defined(__x86_64__) || defined(_M_X64)
#include <xmmintrin.h>
#define FTZ_ON unsigned csr = _mm_getcsr(); _mm_setcsr(csr | 0x8040);
#define FTZ_OFF _mm_setcsr(csr);
#elif defined(__aarch64__)
#define FTZ_ON uint64_t csr; __asm__ volatile("mrs %0, fpcr" : "=r"(csr)); __asm__ volatile("msr fpcr, %0" : : "r"(csr | (1ull << 24)));
#define FTZ_OFF __asm__ volatile("msr fpcr, %0" : : "r"(csr));
#else
#define FTZ_ON
#define FTZ_OFF
#endif
#include "synth.h"
#include "view.h"

static _Thread_local View *reporting;
void host_report(int key, int index, int isBool, double v) { if (reporting) view_say(reporting, (Said){key, index, isBool, v}); }

/* Samples the musician gave. Every copy has its table's full length, so nothing reads past the end while two are crossfaded. */
typedef struct { int len; char name[512]; float data[]; } Samples;
typedef struct {
  Samples *now;                        /* the latest, for saving and showing; behind the lock, never touched by the audio thread */
  _Atomic unsigned changes;
  _Atomic(Samples *) pending, retired; /* to the audio thread, and back to be freed */
  Samples *playing, *fading;           /* the audio thread's */
} Slot;

typedef struct {
  clap_plugin_t p; const clap_host_t *host; Synth s; double sr;
  _Atomic double want[KNOBS + 1];
#ifdef HOST_EDITS
  _Atomic double pending_edit[KNOBS + 1]; /* normalized, -1 once delivered to the processor */
#endif
  uint32_t tell[KNOBS / 32 + 1]; int tell_in; _Atomic bool reread; /* knobs set at once, still to be told to the DAW, and in how many frames */
  Slot slot[DATA_COUNT + 1]; atomic_flag lock; _Atomic bool dirty;
  char *mem; size_t mem_size;                       /* what the modules need at this sample rate */
  char *page; size_t page_size; _Atomic unsigned page_changes; /* what the window keeps with the project, as it gave it; behind the lock */
  /* Recording its own output, mono. The window asks (rec_want), the audio thread answers (rec_state: 0 idle, 1 recording, 2 done); the window's thread
     touches the buffer only while idle or done. */
  float *rec; int rec_room, rec_max, rec_n; double rec_rate; _Atomic bool rec_want, rec_drop; _Atomic int rec_state;
  View view;
} Plug;
#define SELF Plug *x = (Plug *)p->plugin_data

#if TRACK_FX
static const char *FEATURES[] = {CLAP_PLUGIN_FEATURE_AUDIO_EFFECT, CLAP_PLUGIN_FEATURE_STEREO, NULL};
#else
static const char *FEATURES[] = {CLAP_PLUGIN_FEATURE_INSTRUMENT, CLAP_PLUGIN_FEATURE_SYNTHESIZER, CLAP_PLUGIN_FEATURE_STEREO, NULL};
#endif
static const clap_plugin_descriptor_t DESC = {CLAP_VERSION_INIT, PLUG_ID, PLUG_NAME, PLUG_VENDOR, "", "", "", PLUG_VERSION, PLUG_ABOUT, FEATURES};

/* ---- knobs. One travels as 0 to 1, so a frequency feels even across its range */
static double to_value(int i, double n) {
  const Knob *k = &KNOB[i];
  n = n < 0 ? 0 : n > 1 ? 1 : n;
  if (k->steps) return floor(n * (k->steps - 1) + 0.5);
  const double v = k->log ? k->min * pow(k->max / k->min, n) : k->min + (k->max - k->min) * n;
  return k->step > 0 ? fmin(k->max, k->min + floor((v - k->min) / k->step + 0.5) * k->step) : v;
}
static double to_norm(int i, double v) {
  const Knob *k = &KNOB[i];
  v = v < k->min ? k->min : v > k->max ? k->max : v;
  return k->max <= k->min ? 0 : k->log ? log(v / k->min) / log(k->max / k->min) : (v - k->min) / (k->max - k->min);
}

/* A host can save after editing its controller but before sending the next audio block.
   Only the saved state sees a pending edit. The audio still changes at the event's sample. */
#ifdef HOST_EDITS
void plug_pending(const clap_plugin_t *p, uint32_t i, double value) {
  SELF; if (i < KNOBS && isfinite(value)) atomic_store(&x->pending_edit[i], fmin(1, fmax(0, value)));
}
#endif
static double saved_value(Plug *x, int i) {
#ifdef HOST_EDITS
  const double edit = atomic_load(&x->pending_edit[i]);
  if (edit >= 0) return to_value(i, edit);
#endif
  return atomic_load(&x->want[i]);
}
static void set_value(Plug *x, int i, double value) {
  atomic_store(&x->want[i], value);
#ifdef HOST_EDITS
  atomic_store(&x->pending_edit[i], -1);
#endif
}

/* ---- samples */
static void lock(Plug *x) { while (atomic_flag_test_and_set_explicit(&x->lock, memory_order_acquire)) {} }
static void unlock(Plug *x) { atomic_flag_clear_explicit(&x->lock, memory_order_release); }
static Samples *samples_new(int i, const char *name, int len) {
  Samples *o = calloc(1, sizeof *o + (size_t)DATA[i].max * sizeof(float));
  if (o) { o->len = len; snprintf(o->name, sizeof o->name, "%s", name); }
  return o;
}
/* any thread but the audio one; takes `o` over */
static void samples_set(Plug *x, int i, Samples *o) {
  Slot *s = &x->slot[i];
  lock(x);
  free(atomic_exchange(&s->retired, NULL));
  s->now = o;
  free(atomic_exchange(&s->pending, o));
  unlock(x);
  atomic_fetch_add(&s->changes, 1);
}
/* any thread but the audio one; takes `d` over */
static void page_set(Plug *x, char *d, size_t n) { lock(x); char *was = x->page; x->page = d; x->page_size = d ? n : 0; unlock(x); free(was); atomic_fetch_add(&x->page_changes, 1); }
/* audio thread: new samples fade in over 5 ms, as `tables.x.set` does in the browser; then the old ones go back to be freed */
static void samples_step(Plug *x) {
  for (int i = 0; i < DATA_COUNT; i++) {
    Slot *s = &x->slot[i];
    Table *t = data_table(&x->s, i);
    if (s->fading && !t->b) { atomic_store(&s->retired, s->playing); s->playing = s->fading; s->fading = NULL; }
    if (s->fading || atomic_load(&s->retired)) continue;
    Samples *o = atomic_exchange(&s->pending, NULL);
    if (!o) continue;
    s->fading = o; data_length(&x->s, i, o->len);
    t->b = o->data; t->fs = (double)x->s.frame; t->end = t->fs + floor(0.005 * x->sr);
  }
}
/* after the synth is made anew */
static void samples_attach(Plug *x) {
  for (int i = 0; i < DATA_COUNT; i++) {
    Slot *s = &x->slot[i];
    Table *t = data_table(&x->s, i);
    if (!s->playing && !s->fading) s->playing = atomic_exchange(&s->pending, NULL);
    if (s->playing) { t->a = s->playing->data; data_length(&x->s, i, s->playing->len); }
    if (s->fading) { t->b = s->fading->data; t->fs = 0; t->end = 1; data_length(&x->s, i, s->fading->len); }
  }
}

/* ---- recording */
static void record_step(Plug *x, const float *l, const float *r, int n) {
  int st = atomic_load_explicit(&x->rec_state, memory_order_acquire);
  const bool want = atomic_load_explicit(&x->rec_want, memory_order_acquire);
  if (st == 0 && want) { x->rec_n = 0; atomic_store_explicit(&x->rec_state, st = 1, memory_order_relaxed); }
  if (st != 1) return;
  if (want) for (int i = 0; i < n && x->rec_n < x->rec_max; i++) x->rec[x->rec_n++] = 0.5f * (l[i] + r[i]);
  if (!want || x->rec_n >= x->rec_max) atomic_store_explicit(&x->rec_state, 2, memory_order_release);
}

/* ---- what comes in */
static void event(Plug *x, const clap_event_header_t *e) {
  if (e->space_id != CLAP_CORE_EVENT_SPACE_ID) return;
  Keys *k = &x->s.keys;
  switch (e->type) {
  case CLAP_EVENT_NOTE_ON: { const clap_event_note_t *n = (const void *)e; keys_on(k, n->key, n->velocity); break; }
  case CLAP_EVENT_NOTE_OFF:
  case CLAP_EVENT_NOTE_CHOKE: { const clap_event_note_t *n = (const void *)e; if (n->key < 0) keys_all_off(k); else keys_off(k, n->key); break; }
  case CLAP_EVENT_PARAM_VALUE: { const clap_event_param_value_t *v = (const void *)e; if (v->param_id < KNOBS) set_value(x, (int)v->param_id, to_value((int)v->param_id, v->value)); break; }
  case CLAP_EVENT_MIDI: {
    const uint8_t *d = ((const clap_event_midi_t *)e)->data;
    const int st = d[0] & 0xf0;
    if (st == 0x90 && d[2]) keys_on(k, d[1], d[2] / 127.0);
    else if (st == 0x90 || st == 0x80) keys_off(k, d[1]);
    else if (st == 0xe0) k->wheel = ((d[1] | d[2] << 7) - 8192) / 8192.0;
    else if (st == 0xb0 && d[1] == 1) k->mod = d[2] / 127.0;
    else if (st == 0xb0 && d[1] == 64) keys_pedal(k, d[2] >= 64);
    else if (st == 0xb0 && (d[1] == 120 || d[1] == 123)) keys_all_off(k);
    break;
  }
  }
}
static void say_value(int i, double v, const clap_output_events_t *out) {
  const clap_event_param_value_t e = {{sizeof e, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_VALUE, 0}, (clap_id)i, NULL, -1, -1, -1, -1, to_norm(i, v)};
  out->try_push(out, &e.header);
}
static void say_touch(int i, bool on, const clap_output_events_t *out) {
  const clap_event_param_gesture_t e = {{sizeof e, 0, CLAP_CORE_EVENT_SPACE_ID, on ? CLAP_EVENT_PARAM_GESTURE_BEGIN : CLAP_EVENT_PARAM_GESTURE_END, 0}, (clap_id)i};
  out->try_push(out, &e.header);
}
/* What the window asked for since last time: heard here, and told to the DAW so it can write automation. A drag is told as it goes. A preset sets many
   knobs at once: they are heard at once but told together, in one block, when nothing new has come for 30 ms, and the DAW is asked to read every knob
   again, because REAPER loses part of such a burst. `frames` 0: no audio is running. */
static void from_window(Plug *x, const clap_output_events_t *out, int frames) {
  Ask a;
  while (view_ask(&x->view, &a)) {
    if (a.type == 'n') { keys_on(&x->s.keys, a.i, a.v); continue; }
    if (a.type == 'o') { keys_off(&x->s.keys, a.i); continue; }
    if (a.i < 0 || a.i >= KNOBS) continue;
    const double v = to_value(a.i, a.v);
    set_value(x, a.i, v);
    if (a.type == 'q') { x->tell[a.i >> 5] |= 1u << (a.i & 31); x->tell_in = (int)(0.03 * x->sr); }
    else if (out) { if (a.type == 'b') say_touch(a.i, true, out); say_value(a.i, v, out); if (a.type == 'e') say_touch(a.i, false, out); }
  }
  if (x->tell_in <= 0) return;
  x->tell_in = frames ? x->tell_in - frames : 0;
  if (x->tell_in > 0 || !out) return;
  x->tell_in = 0;
  for (int i = 0; i < KNOBS; i++) if (x->tell[i >> 5] >> (i & 31) & 1) { say_touch(i, true, out); say_value(i, atomic_load(&x->want[i]), out); say_touch(i, false, out); }
  memset(x->tell, 0, sizeof x->tell);
  atomic_store(&x->reread, true);
  x->host->request_callback(x->host);
}

/* ---- sound */
static clap_process_status process(const clap_plugin_t *p, const clap_process_t *q) {
  SELF; FTZ_ON
  reporting = &x->view;
  from_window(x, q->out_events, q->frames_count ? (int)q->frames_count : 1);
  const uint32_t n = q->frames_count, ne = q->in_events ? q->in_events->size(q->in_events) : 0;
  float **out = q->audio_outputs_count ? q->audio_outputs[0].data32 : NULL;
  uint32_t at = 0, e = 0;
  while (at < n || e < ne) {
    uint32_t stop = n;
    while (e < ne) {
      const clap_event_header_t *h = q->in_events->get(q->in_events, e);
      if (h->time > at && at < n) { if (h->time < stop) stop = h->time; break; }
      event(x, h); e++;
    }
    if (at >= n) break;
    uint32_t len = stop - at;
    const uint32_t room = 128 - (uint32_t)(x->s.frame & 127);
    if (len > room) len = room;
    double want[KNOBS + 1];
    for (int i = 0; i < KNOBS; i++) want[i] = atomic_load(&x->want[i]);
    samples_step(x);
    float l[128], r[128];
#if TRACK_FX
    const clap_audio_buffer_t *bus = q->audio_inputs_count ? q->audio_inputs : NULL;
    const clap_event_transport_t *tr = q->transport;
    double bpm = tr && (tr->flags & CLAP_TRANSPORT_HAS_TEMPO) && tr->tempo > 0 ? tr->tempo : 0;
    double pos = tr && (tr->flags & CLAP_TRANSPORT_HAS_BEATS_TIMELINE) && bpm ?
      (double)tr->song_pos_beats / CLAP_BEATTIME_FACTOR + at * bpm / (60 * x->sr) : -1;
    for (uint32_t j = 0; j < len; j++) {
      for (int c = 0; c < 2; c++) {
        const float *channel = bus && bus->data32 && bus->channel_count ? bus->data32[bus->channel_count > 1 ? c : 0] : NULL;
        x->s.host_input[c][0][j] = channel ? channel[at+j] : 0;
      }
      x->s.host_input[2][0][j] = (float)bpm;
      x->s.host_input[3][0][j] = pos < 0 ? -1 : (float)fmod(pos + j * bpm / (60 * x->sr), 4);
    }
#endif
    synth_process(&x->s, want, l, r, (int)len);
    view_level(&x->view, l, r, (int)len);
    record_step(x, l, r, (int)len);
    if (out) { memcpy(out[0] + at, l, len * 4); if (q->audio_outputs[0].channel_count > 1) memcpy(out[1] + at, r, len * 4); }
    at += len;
  }
  uint64_t on[2] = {0, 0};
  for (int v = 0; v < VOICES; v++) { const int k = keys_note(&x->s.keys, v); if (k >= 0) on[k >> 6] |= 1ull << (k & 63); }
  view_notes(&x->view, on);
  reporting = NULL; FTZ_OFF
  return CLAP_PROCESS_CONTINUE;
}
static void restart(Plug *x) {
  synth_init(&x->s, x->sr, x->mem);
  for (int i = 0; i < KNOBS; i++) x->s.knob[i] = atomic_load(&x->want[i]);
  synth_put(&x->s); synth_was(&x->s); samples_attach(x);
}

/* before the audio runs at a new rate: here, and only here, memory is taken for the modules */
static bool make_room(Plug *x, double sr) {
  const size_t need = synth_room(&x->s, sr);
  if (need > x->mem_size) { free(x->mem); x->mem = malloc(need); x->mem_size = x->mem ? need : 0; if (!x->mem) return false; }
  x->sr = sr;
  return true;
}

/* ---- the plugin's life */
static bool init(const clap_plugin_t *p) { (void)p; return true; }
static void destroy(const clap_plugin_t *p) {
  SELF; view_close(&x->view);
  for (int i = 0; i < DATA_COUNT; i++) { Slot *s = &x->slot[i]; free(atomic_load(&s->pending)); free(atomic_load(&s->retired)); free(s->playing); free(s->fading); }
  free(x->rec); free(x->mem); free(x->page); free(x);
}
static bool activate(const clap_plugin_t *p, double sr, uint32_t a, uint32_t b) { SELF; (void)a; (void)b; if (!make_room(x, sr)) return false; restart(x); return true; }
static void deactivate(const clap_plugin_t *p) { (void)p; }
static bool start(const clap_plugin_t *p) { (void)p; return true; }
static void stop(const clap_plugin_t *p) { (void)p; }
static void reset(const clap_plugin_t *p) { SELF; restart(x); }
static void on_main(const clap_plugin_t *p) {
  SELF;
  if (atomic_exchange(&x->reread, false)) { const clap_host_params_t *h = x->host->get_extension(x->host, CLAP_EXT_PARAMS); if (h) h->rescan(x->host, CLAP_PARAM_RESCAN_VALUES); }
  if (atomic_exchange(&x->dirty, false)) { const clap_host_state_t *h = x->host->get_extension(x->host, CLAP_EXT_STATE); if (h) h->mark_dirty(x->host); }
}

/* ---- what it has: one stereo output, one input for notes, the knobs */
static uint32_t ap_count(const clap_plugin_t *p, bool in) { (void)p; return in ? TRACK_FX : 1; }
static bool ap_get(const clap_plugin_t *p, uint32_t i, bool in, clap_audio_port_info_t *o) {
  (void)p; if ((in && !TRACK_FX) || i) return false;
  memset(o, 0, sizeof *o); o->channel_count = 2; o->flags = CLAP_AUDIO_PORT_IS_MAIN; o->port_type = CLAP_PORT_STEREO; o->in_place_pair = CLAP_INVALID_ID;
  snprintf(o->name, sizeof o->name, "%s", in ? "Input" : "Output"); return true;
}
static const clap_plugin_audio_ports_t AUDIO = {ap_count, ap_get};
static uint32_t np_count(const clap_plugin_t *p, bool in) { (void)p; return in && !TRACK_FX ? 1 : 0; }
static bool np_get(const clap_plugin_t *p, uint32_t i, bool in, clap_note_port_info_t *o) {
  (void)p; if (TRACK_FX || !in || i) return false;
  memset(o, 0, sizeof *o); o->supported_dialects = CLAP_NOTE_DIALECT_CLAP | CLAP_NOTE_DIALECT_MIDI; o->preferred_dialect = CLAP_NOTE_DIALECT_MIDI;
  snprintf(o->name, sizeof o->name, "Notes"); return true;
}
static const clap_plugin_note_ports_t NOTES = {np_count, np_get};
static uint32_t pr_count(const clap_plugin_t *p) { (void)p; return KNOBS; }
static bool pr_info(const clap_plugin_t *p, uint32_t i, clap_param_info_t *o) {
  (void)p; if (i >= KNOBS) return false;
  memset(o, 0, sizeof *o); o->id = i; o->flags = CLAP_PARAM_IS_AUTOMATABLE; o->min_value = 0; o->max_value = 1; o->default_value = to_norm((int)i, KNOB[i].def);
  snprintf(o->name, sizeof o->name, "%s", KNOB[i].label); return true;
}
static bool pr_value(const clap_plugin_t *p, clap_id i, double *o) { SELF; if (i >= KNOBS) return false; *o = to_norm((int)i, atomic_load(&x->want[i])); return true; }
static bool pr_text(const clap_plugin_t *p, clap_id i, double v, char *o, uint32_t n) {
  (void)p; if (i >= KNOBS) return false;
  if (KNOB[i].steps) snprintf(o, n, "%s", KNOB[i].names[(int)to_value((int)i, v)]);
  else snprintf(o, n, "%.4g%s%s", to_value((int)i, v), *KNOB[i].unit ? " " : "", KNOB[i].unit);
  return true;
}
static bool pr_parse(const clap_plugin_t *p, clap_id i, const char *t, double *o) {
  (void)p; if (i >= KNOBS) return false;
  for (int k = 0; k < KNOB[i].steps; k++) if (!strcmp(t, KNOB[i].names[k])) { *o = to_norm((int)i, k); return true; }
  char *e; const double v = strtod(t, &e);
  if (e == t) return false;
  *o = to_norm((int)i, v); return true;
}
static void pr_flush(const clap_plugin_t *p, const clap_input_events_t *in, const clap_output_events_t *out) {
  SELF; from_window(x, out, 0);
  for (uint32_t i = 0, n = in->size(in); i < n; i++) { const clap_event_header_t *h = in->get(in, i); if (h->type == CLAP_EVENT_PARAM_VALUE) event(x, h); }
}
static const clap_plugin_params_t PARAMS = {pr_count, pr_info, pr_value, pr_text, pr_parse, pr_flush};

/* ---- the project's copy: "v1", a line per knob by its id, so knobs can be added later, then per data entry "data <id> <name> <samples> <bits>" and
   the samples themselves, and last "page json <bytes>" and what the window wants kept */
static int16_t to16(float f) { const float v = f * 32767.0f; return (int16_t)(v > 32767 ? 32767 : v < -32767 ? -32767 : v < 0 ? v - 0.5f : v + 0.5f); }
static size_t samples_pack(const Samples *s, int bits, void *out) {
  if (bits == 32) memcpy(out, s->data, (size_t)s->len * 4);
  else for (int i = 0; i < s->len; i++) ((int16_t *)out)[i] = to16(s->data[i]);
  return (size_t)s->len * (size_t)bits / 8;
}
static float sample_at(const unsigned char *d, int i, int bits) {
  if (bits == 32) { float f; memcpy(&f, d + i * 4, 4); return isfinite(f) ? f : 0; }
  int16_t v; memcpy(&v, d + i * 2, 2); return (float)v / 32767.0f;
}
/* names travel percent-encoded; anything else is not ours */
static bool plain(const char *s) {
  if (!*s || strlen(s) > 500) return false;
  for (; *s; s++) if (!((*s >= 'a' && *s <= 'z') || (*s >= 'A' && *s <= 'Z') || (*s >= '0' && *s <= '9') || strchr("%-_.!~*()", *s))) return false;
  return true;
}
static bool length_ok(int i, int n) { return i >= 0 && i < DATA_COUNT && n <= DATA[i].max && n >= (DATA[i].bits == 16 ? 2 : DATA[i].max); }
static bool st_write(const clap_ostream_t *o, const void *d, size_t n) { const char *b = d; while (n) { const int64_t w = o->write(o, b, n); if (w <= 0) return false; b += w; n -= (size_t)w; } return true; }
static bool st_save(const clap_plugin_t *p, const clap_ostream_t *o) {
  SELF; char b[KNOBS * 96 + 16]; int n = snprintf(b, sizeof b, "v1\n");
  for (int i = 0; i < KNOBS; i++) n += snprintf(b + n, sizeof b - (size_t)n, "%s %.17g\n", KNOB[i].id, saved_value(x, i));
  if (!st_write(o, b, (size_t)n)) return false;
  for (int i = 0; i < DATA_COUNT; i++) {
    lock(x);
    const Samples *s = x->slot[i].now;
    char head[700]; int h = 0; size_t size = 0; void *d = NULL;
    if (s) { h = snprintf(head, sizeof head, "data %s %s %d %d\n", DATA[i].id, s->name, s->len, DATA[i].bits); d = malloc((size_t)s->len * 4); if (d) size = samples_pack(s, DATA[i].bits, d); }
    unlock(x);
    const bool ok = !h || (d && st_write(o, head, (size_t)h) && st_write(o, d, size));
    free(d);
    if (!ok) return false;
  }
  lock(x);
  const size_t size = x->page_size; char *d = size ? malloc(size) : NULL;
  if (d) memcpy(d, x->page, size);
  unlock(x);
  if (!size) return true;
  char head[64]; const int h = snprintf(head, sizeof head, "page json %zu\n", size);
  const bool ok = d && st_write(o, head, (size_t)h) && st_write(o, d, size);
  free(d);
  return ok;
}
static bool st_load(const clap_plugin_t *p, const clap_istream_t *in) {
  SELF; size_t room = 65536, n = 0; char *b = malloc(room + 1);
  if (!b) return false;
  for (;;) {
    if (n == room) { if (room > 1u << 27) { free(b); return false; } room *= 2; char *g = realloc(b, room + 1); if (!g) { free(b); return false; } b = g; }
    const int64_t r = in->read(in, b + n, room - n);
    if (r < 0) { free(b); return false; }
    if (!r) break;
    n += (size_t)r;
  }
  b[n] = 0;
  if (n < 3 || memcmp(b, "v1\n", 3)) { free(b); return false; }
  char *page = NULL; size_t page_size = 0;
  for (char *l = b + 3, *e; (e = memchr(l, '\n', n - (size_t)(l - b))); l = e + 1) {
    *e = 0;
    char *sp = strchr(l, ' ');
    if (!sp) continue;
    *sp = 0;
    /* samples: "data <entry> <name> <samples> <bits>", or what the first Mochi wrote: "sound <name> <samples>", 16-bit, always the first entry. A knob may have either word as its id; its line has one field */
    char id[64] = "", name[512] = ""; int len = 0, bits = 16;
    const bool old = !strcmp(l, "sound") && sscanf(sp + 1, "%500s %d", name, &len) == 2;
    if (old || (!strcmp(l, "data") && sscanf(sp + 1, "%63s %500s %d %d", id, name, &len, &bits) == 4)) {
      int i = -1;
      if (len < 2 || (bits != 16 && bits != 32) || !plain(name) || (size_t)(b + n - e - 1) < (size_t)len * (size_t)bits / 8) break;
      for (int k = 0; k < DATA_COUNT; k++) if (old ? k == 0 : !strcmp(DATA[k].id, id)) i = k;
      const unsigned char *d = (const unsigned char *)e + 1;
      if (length_ok(i, len)) { Samples *s = samples_new(i, name, len); if (s) { for (int k = 0; k < len; k++) s->data[k] = sample_at(d, k, bits); samples_set(x, i, s); } }
      e += (size_t)len * (size_t)bits / 8;
      continue;
    }
    if (!strcmp(l, "page") && sscanf(sp + 1, "json %d", &len) == 1) {
      if (len < 1 || (size_t)(b + n - e - 1) < (size_t)len) break;
      free(page); page = malloc((size_t)len);
      if (page) { memcpy(page, e + 1, (size_t)len); page_size = (size_t)len; }
      e += len;
      continue;
    }
    for (int i = 0; i < KNOBS; i++) if (!strcmp(KNOB[i].id, l) || !strcmp(KNOB[i].path, l)) { const double v = strtod(sp + 1, NULL); if (isfinite(v)) set_value(x, i, KNOB[i].steps ? to_value(i, to_norm(i, v)) : v < KNOB[i].min ? KNOB[i].min : v > KNOB[i].max ? KNOB[i].max : v); }
  }
  free(b);
  page_set(x, page, page_size);
  const clap_host_params_t *hp = x->host->get_extension(x->host, CLAP_EXT_PARAMS);
  if (hp) hp->rescan(x->host, CLAP_PARAM_RESCAN_VALUES);
  return true;
}
static const clap_plugin_state_t STATE = {st_save, st_load};

/* ---- the window */
#ifdef VIEW
#ifdef AR_WEBCLAP
#include "view_webclap.h"
#endif
static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static char *b64_put(char *w, const unsigned char *d, size_t n) {
  uint32_t acc = 0; int bits = 0;
  for (size_t i = 0; i < n; i++) { acc = acc << 8 | d[i]; bits += 8; while (bits >= 6) { bits -= 6; *w++ = B64[acc >> bits & 63]; } }
  if (bits) *w++ = B64[acc << (6 - bits) & 63];
  return w;
}
static size_t b64_get(const char *s, unsigned char *out, size_t room) {
  uint32_t acc = 0; int bits = 0; size_t n = 0;
  for (; *s && n < room; s++) { const char k = *s; const int v = k >= 'A' && k <= 'Z' ? k - 'A' : k >= 'a' && k <= 'z' ? k - 'a' + 26 : k >= '0' && k <= '9' ? k - '0' + 52 : k == '+' ? 62 : k == '/' ? 63 : -1; if (v < 0) break; acc = acc << 6 | (uint32_t)v; bits += 6; if (bits >= 8) { bits -= 8; out[n++] = (unsigned char)(acc >> bits); } }
  return n;
}
static double view_knob(void *plug, int i) { return to_norm(i, atomic_load(&((Plug *)plug)->want[i])); }
static void view_flush(void *plug) { Plug *x = plug; const clap_host_params_t *hp = x->host->get_extension(x->host, CLAP_EXT_PARAMS); if (hp) hp->request_flush(x->host); }
/* "d <entry> <name> <samples> <base64>", "m <base64>" and "R <seconds>", 0 to stop */
static void view_line(void *plug, char *line, unsigned *seen) {
  Plug *x = plug;
  if (*line == 'm') {
    const size_t room = strlen(line) / 4 * 3 + 3; char *d = line[1] == ' ' ? malloc(room) : NULL;
    if (!d) return;
    const size_t got = b64_get(line + 2, (unsigned char *)d, room);
    if (!got || got > 1u << 20) { free(d); return; }
    page_set(x, d, got);
    seen[DATA_COUNT] = atomic_load(&x->page_changes);
    atomic_store(&x->dirty, true); x->host->request_callback(x->host);
    return;
  }
  if (*line == 'R') {
    const double sec = strtod(line + 1, NULL);
    if (!(sec > 0)) { atomic_store_explicit(&x->rec_want, false, memory_order_release); return; }
    if (atomic_load_explicit(&x->rec_state, memory_order_acquire) || atomic_load(&x->rec_want)) return;
    const int room = (int)(x->sr * (sec < 120 ? sec : 120));
    if (room > x->rec_room) { free(x->rec); x->rec = malloc((size_t)room * 4); x->rec_room = x->rec ? room : 0; }
    if (!x->rec) return;
    x->rec_max = room; x->rec_rate = x->sr;
    atomic_store_explicit(&x->rec_want, true, memory_order_release);
    return;
  }
  char name[512]; int i, len, at = 0;
  if (sscanf(line + 1, "%d %500s %d %n", &i, name, &len, &at) != 3 || !at || !length_ok(i, len) || !plain(name)) return;
  const size_t size = (size_t)len * (size_t)DATA[i].bits / 8;
  unsigned char *d = malloc(size); Samples *s = samples_new(i, name, len);
  if (d && s && b64_get(line + 1 + at, d, size) == size) {
    for (int k = 0; k < len; k++) s->data[k] = sample_at(d, k, DATA[i].bits);
    samples_set(x, i, s); s = NULL;
    seen[i] = atomic_load(&x->slot[i].changes); /* the page has it already */
    atomic_store(&x->dirty, true); x->host->request_callback(x->host);
  }
  free(s); free(d);
}
static char *view_news(void *plug, unsigned *seen, size_t *size) {
  Plug *x = plug;
  for (int i = 0; i < DATA_COUNT; i++) {
    const unsigned c = atomic_load(&x->slot[i].changes);
    if (c == seen[i]) continue;
    seen[i] = c;
    lock(x);
    const Samples *s = x->slot[i].now;
    const size_t bytes = s ? (size_t)s->len * (size_t)DATA[i].bits / 8 : 0;
    char *o = s ? malloc(bytes / 3 * 4 + 1024) : NULL; unsigned char *d = s ? malloc((size_t)s->len * 4) : NULL;
    if (o && d) { samples_pack(s, DATA[i].bits, d); char *w = o + sprintf(o, "{\"d\":[\"%s\",\"%s\",\"", DATA[i].id, s->name); w = b64_put(w, d, bytes); w += sprintf(w, "\",%d]}\n", DATA[i].bits); *size = (size_t)(w - o); }
    else { free(o); o = NULL; }
    unlock(x); free(d);
    if (o) return o;
  }
  const unsigned c = atomic_load(&x->page_changes);
  if (c != seen[DATA_COUNT]) {
    seen[DATA_COUNT] = c;
    lock(x);
    char *o = malloc(x->page_size / 3 * 4 + 64);
    if (o) { char *w = o + sprintf(o, "{\"m\":\""); w = b64_put(w, (unsigned char *)x->page, x->page_size); w += sprintf(w, "\"}\n"); *size = (size_t)(w - o); }
    unlock(x);
    if (o) return o;
  }
  if (atomic_load_explicit(&x->rec_state, memory_order_acquire) != 2) return NULL;
  char *o = NULL;
  if (!atomic_exchange(&x->rec_drop, false)) {
    const size_t bytes = (size_t)x->rec_n * 2; int16_t *d = malloc(bytes + 2); o = malloc(bytes / 3 * 4 + 64);
    if (o && d) { for (int i = 0; i < x->rec_n; i++) d[i] = to16(x->rec[i]); char *w = o + sprintf(o, "{\"r\":[%d,\"", (int)x->rec_rate); w = b64_put(w, (unsigned char *)d, bytes); w += sprintf(w, "\"]}\n"); *size = (size_t)(w - o); }
    else { free(o); o = NULL; }
    free(d);
  } /* else: the window it was for is gone */
  atomic_store_explicit(&x->rec_want, false, memory_order_relaxed);
  atomic_store_explicit(&x->rec_state, 0, memory_order_release);
  return o;
}
static void view_report(char *out, size_t room, const Said *s) {
  const char *key = REPORT[s->key].key, *star = strchr(key, '*'); char name[96];
  if (star) snprintf(name, sizeof name, "%.*s%d%s", (int)(star - key), key, s->index, star + 1); else snprintf(name, sizeof name, "%s", key);
  if (s->isBool) snprintf(out, room, "[\"%s\",\"%s\",%s]", REPORT[s->key].module, name, s->v != 0 ? "true" : "false");
  else snprintf(out, room, "[\"%s\",\"%s\",%.9g]", REPORT[s->key].module, name, isfinite(s->v) ? s->v : 0);
}
static const ViewHost VIEW_HOST = {view_knob, view_flush, view_line, view_news, view_report};

static bool g_api(const clap_plugin_t *p, const char *api, bool floating) { (void)p; return !floating && !strcmp(api, VIEW); }
static bool g_pref(const clap_plugin_t *p, const char **api, bool *floating) { (void)p; *api = VIEW; *floating = false; return true; }
static bool g_create(const clap_plugin_t *p, const char *api, bool floating) { return g_api(p, api, floating); }
static void g_destroy(const clap_plugin_t *p) {
  SELF; view_close(&x->view);
  if (atomic_load(&x->rec_want) || atomic_load(&x->rec_state)) { atomic_store(&x->rec_drop, true); atomic_store(&x->rec_want, false); }
}
static bool g_scale(const clap_plugin_t *p, double k) { (void)p; (void)k; return false; }
static bool g_size(const clap_plugin_t *p, uint32_t *w, uint32_t *h) { (void)p; *w = UI_W; *h = UI_H; return true; }
static bool g_no(const clap_plugin_t *p) { (void)p; return false; }
static bool g_hints(const clap_plugin_t *p, clap_gui_resize_hints_t *h) { (void)p; (void)h; return false; }
static bool g_set(const clap_plugin_t *p, uint32_t w, uint32_t h) { (void)p; return w == UI_W && h == UI_H; }
static bool g_parent(const clap_plugin_t *p, const clap_window_t *w) {
  SELF;
  if (!w || !g_api(p, w->api, false)) return false;
#ifdef AR_WEBCLAP
  const uintptr_t parent = 0;
#elif defined(__APPLE__)
  const uintptr_t parent = (uintptr_t)w->cocoa;
#elif defined(_WIN32)
  const uintptr_t parent = (uintptr_t)w->win32;
#else
  const uintptr_t parent = w->x11;
#endif
  return view_open(&x->view, parent, KNOBS, &VIEW_HOST, x);
}
static bool g_trans(const clap_plugin_t *p, const clap_window_t *w) { (void)p; (void)w; return false; }
static void g_title(const clap_plugin_t *p, const char *t) { (void)p; (void)t; }
#ifdef _WIN32
static bool g_show(const clap_plugin_t *p) { SELF; return view_visible(&x->view, true); }
static bool g_hide(const clap_plugin_t *p) { SELF; return view_visible(&x->view, false); }
#else
static bool g_show(const clap_plugin_t *p) { (void)p; return true; }
static bool g_hide(const clap_plugin_t *p) { (void)p; return true; }
#endif
static const clap_plugin_gui_t GUI = {g_api, g_pref, g_create, g_destroy, g_scale, g_size, g_no, g_hints, g_size, g_set, g_parent, g_trans, g_title, g_show, g_hide};
#endif

static uint32_t tail(const clap_plugin_t *p) { SELF; return (uint32_t)(3 * x->sr); }
static const clap_plugin_tail_t TAIL = {tail};
static const void *extension(const clap_plugin_t *p, const char *id) {
  (void)p;
  if (!strcmp(id, CLAP_EXT_AUDIO_PORTS)) return &AUDIO;
  if (!strcmp(id, CLAP_EXT_NOTE_PORTS)) return &NOTES;
  if (!strcmp(id, CLAP_EXT_PARAMS)) return &PARAMS;
  if (!strcmp(id, CLAP_EXT_STATE)) return &STATE;
  if (!strcmp(id, CLAP_EXT_TAIL)) return &TAIL;
#ifdef VIEW
#ifdef AR_WEBCLAP
  if (!strcmp(id, CLAP_EXT_WEBVIEW)) return &WEBVIEW;
#endif
  if (!strcmp(id, CLAP_EXT_GUI)) return &GUI;
#endif
  return NULL;
}
static uint32_t f_count(const clap_plugin_factory_t *f) { (void)f; return 1; }
static const clap_plugin_descriptor_t *f_desc(const clap_plugin_factory_t *f, uint32_t i) { (void)f; return i ? NULL : &DESC; }
static const clap_plugin_t *f_make(const clap_plugin_factory_t *f, const clap_host_t *h, const char *id) {
  (void)f; if (strcmp(id, DESC.id)) return NULL;
  Plug *x = calloc(1, sizeof *x);
  if (!x) return NULL;
  x->host = h; x->sr = 48000;
  for (int i = 0; i < KNOBS; i++) set_value(x, i, KNOB[i].def);
  for (int i = 0; i < DATA_COUNT; i++) if (DATA[i].start) {
    Samples *o = samples_new(i, DATA[i].id, DATA[i].start_len);
    if (o) { memcpy(o->data, DATA[i].start, (size_t)DATA[i].start_len * sizeof(float)); samples_set(x, i, o); }
  }
  x->p = (clap_plugin_t){&DESC, x, init, destroy, activate, deactivate, start, stop, reset, process, extension, on_main};
  return &x->p;
}
static const clap_plugin_factory_t FACTORY = {f_count, f_desc, f_make};
bool plug_init(const char *path) { (void)path; static bool made; if (!made) synth_tables(); made = true; return true; }
void plug_deinit(void) {}
const void *plug_factory(const char *id) { return strcmp(id, CLAP_PLUGIN_FACTORY_ID) ? NULL : &FACTORY; }
