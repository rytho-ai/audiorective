/* Keep the C11 atomics on the C side of the WebView2 interface. */
#include <clap/clap.h>
#include "view_messages.h"
#include "webview_windows.h"

typedef struct {
  View *view;
  Messages messages;
  void *browser;
} Editor;

bool editor_receive(void *context, char *line) {
  Editor *e = context;
  /* Wait for the page to consume the first state update before declaring it ready. */
  if (!strcmp(line, "initialized")) return e->messages.ready;
  receive_line(&e->messages, e->view, line);
  return false;
}

void editor_tick(void *context) {
  Editor *e = context;
  if (!e->messages.ready) return;
  View *v = e->view;
  Text t = changes(&e->messages, v);
  if (t.n) browser_send(e->browser, t.at, t.n);
  size_t size = 0;
  char *news = v->host->news(v->plug, e->messages.seen, &size);
  if (news) { browser_send(e->browser, news, size); free(news); }
}

bool view_open(View *v, uintptr_t parent, int knobs, const ViewHost *host, void *plug) {
  view_close(v);
  Editor *e = calloc(1, sizeof *e);
  if (!e) return false;
  e->view = v;
  v->host = host; v->plug = plug; v->knobs = knobs;
  v->hand = calloc((size_t)knobs + 1, 1);
  if (v->hand && messages_init(&e->messages, v))
    e->browser = browser_open(parent, UI_W, UI_H, UI_HTML, sizeof UI_HTML, e);
  if (!e->browser) {
    messages_free(&e->messages); free(e); free(v->hand); v->hand = NULL;
    return false;
  }
  v->thread = e;
  atomic_store(&v->said_r, atomic_load(&v->said_w));
  atomic_store(&v->open, true);
  return true;
}

void view_close(View *v) {
  Editor *e = v->thread;
  if (!e) return;
  v->thread = NULL;
  browser_close(e->browser);
  atomic_store(&v->open, false);
  release_held(v);
  messages_free(&e->messages);
  free(v->hand); v->hand = NULL;
  free(e);
}

bool view_visible(View *v, bool visible) {
  Editor *e = v->thread;
  return e && browser_visible(e->browser, visible);
}
