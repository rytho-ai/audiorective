// Standalone Win32 host exercising the shipped binaries, including the actual pages.
#define NOMINMAX
#include <windows.h>
#include <clap/clap.h>
#include <pluginterfaces/vst/ivstcomponent.h>
#include <pluginterfaces/vst/ivstaudioprocessor.h>
#include <pluginterfaces/vst/ivsteditcontroller.h>
#include <pluginterfaces/gui/iplugview.h>
#include <cstring>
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

// No host notes in this pass. Only a pointer press in the embedded page can start a voice.
static void waitForDriver(const char *signal) {
  auto deadline = GetTickCount64() + 30000;
  while (GetFileAttributesA(signal) == INVALID_FILE_ATTRIBUTES && GetTickCount64() < deadline) pump(20);
  if (GetFileAttributesA(signal) == INVALID_FILE_ATTRIBUTES) {
    fprintf(stderr, "Timed out waiting for %s\n", signal);
    exit(1);
  }
  pump(100);
}

template<class Process>
static void playFromPage(Process process) {
  FILE *audio = fopen("audio.f32", "wb");
  CHECK(audio);
  float left[128], right[128], *channels[] = {left, right};
  auto renderBlocks = [&](int count, bool silent) {
    double peaks[2]{};
    for (int i = 0; i < count; ++i) {
      memset(left, 0, sizeof left);
      memset(right, 0, sizeof right);
      process(channels);
      float samples[256];
      for (int c = 0; c < 2; ++c) for (int j = 0; j < 128; ++j) {
        float sample = channels[c][j];
        CHECK(std::isfinite(sample));
        samples[2*j+c] = sample;
        peaks[c] = fmax(peaks[c], fabs(sample));
      }
      CHECK(fwrite(samples, sizeof(float), 256, audio) == 256);
      if (i % 16 == 0) pump(10);
    }
    printf("Page playback peaks: %g / %g\n", peaks[0], peaks[1]);
    if (silent) CHECK(peaks[0] < 0.00001 && peaks[1] < 0.00001);
    else CHECK(peaks[0] > 0.001 && peaks[1] > 0.001);
  };
  renderBlocks(36, true);
  FILE *ready = fopen("ready", "w");
  CHECK(ready);
  fclose(ready);
  waitForDriver("pressed");
  renderBlocks(375, false);
  waitForDriver("released");
  renderBlocks(375, false);
  waitForDriver("unlit");
  fclose(audio);
}

static void playVst(Steinberg::Vst::IComponent *component) {
  using namespace Steinberg;
  using namespace Steinberg::Vst;
  IAudioProcessor *processor = nullptr;
  CHECK(component->queryInterface(IAudioProcessor_iid, (void **)&processor) == kResultOk);
  ProcessSetup setup{kRealtime, kSample32, 128, 48000};
  CHECK(processor->setupProcessing(setup) == kResultOk);
  CHECK(component->activateBus(kAudio, kOutput, 0, true) == kResultOk);
  CHECK(component->setActive(true) == kResultOk);
  CHECK(processor->setProcessing(true) == kResultOk);
  playFromPage([&](float **channels) {
    AudioBusBuffers stereo;
    stereo.numChannels = 2;
    stereo.channelBuffers32 = channels;
    ProcessData block;
    block.numSamples = 128;
    block.numOutputs = 1;
    block.outputs = &stereo;
    CHECK(processor->process(block) == kResultOk);
  });
  processor->setProcessing(false);
  component->setActive(false);
  processor->release();
}

static void playClap(const clap_plugin_t *p) {
  CHECK(p->activate(p, 48000, 128, 128) && p->start_processing(p));
  clap_input_events_t empty = {nullptr,
    [](const clap_input_events_t *) -> uint32_t { return 0; },
    [](const clap_input_events_t *, uint32_t) -> const clap_event_header_t * { return nullptr; }};
  clap_output_events_t output = {nullptr, [](const clap_output_events_t *, const clap_event_header_t *) { return true; }};
  clap_process_t block{};
  block.frames_count = 128;
  block.audio_outputs_count = 1;
  block.in_events = &empty;
  block.out_events = &output;
  playFromPage([&](float **channels) {
    clap_audio_buffer_t stereo = {channels, nullptr, 2, 0, 0};
    block.audio_outputs = &stereo;
    CHECK(p->process(p, &block) != CLAP_PROCESS_ERROR);
    block.steady_time += 128;
  });
  p->stop_processing(p);
  p->deactivate(p);
}

static void waitForEditor(HWND window) {
  auto deadline = GetTickCount64() + 30000;
  while (!FindWindowExW(window, nullptr, L"STATIC", L"Audiorective") && GetTickCount64() < deadline) pump(30);
  HWND editor = FindWindowExW(window, nullptr, L"STATIC", L"Audiorective");
  if (!editor) {
    wchar_t text[256]{};
    GetWindowTextW(FindWindowExW(window, nullptr, L"STATIC", nullptr), text, 256);
    fprintf(stderr, "Last editor status: %ls\n", text);
  }
  CHECK(editor && IsWindowVisible(editor));
}

static void vst3(HMODULE dll, HWND window) {
  using namespace Steinberg;
  auto init = reinterpret_cast<bool (*)()>(GetProcAddress(dll, "InitDll"));
  auto exitDll = reinterpret_cast<bool (*)()>(GetProcAddress(dll, "ExitDll"));
  auto getFactory = reinterpret_cast<IPluginFactory *(PLUGIN_API *)()>(GetProcAddress(dll, "GetPluginFactory"));
  CHECK(init && exitDll && getFactory && init());
  auto factory = getFactory();
  PClassInfo info{};
  CHECK(factory && factory->getClassInfo(0, &info) == kResultOk);
  Vst::IComponent *component = nullptr;
  CHECK(factory->createInstance(info.cid, Vst::IComponent_iid, (void **)&component) == kResultOk);
  CHECK(component->initialize(nullptr) == kResultOk);
  Vst::IEditController *controller = nullptr;
  CHECK(component->queryInterface(Vst::IEditController_iid, (void **)&controller) == kResultOk);
  for (int i = 1; i <= 2; i++) {
    auto view = controller->createView(Vst::ViewType::kEditor);
    CHECK(view && view->isPlatformTypeSupported(kPlatformTypeHWND) == kResultOk);
    CHECK(view->attached(window, kPlatformTypeHWND) == kResultOk);
    waitForEditor(window);
    printf("%s VST3 editor ready, pass %d\n", info.name, i);
    if (i == 2) playVst(component);
    CHECK(view->removed() == kResultOk);
    view->release();
    CHECK(!FindWindowExW(window, nullptr, L"STATIC", nullptr));
  }
  controller->release();
  component->terminate();
  component->release();
  factory->release();
  CHECK(exitDll());
}

static void clapTest(HMODULE dll, HWND window, const char *path) {
  auto entry = reinterpret_cast<const clap_plugin_entry_t *>(GetProcAddress(dll, "clap_entry"));
  CHECK(entry && entry->init(path));
  auto factory = static_cast<const clap_plugin_factory_t *>(entry->get_factory(CLAP_PLUGIN_FACTORY_ID));
  CHECK(factory && factory->get_plugin_count(factory) == 1);
  auto desc = factory->get_plugin_descriptor(factory, 0);
  auto p = factory->create_plugin(factory, &host, desc->id);
  CHECK(p && p->init(p));
  auto gui = static_cast<const clap_plugin_gui_t *>(p->get_extension(p, CLAP_EXT_GUI));
  CHECK(gui && gui->is_api_supported(p, CLAP_WINDOW_API_WIN32, false));
  clap_window_t parent{};
  parent.api = CLAP_WINDOW_API_WIN32;
  parent.win32 = window;
  for (int i = 0; i < 3; i++) {
    CHECK(gui->create(p, parent.api, false) && gui->set_parent(p, &parent) && gui->show(p));
    if (i) {
      waitForEditor(window);
      printf("%s CLAP editor ready, pass %d\n", desc->name, i);
      // Capture the factory preset before the host automation test changes it.
      if (i == 1) playClap(p);
      else render(p);
    }
    CHECK(gui->hide(p));
    CHECK(!IsWindowVisible(FindWindowExW(window, nullptr, L"STATIC", nullptr)));
    gui->destroy(p); // first pass intentionally closes during async startup
    CHECK(!FindWindowExW(window, nullptr, L"STATIC", nullptr));
  }
  p->destroy(p);
  entry->deinit();
}

int main(int argc, char **argv) {
  CHECK(argc == 2);
  CHECK(SUCCEEDED(OleInitialize(nullptr)));
  HMODULE dll = LoadLibraryA(argv[1]);
  CHECK(dll);
  HWND window = CreateWindowExW(0, L"STATIC", L"Test", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
    0, 0, 1200, 900, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  CHECK(window);
  if (strstr(argv[1], ".vst3")) vst3(dll, window);
  else clapTest(dll, window, argv[1]);
  DestroyWindow(window);
  FreeLibrary(dll);
  pump(200);
  OleUninitialize();
}
