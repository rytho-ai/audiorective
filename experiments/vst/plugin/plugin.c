/* The generated synth as a CLAP plugin; clap-wrapper turns it into a VST3. No allocation, lock or file access in process(). */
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
void host_report(int k, int i, int b, double v) { (void)k; (void)b; if (reporting) view_report(reporting, i, v); }

typedef struct { clap_plugin_t p; const clap_host_t *host; Synth s; _Atomic double want[KNOBS]; double sr; View view; } Plug;
#define SELF Plug *x = (Plug *)p->plugin_data

static const char *FEATURES[] = {CLAP_PLUGIN_FEATURE_INSTRUMENT, CLAP_PLUGIN_FEATURE_SYNTHESIZER, CLAP_PLUGIN_FEATURE_STEREO, NULL};
static const clap_plugin_descriptor_t DESC = {CLAP_VERSION_INIT, PLUG_ID, PLUG_NAME, "Rytho", "", "", "", "0.0.1", PLUG_ABOUT, FEATURES};

/* a knob travels as 0..1, so a frequency feels even across its range */
static double to_value(int i, double n) { const Knob *k = &KNOB[i]; n = n < 0 ? 0 : n > 1 ? 1 : n; if (k->steps) return floor(n * (k->steps - 1) + 0.5); return k->log ? k->min * pow(k->max / k->min, n) : k->min + (k->max - k->min) * n; }
static double to_norm(int i, double v) { const Knob *k = &KNOB[i]; v = v < k->min ? k->min : v > k->max ? k->max : v; return k->log ? log(v / k->min) / log(k->max / k->min) : (v - k->min) / (k->max - k->min); }

static void event(Plug *x, const clap_event_header_t *e) {
  if (e->space_id != CLAP_CORE_EVENT_SPACE_ID) return;
  Keys *k = &x->s.keys;
  switch (e->type) {
  case CLAP_EVENT_NOTE_ON: { const clap_event_note_t *n = (const void *)e; keys_on(k, n->key, n->velocity); break; }
  case CLAP_EVENT_NOTE_OFF: case CLAP_EVENT_NOTE_CHOKE: { const clap_event_note_t *n = (const void *)e; if (n->key < 0) keys_all_off(k); else keys_off(k, n->key); break; }
  case CLAP_EVENT_PARAM_VALUE: { const clap_event_param_value_t *v = (const void *)e; if (v->param_id < KNOBS) atomic_store(&x->want[v->param_id], to_value((int)v->param_id, v->value)); break; }
  case CLAP_EVENT_MIDI: { const uint8_t *d = ((const clap_event_midi_t *)e)->data; const int st = d[0] & 0xf0;
    if (st == 0x90 && d[2]) keys_on(k, d[1], d[2] / 127.0); else if (st == 0x90 || st == 0x80) keys_off(k, d[1]);
    else if (st == 0xb0 && d[1] == 64) keys_pedal(k, d[2] >= 64); else if (st == 0xb0 && (d[1] == 120 || d[1] == 123)) keys_all_off(k); break; }
  }
}
/* what the window asked for since last time: heard here, and told to the DAW so it can write automation */
static void from_window(Plug *x, const clap_output_events_t *out) {
  Ask a; while (view_ask(&x->view, &a)) {
    if (a.type == 'n') keys_on(&x->s.keys, a.i, a.v); else if (a.type == 'o') keys_off(&x->s.keys, a.i);
    else if (a.i >= 0 && a.i < KNOBS) {
      if (a.type == 'b' && out) { clap_event_param_gesture_t g = {{sizeof g, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_GESTURE_BEGIN, 0}, (clap_id)a.i}; out->try_push(out, &g.header); }
      atomic_store(&x->want[a.i], to_value(a.i, a.v));
      if (out) { clap_event_param_value_t v = {{sizeof v, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_VALUE, 0}, (clap_id)a.i, NULL, -1, -1, -1, -1, to_norm(a.i, to_value(a.i, a.v))}; out->try_push(out, &v.header); }
      if (a.type == 'e' && out) { clap_event_param_gesture_t g = {{sizeof g, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_GESTURE_END, 0}, (clap_id)a.i}; out->try_push(out, &g.header); }
    }
  }
}
static clap_process_status process(const clap_plugin_t *p, const clap_process_t *q) {
  SELF; FTZ_ON
  reporting = &x->view; from_window(x, q->out_events);
  const uint32_t n = q->frames_count, ne = q->in_events ? q->in_events->size(q->in_events) : 0;
  float **out = q->audio_outputs_count ? q->audio_outputs[0].data32 : NULL; uint32_t at = 0, e = 0;
  while (at < n || e < ne) {
    uint32_t stop = n;
    while (e < ne) { const clap_event_header_t *h = q->in_events->get(q->in_events, e); if (h->time > at && at < n) { if (h->time < stop) stop = h->time; break; } event(x, h); e++; }
    if (at >= n) break;
    uint32_t len = stop - at, room = 128 - (uint32_t)(x->s.frame & 127); if (len > room) len = room;
    double want[KNOBS]; for (int i = 0; i < KNOBS; i++) want[i] = atomic_load(&x->want[i]);
    float l[128], r[128]; synth_process(&x->s, want, l, r, (int)len);
    view_level(&x->view, l, r, (int)len);
    if (out) { memcpy(out[0] + at, l, len * 4); if (q->audio_outputs[0].channel_count > 1) memcpy(out[1] + at, r, len * 4); }
    at += len;
  }
  uint64_t on[2] = {0, 0}; for (int v = 0; v < VOICES; v++) { const Key *k = &x->s.keys.k[v]; if (k->on && k->note >= 0 && k->note < 128) on[k->note >> 6] |= 1ull << (k->note & 63); } view_notes(&x->view, on);
  reporting = NULL; FTZ_OFF return CLAP_PROCESS_CONTINUE;
}
static void restart(Plug *x) { synth_init(&x->s, x->sr); for (int i = 0; i < KNOBS; i++) x->s.knob[i] = atomic_load(&x->want[i]); synth_put(&x->s); synth_was(&x->s); }
static bool init(const clap_plugin_t *p) { (void)p; return true; }
static void destroy(const clap_plugin_t *p) { SELF; view_close(&x->view); free(x); }
static bool activate(const clap_plugin_t *p, double sr, uint32_t a, uint32_t b) { SELF; (void)a; (void)b; x->sr = sr; restart(x); return true; }
static void deactivate(const clap_plugin_t *p) { (void)p; }
static bool start(const clap_plugin_t *p) { (void)p; return true; }
static void stop(const clap_plugin_t *p) { (void)p; }
static void reset(const clap_plugin_t *p) { SELF; restart(x); }
static void on_main(const clap_plugin_t *p) { (void)p; }

static uint32_t ap_count(const clap_plugin_t *p, bool in) { (void)p; return in ? 0 : 1; }
static bool ap_get(const clap_plugin_t *p, uint32_t i, bool in, clap_audio_port_info_t *o) { (void)p; if (in || i) return false; memset(o, 0, sizeof *o); o->channel_count = 2; o->flags = CLAP_AUDIO_PORT_IS_MAIN; o->port_type = CLAP_PORT_STEREO; o->in_place_pair = CLAP_INVALID_ID; snprintf(o->name, sizeof o->name, "Output"); return true; }
static const clap_plugin_audio_ports_t AUDIO = {ap_count, ap_get};
static uint32_t np_count(const clap_plugin_t *p, bool in) { (void)p; return in ? 1 : 0; }
static bool np_get(const clap_plugin_t *p, uint32_t i, bool in, clap_note_port_info_t *o) { (void)p; if (!in || i) return false; memset(o, 0, sizeof *o); o->supported_dialects = CLAP_NOTE_DIALECT_CLAP | CLAP_NOTE_DIALECT_MIDI; o->preferred_dialect = CLAP_NOTE_DIALECT_MIDI; snprintf(o->name, sizeof o->name, "Notes"); return true; }
static const clap_plugin_note_ports_t NOTES = {np_count, np_get};

static uint32_t pr_count(const clap_plugin_t *p) { (void)p; return KNOBS; }
static bool pr_info(const clap_plugin_t *p, uint32_t i, clap_param_info_t *o) { (void)p; if (i >= KNOBS) return false; memset(o, 0, sizeof *o); o->id = i; o->flags = CLAP_PARAM_IS_AUTOMATABLE; o->min_value = 0; o->max_value = 1; o->default_value = to_norm((int)i, KNOB[i].def); snprintf(o->name, sizeof o->name, "%s", KNOB[i].label); return true; }
static bool pr_value(const clap_plugin_t *p, clap_id i, double *o) { SELF; if (i >= KNOBS) return false; *o = to_norm((int)i, atomic_load(&x->want[i])); return true; }
static bool pr_text(const clap_plugin_t *p, clap_id i, double v, char *o, uint32_t n) { (void)p; if (i >= KNOBS) return false; if (KNOB[i].steps) return snprintf(o, n, "%s", KNOB[i].names[(int)to_value((int)i, v)]) > 0; snprintf(o, n, "%.4g%s%s", to_value((int)i, v), *KNOB[i].unit ? " " : "", KNOB[i].unit); return true; }
static bool pr_parse(const clap_plugin_t *p, clap_id i, const char *t, double *o) { (void)p; char *e; if (i >= KNOBS) return false; for (int k = 0; k < KNOB[i].steps; k++) if (!strcmp(t, KNOB[i].names[k])) return *o = to_norm((int)i, k), true; double v = strtod(t, &e); if (e == t) return false; *o = to_norm((int)i, v); return true; }
static void pr_flush(const clap_plugin_t *p, const clap_input_events_t *in, const clap_output_events_t *out) { SELF; from_window(x, out); for (uint32_t i = 0, n = in->size(in); i < n; i++) { const clap_event_header_t *h = in->get(in, i); if (h->type == CLAP_EVENT_PARAM_VALUE) event(x, h); } }
static const clap_plugin_params_t PARAMS = {pr_count, pr_info, pr_value, pr_text, pr_parse, pr_flush};

/* state: a version, then id and value of each knob, so knobs can be added or reordered later */
static bool st_save(const clap_plugin_t *p, const clap_ostream_t *o) { SELF; char b[KNOBS * 64 + 16]; int n = snprintf(b, sizeof b, "v1\n"); for (int i = 0; i < KNOBS; i++) n += snprintf(b + n, sizeof b - (size_t)n, "%s %.17g\n", KNOB[i].id, atomic_load(&x->want[i])); for (int a = 0; a < n;) { int64_t w = o->write(o, b + a, (uint64_t)(n - a)); if (w <= 0) return false; a += (int)w; } return true; }
static bool st_load(const clap_plugin_t *p, const clap_istream_t *in) { SELF; char b[8192]; int n = 0; for (;;) { int64_t r = in->read(in, b + n, sizeof b - 1 - (size_t)n); if (r < 0) return false; if (!r || n + r >= (int)sizeof b - 1) { n += (int)r; break; } n += (int)r; } b[n] = 0; if (strncmp(b, "v1\n", 3)) return false;
  for (char *l = b + 3; *l;) { char *e = strchr(l, '\n'); if (!e) break; *e = 0; char *sp = strchr(l, ' '); if (sp) { *sp = 0; for (int i = 0; i < KNOBS; i++) if (!strcmp(KNOB[i].id, l)) { double v = strtod(sp + 1, NULL); if (isfinite(v)) atomic_store(&x->want[i], to_value(i, to_norm(i, v)) == v ? v : v < KNOB[i].min ? KNOB[i].min : v > KNOB[i].max ? KNOB[i].max : v); } } l = e + 1; }
  const clap_host_params_t *hp = x->host->get_extension(x->host, CLAP_EXT_PARAMS); if (hp) hp->rescan(x->host, CLAP_PARAM_RESCAN_VALUES); return true; }
static const clap_plugin_state_t STATE = {st_save, st_load};
static double view_knob(void *plug, int i) { return to_norm(i, atomic_load(&((Plug *)plug)->want[i])); }
static void view_flush(void *plug) { Plug *x = plug; const clap_host_params_t *hp = x->host->get_extension(x->host, CLAP_EXT_PARAMS); if (hp) hp->request_flush(x->host); }
#ifdef VIEW
static bool g_api(const clap_plugin_t *p, const char *api, bool floating) { (void)p; return !floating && !strcmp(api, VIEW); }
static bool g_pref(const clap_plugin_t *p, const char **api, bool *floating) { (void)p; *api = VIEW; *floating = false; return true; }
static bool g_create(const clap_plugin_t *p, const char *api, bool floating) { return g_api(p, api, floating); }
static void g_destroy(const clap_plugin_t *p) { SELF; view_close(&x->view); }
static bool g_scale(const clap_plugin_t *p, double k) { (void)p; (void)k; return false; }
static bool g_size(const clap_plugin_t *p, uint32_t *w, uint32_t *h) { (void)p; *w = UI_W; *h = UI_H; return true; }
static bool g_no(const clap_plugin_t *p) { (void)p; return false; }
static bool g_hints(const clap_plugin_t *p, clap_gui_resize_hints_t *h) { (void)p; (void)h; return false; }
static bool g_set(const clap_plugin_t *p, uint32_t w, uint32_t h) { (void)p; return w == UI_W && h == UI_H; }
static bool g_parent(const clap_plugin_t *p, const clap_window_t *w) { SELF; return view_open(&x->view, w->x11, KNOBS, view_knob, view_flush, x); }
static bool g_trans(const clap_plugin_t *p, const clap_window_t *w) { (void)p; (void)w; return false; }
static void g_title(const clap_plugin_t *p, const char *t) { (void)p; (void)t; }
static bool g_yes(const clap_plugin_t *p) { (void)p; return true; }
static const clap_plugin_gui_t GUI = {g_api, g_pref, g_create, g_destroy, g_scale, g_size, g_no, g_hints, g_size, g_set, g_parent, g_trans, g_title, g_yes, g_yes};
#endif
static uint32_t tail(const clap_plugin_t *p) { SELF; return (uint32_t)(3 * x->sr); }
static const clap_plugin_tail_t TAIL = {tail};
static const void *ext(const clap_plugin_t *p, const char *id) { (void)p; if (!strcmp(id, CLAP_EXT_AUDIO_PORTS)) return &AUDIO; if (!strcmp(id, CLAP_EXT_NOTE_PORTS)) return &NOTES; if (!strcmp(id, CLAP_EXT_PARAMS)) return &PARAMS; if (!strcmp(id, CLAP_EXT_STATE)) return &STATE; if (!strcmp(id, CLAP_EXT_TAIL)) return &TAIL;
#ifdef VIEW
  if (!strcmp(id, CLAP_EXT_GUI)) return &GUI;
#endif
  return NULL; }

static uint32_t f_count(const clap_plugin_factory_t *f) { (void)f; return 1; }
static const clap_plugin_descriptor_t *f_desc(const clap_plugin_factory_t *f, uint32_t i) { (void)f; return i ? NULL : &DESC; }
static const clap_plugin_t *f_make(const clap_plugin_factory_t *f, const clap_host_t *h, const char *id) { (void)f; if (strcmp(id, DESC.id)) return NULL; Plug *x = calloc(1, sizeof *x); if (!x) return NULL; x->host = h; x->sr = 48000; for (int i = 0; i < KNOBS; i++) atomic_store(&x->want[i], KNOB[i].def); x->p = (clap_plugin_t){&DESC, x, init, destroy, activate, deactivate, start, stop, reset, process, ext, on_main}; return &x->p; }
static const clap_plugin_factory_t FACTORY = {f_count, f_desc, f_make};
bool probe_init(const char *path) { (void)path; static bool made; if (!made) synth_tables(); made = true; return true; }
void probe_deinit(void) {}
const void *probe_factory(const char *id) { return strcmp(id, CLAP_PLUGIN_FACTORY_ID) ? NULL : &FACTORY; }
