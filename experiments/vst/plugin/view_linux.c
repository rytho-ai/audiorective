#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <clap/clap.h>
#include "view.h"
extern char **environ;

static bool put(View *v, const void *data, size_t n) { const char *p = data; while (n) { ssize_t k = send(v->fd, p, n, MSG_NOSIGNAL); if (k < 0 && errno == EINTR) continue; if (k <= 0) return false; p += k; n -= (size_t)k; } return true; }
static void heard(View *v, const char *line) {
  Ask a = {line[0], 0, 0}; if (!strchr("bpeqno", a.type) || sscanf(line + 1, "%d %lf", &a.i, &a.v) < 1) return;
  unsigned w = atomic_load_explicit(&v->ask_w, memory_order_relaxed);
  if (w - atomic_load_explicit(&v->ask_r, memory_order_acquire) >= RING) return;
  v->ask[w % RING] = a; atomic_store_explicit(&v->ask_w, w + 1, memory_order_release);
  v->flush(v->plug); /* in case no audio is running */
}
static void *run(void *arg) {
  View *v = arg; char out[RING * 32 + 2048]; size_t have = 0, room = 8192; char *in = malloc(room); unsigned seen = 0; bool ready = false; double last[64]; uint64_t was[2] = {~0ull, ~0ull}; float level = -1;
  for (int i = 0; i < 64; i++) last[i] = -1;
  while (in && !atomic_load(&v->stop)) {
    struct pollfd p = {v->fd, POLLIN, 0};
    int got = poll(&p, 1, 33);
    if (got > 0) {
      if (room - have < 4096) { if (room > 1 << 23) break; char *g = realloc(in, room *= 2); if (!g) break; in = g; } /* a sound arrives as one long line */
      ssize_t n = recv(v->fd, in + have, room - 1 - have, 0); if (n <= 0) break;
      char *l = in, *from = in + have, *e; have += (size_t)n; in[have] = 0; bool lines = false;
      while ((e = strchr(from, '\n'))) { *e = 0; if (*l == 'r') ready = true; else if (*l == 's' && l[1] == ' ') { if (v->sound) v->sound(v->plug, l + 2); } else heard(v, l); from = l = e + 1; lines = true; }
      have -= (size_t)(l - in); memmove(in, l, have + 1); if (!lines) continue;
    }
    if (!ready) continue;
    int n = snprintf(out, sizeof out, "{"); bool any = false;
    bool moved = false; for (int i = 0; i < v->knobs && i < 64; i++) { double k = v->knob(v->plug, i); if (k != last[i]) { last[i] = k; moved = true; } }
    if (moved) { n += snprintf(out + n, sizeof out - (size_t)n, "\"p\":["); for (int i = 0; i < v->knobs && i < 64; i++) n += snprintf(out + n, sizeof out - (size_t)n, "%s%.5f", i ? "," : "", last[i]); n += snprintf(out + n, sizeof out - (size_t)n, "]"); any = true; }
    uint64_t on[2] = {atomic_load(&v->notes[0]), atomic_load(&v->notes[1])};
    if (on[0] != was[0] || on[1] != was[1]) { was[0] = on[0]; was[1] = on[1]; n += snprintf(out + n, sizeof out - (size_t)n, "%s\"n\":[", any ? "," : ""); bool c = false; for (int i = 0; i < 128; i++) if (on[i >> 6] >> (i & 63) & 1) { n += snprintf(out + n, sizeof out - (size_t)n, "%s%d", c ? "," : "", i); c = true; } n += snprintf(out + n, sizeof out - (size_t)n, "]"); any = true; }
    unsigned r = atomic_load_explicit(&v->rep_r, memory_order_relaxed), w = atomic_load_explicit(&v->rep_w, memory_order_acquire);
    if (r != w) { n += snprintf(out + n, sizeof out - (size_t)n, "%s\"g\":[", any ? "," : ""); for (bool c = false; r != w; r++, c = true) n += snprintf(out + n, sizeof out - (size_t)n, "%s[%d,%.4f]", c ? "," : "", v->rep[r % RING].i, v->rep[r % RING].v); atomic_store_explicit(&v->rep_r, r, memory_order_release); n += snprintf(out + n, sizeof out - (size_t)n, "]"); any = true; }
    float l = atomic_exchange(&v->peak, 0.0f); if (l != level) { level = l; n += snprintf(out + n, sizeof out - (size_t)n, "%s\"l\":%.4f", any ? "," : "", l); any = true; }
    n += snprintf(out + n, sizeof out - (size_t)n, "}\n");
    if (any && !put(v, out, (size_t)n)) break;
    if (v->tell && (n = v->tell(v->plug, &seen, out, sizeof out)) > 0 && !put(v, out, (size_t)n)) break;
    size_t big = 0; char *b = v->bulk ? v->bulk(v->plug, &big) : NULL; const bool sent = !b || put(v, b, big); free(b); if (!sent) break;
    if (got > 0) usleep(16000); /* a dragging hand sends often; the picture still needs no more than this */
  }
  free(in); atomic_store(&v->open, false); return NULL;
}
bool view_open(View *v, unsigned long parent, int knobs, double (*knob)(void *, int), void (*flush)(void *), void (*sound)(void *, char *), int (*tell)(void *, unsigned *, char *, size_t), char *(*bulk)(void *, size_t *), void *plug) {
  view_close(v);
  Dl_info me; char exe[4096]; if (!dladdr((void *)view_open, &me) || !me.dli_fname) return false;
  snprintf(exe, sizeof exe - 32, "%s", me.dli_fname); char *cut = strrchr(exe, '/'); if (!cut) return false; strcpy(cut + 1, "mochi-webview");
  if (access(exe, X_OK)) return false;
  int s[2]; if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, s)) return false;
  posix_spawn_file_actions_t f; posix_spawn_file_actions_init(&f); posix_spawn_file_actions_adddup2(&f, s[1], 0); posix_spawn_file_actions_adddup2(&f, s[1], 1);
  int n = 0; while (environ[n]) n++; char **env = malloc(sizeof *env * (size_t)(n + 3)); if (!env) { close(s[0]); close(s[1]); return false; } int m = 0;
  for (int i = 0; i < n; i++) if (strncmp(environ[i], "GDK_BACKEND=", 12) && strncmp(environ[i], "LD_LIBRARY_PATH=", 16)) env[m++] = environ[i];
  env[m++] = "GDK_BACKEND=x11"; env[m++] = "WEBKIT_DISABLE_DMABUF_RENDERER=1"; env[m] = NULL;
  char *argv[] = {exe, NULL}; pid_t pid; int bad = posix_spawn(&pid, exe, &f, NULL, argv, env); posix_spawn_file_actions_destroy(&f); free(env); close(s[1]);
  if (bad) { close(s[0]); return false; }
  v->fd = s[0]; v->pid = pid; v->knobs = knobs; v->knob = knob; v->flush = flush; v->sound = sound; v->tell = tell; v->bulk = bulk; v->plug = plug; atomic_store(&v->stop, false); atomic_store(&v->rep_r, atomic_load(&v->rep_w));
  char head[128]; int k = snprintf(head, sizeof head, "%lu %d %d %zu\n", parent, UI_W, UI_H, sizeof UI_HTML);
  pthread_t *t = malloc(sizeof *t); v->thread = t; atomic_store(&v->open, true);
  if (!t || !put(v, head, (size_t)k) || !put(v, UI_HTML, sizeof UI_HTML) || pthread_create(t, NULL, run, v)) { free(t); v->thread = NULL; view_close(v); return false; }
  return true;
}
void view_close(View *v) {
  if (!v->pid) return;
  atomic_store(&v->stop, true); atomic_store(&v->open, false); shutdown(v->fd, SHUT_RDWR);
  if (v->thread) { pthread_join(*(pthread_t *)v->thread, NULL); free(v->thread); v->thread = NULL; }
  close(v->fd);
  for (int i = 0; i < 50; i++) { if (waitpid(v->pid, NULL, WNOHANG) == v->pid) { v->pid = 0; return; } usleep(10000); } /* it leaves when the line closes */
  kill(v->pid, SIGKILL); waitpid(v->pid, NULL, 0); v->pid = 0;
}
