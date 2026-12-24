# After a change to src/: node gen.mjs. Then: cmake -S . -B build/cmake -DSDKS=<folder holding clap, clap-wrapper and vst3sdk>
cmake_minimum_required(VERSION 3.21)
# macOS: one plugin for Apple silicon and Intel
set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "")
project(audiorective-probe VERSION 0.0.1 LANGUAGES C CXX)
if(APPLE)
  enable_language(OBJC)
  enable_language(OBJCXX)
endif()
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_C_STANDARD 11)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(SDKS "" CACHE PATH "Folder with the clap, clap-wrapper and vst3sdk checkouts")
set(CLAP_SDK_ROOT ${SDKS}/clap)
set(AUDIOUNIT_SDK_ROOT ${SDKS}/AudioUnitSDK) # used on macOS only
set(VST3_SDK_ROOT ${SDKS}/vst3sdk-pinned) # v3.8.0_build_66, the version clap-wrapper v0.18.0 names; 3.8.1 does not compile with it
add_subdirectory(${SDKS}/clap-wrapper ${CMAKE_BINARY_DIR}/clap-wrapper EXCLUDE_FROM_ALL)
add_library(probe-impl STATIC plugin/plugin.c)
target_include_directories(probe-impl PRIVATE plugin plugin/gen)
target_link_libraries(probe-impl PUBLIC clap)
# no fused multiply-add: the browser rounds every step
target_compile_options(probe-impl PRIVATE $<$<NOT:$<C_COMPILER_ID:MSVC>>:-O3 -ffp-contract=off>)
if(UNIX)
  target_link_libraries(probe-impl PUBLIC m)
endif()
make_clapfirst_plugins(TARGET_NAME probe IMPL_TARGET probe-impl OUTPUT_NAME "Audiorective Probe Synth" ENTRY_SOURCE plugin/entry.cpp
  BUNDLE_IDENTIFIER "ai.rytho.audiorective.vst-probe" BUNDLE_VERSION ${PROJECT_VERSION} COPY_AFTER_BUILD FALSE
  PLUGIN_FORMATS CLAP VST3 AUV2 # AUV2 is skipped where there is no macOS
  AUV2_MANUFACTURER_NAME "Rytho" AUV2_MANUFACTURER_CODE "Ryto" AUV2_SUBTYPE_CODE "Arps" AUV2_INSTRUMENT_TYPE "aumu"
  ASSET_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/out)
