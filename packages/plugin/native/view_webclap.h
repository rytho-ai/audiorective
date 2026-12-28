/* A WebCLAP editor exchanges byte messages with the host. Each open window owns
   its own change tracker. Only receive() serializes replies, never process(). */
#pragma once
#include "view_messages.h"

void view_close(View *v) {
  Messages *m = v->thread;
  if (!m) return;
  atomic_store(&v->open, false);
  release_held(v);
  messages_free(m);
  free(m); v->thread = NULL;
  free(v->hand); v->hand = NULL;
}

bool view_open(View *v, uintptr_t parent, int knobs, const ViewHost *host, void *plug) {
  (void)parent;
  view_close(v);
  v->knobs = knobs; v->host = host; v->plug = plug;
  Messages *m = calloc(1, sizeof *m);
  if (!m) return false;
  v->thread = m;
  v->hand = calloc((size_t)knobs + 1, 1);
  if (!v->hand || !messages_init(m, v)) { view_close(v); return false; }
  atomic_store(&v->said_r, atomic_load(&v->said_w));
  atomic_store(&v->open, true);
  return true;
}

static int32_t web_uri(const clap_plugin_t *p, char *uri, uint32_t cap) {
  (void)p;
  if (cap) snprintf(uri, cap, "file:///ui/index.html");
  return sizeof "file:///ui/index.html";
}

/* The host serves the resources from the .wclap directory. */
static bool web_resource(const clap_plugin_t *p, const char *path, char *mime, uint32_t cap, const clap_ostream_t *stream) {
  (void)p; (void)path; (void)mime; (void)cap; (void)stream;
  return false;
}
static bool web_receive(const clap_plugin_t *p, const void *bytes, uint32_t size) {
  SELF;
  View *v = &x->view;
  Messages *m = v->thread;
  if (!m || !bytes || !size || size == UINT32_MAX) return false;
  const clap_host_webview_t *web = x->host->get_extension(x->host, CLAP_EXT_WEBVIEW);
  if (!web) return false;
  if (size != 1 || *(const char *)bytes != '?') {
    char *line = malloc(size + 1);
    if (!line) return false;
    memcpy(line, bytes, size); line[size] = 0;
    receive_line(m, v, line);
    free(line);
    if (!m->ready || size != 1) return true;
  }
  if (!m->ready) return false;
  Text t = changes(m, v);
  if (t.n) web->send(x->host, t.at, t.n);
  size_t len = 0;
  char *news = v->host->news(x, m->seen, &len);
  if (news) { web->send(x->host, news, len); free(news); }
  return true;
}
static const clap_plugin_webview_t WEBVIEW = {web_uri, web_resource, web_receive};
