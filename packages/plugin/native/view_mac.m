/* The host owns the parent NSView. Only Cocoa's main thread touches the page. */
#import <WebKit/WebKit.h>
#include <clap/clap.h>
#include "view_messages.h"

@interface AR_EDITOR : NSObject <WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate> {
@public
  View *view;
  Messages messages;
  WKWebView *page;
  NSTimer *timer;
  BOOL busy;
}
@end

@implementation AR_EDITOR
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
  if (!view || !message.frameInfo.mainFrame || ![message.body isKindOfClass:NSString.class]) return;
  NSString *text = message.body;
  if (!text.length || text.length > (1u << 26)) return;
  char *line = strdup(text.UTF8String);
  if (line) { receive_line(&messages, view, line); free(line); }
}

- (void)tick:(NSTimer *)sender {
  if (!view || !messages.ready || busy) return;
  Text t = changes(&messages, view);
  size_t size = 0;
  char *news = view->host->news(view->plug, messages.seen, &size);
  if (!t.n && !news) return;
  NSMutableArray *lines = [NSMutableArray array];
  if (t.n) [lines addObject:[[NSString alloc] initWithBytes:t.at length:t.n encoding:NSUTF8StringEncoding]];
  if (news) {
    [lines addObject:[[NSString alloc] initWithBytesNoCopy:news length:size encoding:NSUTF8StringEncoding freeWhenDone:YES]];
  }
  busy = YES;
  __weak AR_EDITOR *weakSelf = self;
  [page callAsyncJavaScript:@"for (const line of lines) window.fromPlugin(JSON.parse(line))"
                  arguments:@{@"lines": lines} inFrame:nil inContentWorld:WKContentWorld.pageWorld
          completionHandler:^(id result, NSError *error) {
    AR_EDITOR *editor = weakSelf;
    if (editor) editor->busy = NO;
  }];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  // The bridge belongs only to the bundled HTML, never a link or a child frame.
  BOOL local = action.targetFrame.mainFrame && action.navigationType == WKNavigationTypeOther &&
               [action.request.URL.absoluteString isEqualToString:@"about:blank"];
  decide(local ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)params
 initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))complete {
  if (!view || !frame.mainFrame || !webView.window) { complete(nil); return; }
  NSOpenPanel *panel = NSOpenPanel.openPanel;
  panel.allowsMultipleSelection = params.allowsMultipleSelection;
  [panel beginSheetModalForWindow:webView.window completionHandler:^(NSModalResponse result) {
    complete(result == NSModalResponseOK ? panel.URLs : nil);
  }];
}
@end

bool view_open(View *v, uintptr_t parent, int knobs, const ViewHost *host, void *plug) {
  if (!parent || !NSThread.isMainThread) return false;
  view_close(v);
  NSView *container = (__bridge NSView *)(void *)parent;
  AR_EDITOR *editor = [AR_EDITOR new];
  v->host = host; v->plug = plug; v->knobs = knobs;
  v->hand = calloc((size_t)knobs + 1, 1);
  if (!v->hand || !messages_init(&editor->messages, v)) {
    free(v->hand); v->hand = NULL; messages_free(&editor->messages); return false;
  }
  editor->view = v;
  v->thread = (__bridge_retained void *)editor;
  atomic_store(&v->said_r, atomic_load(&v->said_w));
  atomic_store(&v->open, true);
  WKWebViewConfiguration *config = [WKWebViewConfiguration new];
  config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [config.userContentController addScriptMessageHandler:editor name:@"plugin"];
  WKWebView *page = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, UI_W, UI_H) configuration:config];
  editor->page = page;
  page.navigationDelegate = editor;
  page.UIDelegate = editor;
  [container addSubview:page];
  NSString *html = [[NSString alloc] initWithBytes:UI_HTML length:sizeof UI_HTML encoding:NSUTF8StringEncoding];
  [page loadHTMLString:html baseURL:nil];
  editor->timer = [NSTimer timerWithTimeInterval:1.0/30 target:editor selector:@selector(tick:) userInfo:nil repeats:YES];
  [NSRunLoop.mainRunLoop addTimer:editor->timer forMode:NSRunLoopCommonModes];
  return true;
}

void view_close(View *v) {
  if (!v->thread) return;
  AR_EDITOR *editor = (__bridge_transfer AR_EDITOR *)v->thread;
  v->thread = NULL;
  editor->view = NULL;
  [editor->timer invalidate];
  [editor->page.configuration.userContentController removeScriptMessageHandlerForName:@"plugin"];
  [editor->page stopLoading];
  [editor->page removeFromSuperview];
  atomic_store(&v->open, false);
  release_held(v);
  messages_free(&editor->messages);
  free(v->hand); v->hand = NULL;
}
