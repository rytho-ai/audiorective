# One plugin made by @audiorective/plugin/build, which calls this with GEN, SDKS, NAME, BUNDLE_ID, VERSION, VENDOR, FORMATS and, for an AU, AU_VENDOR and AU_CODE.
cmake_minimum_required(VERSION 3.21)
# macOS: one plugin for Apple silicon and Intel
set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "")
project(audiorective-plugin VERSION ${VERSION} LANGUAGES C CXX)
if(APPLE)
  enable_language(OBJC)
  enable_language(OBJCXX)
endif()
if(WIN32)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_C_STANDARD 11)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CLAP_SDK_ROOT ${SDKS}/clap)
set(AUDIOUNIT_SDK_ROOT ${SDKS}/AudioUnitSDK) # used on macOS only
set(VST3_SDK_ROOT ${SDKS}/vst3sdk)
set(wrapper "${SDKS}/clap-wrapper")
if(APPLE OR WIN32)
  # Apply the host edit hooks to a build-local copy. Never modify the shared SDK cache.
  set(edits "${CMAKE_CURRENT_SOURCE_DIR}/host-edits.patch")
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${edits}")
  file(SHA256 "${edits}" revision)
  string(SHA256 revision "${WRAPPER_REVISION}:${revision}")
  set(local "${CMAKE_CURRENT_BINARY_DIR}/wrapper-src")
  if(NOT EXISTS "${local}/.${revision}")
    file(REMOVE_RECURSE "${local}")
    file(COPY "${wrapper}/" DESTINATION "${local}" PATTERN ".git" EXCLUDE)
    if(WIN32)
      # Git for Windows can check out both the patch and the SDK with CRLF.
      configure_file("${edits}" "${local}/host.patch" @ONLY NEWLINE_STYLE LF)
      foreach(source wrapasauv2.cpp wrapasvst3.cpp wrapasvst3.h)
        configure_file("${wrapper}/src/${source}" "${local}/src/${source}" @ONLY NEWLINE_STYLE LF)
      endforeach()
      execute_process(COMMAND git apply host.patch WORKING_DIRECTORY "${local}" COMMAND_ERROR_IS_FATAL ANY)
    else()
      execute_process(COMMAND patch -f -p1 -i "${edits}" WORKING_DIRECTORY "${local}" COMMAND_ERROR_IS_FATAL ANY)
    endif()
    file(TOUCH "${local}/.${revision}")
  endif()
  set(wrapper "${local}")
  # clap-wrapper caches the source path even when add_subdirectory changes.
  unset(CLAP_WRAPPER_CMAKE_CURRENT_SOURCE_DIR CACHE)
endif()
add_subdirectory("${wrapper}" ${CMAKE_BINARY_DIR}/clap-wrapper EXCLUDE_FROM_ALL)

add_library(plug-impl STATIC plugin.c)
if(APPLE OR WIN32)
  target_compile_definitions(plug-impl PRIVATE HOST_EDITS)
endif()
target_include_directories(plug-impl PRIVATE ${CMAKE_CURRENT_SOURCE_DIR} ${GEN})
target_link_libraries(plug-impl PUBLIC clap)
set_target_properties(plug-impl PROPERTIES C_VISIBILITY_PRESET hidden)
# no fused multiply-add: the browser rounds every step
if(WIN32)
  target_compile_options(plug-impl PRIVATE /O2 /fp:precise)
else()
  target_compile_options(plug-impl PRIVATE $<$<NOT:$<C_COMPILER_ID:MSVC>>:-O3 -ffp-contract=off>)
endif()
if(UNIX)
  target_link_libraries(plug-impl PUBLIC m)
endif()

# the window on Linux: WebKitGTK in a process of its own; without the library the plugin has no window
if(UNIX AND NOT APPLE AND EXISTS ${GEN}/ui.h)
  foreach(lib webkit2gtk-4.1 javascriptcoregtk-4.1 gtk-3 gobject-2.0 glib-2.0)
    find_library(LIB_${lib} NAMES lib${lib}.so.0)
    list(APPEND WEBVIEW_LIBS ${LIB_${lib}})
  endforeach()
  if("${WEBVIEW_LIBS}" MATCHES "NOTFOUND")
    message(WARNING "WebKitGTK 4.1 is not installed, so the plugin gets no window")
  else()
    add_executable(plugin-webview webview_linux.c)
    target_link_libraries(plugin-webview PRIVATE ${WEBVIEW_LIBS})
    target_sources(plug-impl PRIVATE view_linux.c)
    target_compile_definitions(plug-impl PRIVATE HAS_UI)
    target_link_libraries(plug-impl PUBLIC pthread dl)
  endif()
endif()

set(AU "")
if(AU_CODE)
  set(AU AUV2_MANUFACTURER_NAME "${VENDOR}" AUV2_MANUFACTURER_CODE "${AU_VENDOR}" AUV2_SUBTYPE_CODE "${AU_CODE}" AUV2_INSTRUMENT_TYPE "${AU_TYPE}")
endif()
make_clapfirst_plugins(TARGET_NAME plug IMPL_TARGET plug-impl OUTPUT_NAME "${NAME}" ENTRY_SOURCE entry.cpp
  BUNDLE_IDENTIFIER "${BUNDLE_ID}" BUNDLE_VERSION ${VERSION} COPY_AFTER_BUILD FALSE
  PLUGIN_FORMATS ${FORMATS} ${AU} ASSET_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/out)
if(TARGET plugin-webview)
  foreach(t plug_vst3 plug_clap)
    if(TARGET ${t})
      add_dependencies(${t} plugin-webview)
      add_custom_command(TARGET ${t} POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy $<TARGET_FILE:plugin-webview> $<TARGET_FILE_DIR:${t}>)
    endif()
  endforeach()
endif()

if(TARGET plug_auv2)
  # CMake regenerates a generic Info.plist even when no relink is needed.
  # clap-wrapper copies its registration only at link time. Restore it before signing on every build.
  add_custom_target(plug_auv2_registration ALL
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
      "${CMAKE_CURRENT_BINARY_DIR}/plug_auv2-build-helper-output/auv2_Info.plist"
      "$<TARGET_BUNDLE_CONTENT_DIR:plug_auv2>/Info.plist"
    DEPENDS plug_auv2
    VERBATIM)
endif()

if(APPLE AND EXISTS "${GEN}/ui.h")
  target_compile_definitions(plug-impl PRIVATE HAS_UI)
  # Objective-C class names are process-wide. A host can load several instruments and formats.
  string(SHA256 editor_id "${BUNDLE_ID}")
  foreach(t plug_clap plug_vst3 plug_auv2)
    if(TARGET ${t})
      target_sources(${t} PRIVATE view_mac.m)
      target_include_directories(${t} PRIVATE "${GEN}" "${SDKS}/clap/include")
      target_compile_definitions(${t} PRIVATE HAS_UI AR_EDITOR=ARWebEditor_${t}_${editor_id})
      target_link_libraries(${t} PRIVATE "-framework WebKit" "-framework AppKit")
    endif()
  endforeach()
  set_source_files_properties(view_mac.m PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
endif()

if(WIN32 AND EXISTS "${GEN}/ui.h")
  if(NOT CMAKE_SIZEOF_VOID_P EQUAL 8 OR NOT CMAKE_SYSTEM_PROCESSOR MATCHES "^(AMD64|amd64|x86_64)$")
    message(FATAL_ERROR "The Windows editor requires an x64 build")
  endif()
  set(webview "${CMAKE_BINARY_DIR}/webview2")
  set(version 1.0.3537.50)
  file(DOWNLOAD
    "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${version}/microsoft.web.webview2.${version}.nupkg"
    "${webview}.zip" TLS_VERIFY ON
    EXPECTED_HASH SHA256=5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa)
  if(NOT EXISTS "${webview}/.${version}")
    file(ARCHIVE_EXTRACT INPUT "${webview}.zip" DESTINATION "${webview}")
    file(TOUCH "${webview}/.${version}")
  endif()
  target_sources(plug-impl PRIVATE view_windows.c webview_windows.cpp)
  target_include_directories(plug-impl PRIVATE "${webview}/build/native/include")
  target_compile_definitions(plug-impl PRIVATE HAS_UI)
  target_link_libraries(plug-impl PUBLIC "${webview}/build/native/x64/WebView2LoaderStatic.lib"
    ole32 user32 shell32 shlwapi version advapi32)
endif()

# clap-wrapper otherwise puts the two Windows modules in separate subfolders.
if(WIN32)
  foreach(t plug_vst3 plug_clap)
    if(TARGET ${t})
      set_target_properties(${t} PROPERTIES LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out" OUTPUT_NAME "${NAME}")
    endif()
  endforeach()
endif()
