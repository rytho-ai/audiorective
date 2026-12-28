// Standalone Win32 host exercising the shipped CLAP file, including the actual page.
#include <windows.h>
#include <clap/clap.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>

#define CHECK(x) do { if (!(x)) { fprintf(stderr, "Failed at line %d: %s\n", __LINE__, #x); exit(1); } } while (0)
static void noop(const clap_host_t *) {}
static const void *extension(const clap_host_t *, const char *) { return nullptr; }
static const clap_host_t host = {CLAP_VERSION_INIT, nullptr, "Windows smoke test", "Rytho", "", "1", extension, noop, noop, noop};

static void pump(int ms) {
  auto end = GetTickCount64() + ms;
  do {
    MSG message;
    while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&message);
      DispatchMessageW(&message);
    }
    Sleep(5);
  } while (GetTickCount64() < end);
}

static void render(const clap_plugin_t *p) {
  auto params = static_cast<const clap_plugin_params_t *>(p->get_extension(p, CLAP_EXT_PARAMS));
  CHECK(params && params->count(p) >= 2);
  clap_param_info_t info{};
  CHECK(params->get_info(p, 1, &info));
  clap_event_param_value_t change{};
  change.header = {sizeof change, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_VALUE, 0};
  change.param_id = info.id;
  change.note_id = change.port_index = change.channel = change.key = -1;
  change.value = info.default_value < 0.5 ? 0.75 : 0.25;
  clap_input_events_t events = {&change,
    [](const clap_input_events_t *e) -> uint32_t { return e->ctx ? 1 : 0; },
    [](const clap_input_events_t *e, uint32_t) -> const clap_event_header_t * { return static_cast<const clap_event_header_t *>(e->ctx); }};
  clap_output_events_t output = {nullptr, [](const clap_output_events_t *, const clap_event_header_t *) { return true; }};
  params->flush(p, &events, &output);
  double actual;
  CHECK(params->get_value(p, info.id, &actual) && fabs(actual - change.value) < 0.0001);
  CHECK(p->activate(p, 48000, 128, 128) && p->start_processing(p));
  clap_event_note_t note{};
  note.header = {sizeof note, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_NOTE_ON, 0};
  note.note_id = -1;
  note.key = 60;
  note.velocity = 0.85;
  float left[128]{}, right[128]{}, *channels[] = {left, right};
  clap_audio_buffer_t stereo = {channels, nullptr, 2, 0, 0};
  clap_process_t block{};
  block.frames_count = 128;
  block.audio_outputs = &stereo;
  block.audio_outputs_count = 1;
  block.in_events = &events;
  block.out_events = &output;
  double peaks[2]{};
  for (int i = 0; i < 240; i++) {
    block.steady_time = i * 128;
    if (i == 180) note.header.type = CLAP_EVENT_NOTE_OFF;
    events.ctx = i == 0 || i == 180 ? &note : nullptr;
    CHECK(p->process(p, &block) != CLAP_PROCESS_ERROR);
    for (int c = 0; c < 2; c++) for (int j = 0; j < 128; j++) {
      CHECK(std::isfinite(channels[c][j]));
      peaks[c] = fmax(peaks[c], fabs(channels[c][j]));
    }
    if (i % 20 == 0) pump(35);
  }
  printf("Parameter %s = %g, stereo peaks %g / %g\n", info.name, actual, peaks[0], peaks[1]);
  CHECK(peaks[0] > 0.00001 && peaks[1] > 0.00001);
  p->stop_processing(p);
  p->deactivate(p);
}

int main(int argc, char **argv) {
  CHECK(argc == 2);
  CHECK(SUCCEEDED(OleInitialize(nullptr)));
  HMODULE dll = LoadLibraryA(argv[1]);
  CHECK(dll);
  auto entry = reinterpret_cast<const clap_plugin_entry_t *>(GetProcAddress(dll, "clap_entry"));
  CHECK(entry && entry->init(argv[1]));
  auto factory = static_cast<const clap_plugin_factory_t *>(entry->get_factory(CLAP_PLUGIN_FACTORY_ID));
  CHECK(factory && factory->get_plugin_count(factory) == 1);
  auto desc = factory->get_plugin_descriptor(factory, 0);
  auto p = factory->create_plugin(factory, &host, desc->id);
  CHECK(p && p->init(p));
  auto gui = static_cast<const clap_plugin_gui_t *>(p->get_extension(p, CLAP_EXT_GUI));
  CHECK(gui && gui->is_api_supported(p, CLAP_WINDOW_API_WIN32, false));
  clap_window_t parent{};
  parent.api = CLAP_WINDOW_API_WIN32;
  HWND window = CreateWindowExW(0, L"STATIC", L"Test", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
    0, 0, 1200, 900, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  parent.win32 = window;
  for (int i = 0; i < 3; i++) {
    CHECK(gui->create(p, parent.api, false) && gui->set_parent(p, &parent) && gui->show(p));
    if (i) {
      auto deadline = GetTickCount64() + 30000;
      while (!FindWindowExW(window, nullptr, L"STATIC", L"Audiorective") && GetTickCount64() < deadline) pump(30);
      CHECK(FindWindowExW(window, nullptr, L"STATIC", L"Audiorective"));
      printf("%s editor ready, pass %d\n", desc->name, i);
      if (i == 1) render(p);
    }
    CHECK(gui->hide(p));
    gui->destroy(p); // first pass intentionally closes during async startup
    CHECK(!FindWindowExW(window, nullptr, L"STATIC", nullptr));
  }
  DestroyWindow(window);
  p->destroy(p);
  entry->deinit();
  FreeLibrary(dll);
  pump(200);
  OleUninitialize();
}
