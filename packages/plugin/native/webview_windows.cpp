// WebView2 runs on the host's window thread. Never call COM from process().
#include <windows.h>
#include <shlobj.h>
#include <wrl.h>
#include <WebView2.h>
#include <memory>
#include <string>
#include "webview_windows.h"

namespace {
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

std::wstring wide(const char *bytes, int size) {
  std::wstring text(MultiByteToWideChar(CP_UTF8, 0, bytes, size, nullptr, 0), 0);
  MultiByteToWideChar(CP_UTF8, 0, bytes, size, text.data(), (int)text.size());
  return text;
}

struct Browser : std::enable_shared_from_this<Browser> {
  HWND window = nullptr;
  void *context = nullptr;
  ComPtr<ICoreWebView2Controller> controller;
  ComPtr<ICoreWebView2> page;
  std::wstring html;
  bool ready = false;

  HRESULT result(HRESULT status) {
    if (FAILED(status) && window) {
      wchar_t message[128];
      swprintf_s(message, L"WebView2 failed (0x%08X). Check the Microsoft Edge WebView2 Runtime.", (unsigned)status);
      SetWindowTextW(window, message);
    }
    return status;
  }

  HRESULT attach(ICoreWebView2Controller *created) {
    controller = created;
    RECT bounds{};
    GetClientRect(window, &bounds);
    controller->put_Bounds(bounds);
    controller->put_IsVisible((GetWindowLongW(window, GWL_STYLE) & WS_VISIBLE) != 0);
    HRESULT hr = controller->get_CoreWebView2(&page);
    if (FAILED(hr)) return result(hr);
    EventRegistrationToken token{};
    // NavigateToString gives the bundled document an about:blank origin.
    hr = page->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
      [](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) {
        LPWSTR uri = nullptr;
        args->get_Uri(&uri);
        args->put_Cancel(!uri || wcscmp(uri, L"about:blank") != 0);
        CoTaskMemFree(uri);
        return S_OK;
      }).Get(), &token);
    if (FAILED(hr)) return result(hr);
    hr = page->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
      [](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) {
        return args->put_Handled(TRUE);
      }).Get(), &token);
    if (FAILED(hr)) return result(hr);
    hr = page->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
      [weak = weak_from_this()](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) {
        auto self = weak.lock();
        if (!self || !self->context) return S_OK;
        LPWSTR source = nullptr, line = nullptr;
        args->get_Source(&source);
        if (source && !wcscmp(source, L"about:blank") && SUCCEEDED(args->TryGetWebMessageAsString(&line))) {
          int n = WideCharToMultiByte(CP_UTF8, 0, line, -1, nullptr, 0, nullptr, nullptr);
          std::string bytes(n, 0);
          WideCharToMultiByte(CP_UTF8, 0, line, -1, bytes.data(), n, nullptr, nullptr);
          if (n > 1 && editor_receive(self->context, bytes.data()) && !self->ready) {
            self->ready = true;
            SetWindowTextW(self->window, L"Audiorective");
          }
        }
        CoTaskMemFree(source);
        CoTaskMemFree(line);
        return S_OK;
      }).Get(), &token);
    if (FAILED(hr)) return result(hr);
    hr = page->NavigateToString(html.c_str());
    html.clear();
    return result(hr);
  }

  HRESULT start(const wchar_t *profile) {
    return CreateCoreWebView2EnvironmentWithOptions(nullptr, profile, nullptr,
      Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
        [weak = weak_from_this()](HRESULT status, ICoreWebView2Environment *env) {
          auto self = weak.lock();
          if (!self || !self->context) return S_OK;
          if (FAILED(status)) return self->result(status);
          return self->result(env->CreateCoreWebView2Controller(self->window,
            Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
              [weak](HRESULT hr, ICoreWebView2Controller *controller) {
                auto live = weak.lock();
                if (!live || !live->context) {
                  if (controller) controller->Close();
                  return S_OK;
                }
                return FAILED(hr) ? live->result(hr) : live->attach(controller);
              }).Get()));
        }).Get());
  }
};

using Handle = std::shared_ptr<Browser>;
void CALLBACK tick(HWND window, UINT, UINT_PTR, DWORD) {
  auto browser = static_cast<Browser *>(GetPropW(window, L"AudiorectiveBrowser"));
  if (browser && browser->context) editor_tick(browser->context);
}
}

void browser_send(void *browser, const char *json, size_t size) {
  auto &b = *static_cast<Handle *>(browser);
  if (b->page) b->page->PostWebMessageAsJson(wide(json, (int)size).c_str());
}

void browser_close(void *browser) {
  auto handle = static_cast<Handle *>(browser);
  auto &b = *handle;
  b->context = nullptr;
  if (GetPropW(b->window, L"AudiorectiveBrowser") == b.get()) {
    KillTimer(b->window, 1);
    RemovePropW(b->window, L"AudiorectiveBrowser");
    if (b->controller) b->controller->Close();
    DestroyWindow(b->window);
  } else if (b->controller) b->controller->Close();
  delete handle;
  CoUninitialize();
}

void *browser_open(uintptr_t parent, int width, int height, const unsigned char *html, size_t size, void *context) {
  HWND host = reinterpret_cast<HWND>(parent);
  if (!IsWindow(host) || FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return nullptr;
  // A host can unload the DLL while WebView2 still owns pending completion callbacks.
  HMODULE module;
  PWSTR local = nullptr;
  if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
      reinterpret_cast<LPCWSTR>(&tick), &module) ||
      FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) {
    CoUninitialize();
    return nullptr;
  }
  auto profile = std::wstring(local) + L"\\Audiorective\\WebView2";
  CoTaskMemFree(local);
  auto handle = new Handle(std::make_shared<Browser>());
  auto &b = *handle;
  b->context = context;
  b->html = wide(reinterpret_cast<const char *>(html), (int)size);
  b->window = CreateWindowExW(0, L"STATIC", L"Loading Audiorective...", WS_CHILD | WS_CLIPCHILDREN,
                              0, 0, width, height, host, nullptr, module, nullptr);
  if (!b->window || !SetPropW(b->window, L"AudiorectiveBrowser", b.get())) {
    if (b->window) DestroyWindow(b->window);
    browser_close(handle);
    return nullptr;
  }
  if (!SetTimer(b->window, 1, 33, tick) || FAILED(b->start(profile.c_str()))) {
    browser_close(handle);
    return nullptr;
  }
  return handle;
}

bool browser_visible(void *browser, bool visible) {
  auto &b = *static_cast<Handle *>(browser);
  if (GetPropW(b->window, L"AudiorectiveBrowser") != b.get()) return false;
  ShowWindow(b->window, visible ? SW_SHOWNA : SW_HIDE);
  return !b->controller || SUCCEEDED(b->controller->put_IsVisible(visible));
}
