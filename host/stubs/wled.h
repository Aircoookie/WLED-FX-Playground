// Stand-in for wled.h: just what WLED's effect and drawing sources need, without network, file system and LED output.
#pragma once
#define WLED_H
#include <Arduino.h>
#define ESP_IDF_VERSION_VAL(a,b,c) ((a)*10000+(b)*100+(c))
#define ESP_IDF_VERSION ESP_IDF_VERSION_VAL(5,5,4)
#define DEBUG_PRINT(x)
#define DEBUG_PRINTLN(x)
#define DEBUG_PRINTF(...)
#define DEBUG_PRINTF_P(...)
#include "src/dependencies/json/ArduinoJson-v6.h"            // replaced by json_stub.h, see sources.mjs
#include "const.h"
#include "colors.h"
class EspalexaDevice; class Segment; class AsyncWebServerRequest; class AsyncClient; class AsyncWebSocket; class AsyncWebSocketClient; class AsyncMqttClient; class AsyncWebHandler;
enum WiFiEvent_t { WE_X }; enum AwsEventType { WS_X }; struct e131_packet_t; 
struct WiFiUDP { void clear() {} int parsePacket() { return 0; } };
#ifndef __wasm__
#include "src/dependencies/time/TimeLib.h"                    // clock effects
#endif

struct File {                                                 // there are no files
  operator bool() const { return false; } bool find(const char*) { return false; } bool seek(uint32_t) { return false; } void close() {}
  size_t size() { return 0; } int available() { return 0; } int read() { return -1; } size_t read(uint8_t*, size_t) { return 0; } size_t position() { return 0; } bool readUntil(int) { return false; }
  File openNextFile() { return File(); } String name() { return String(); }
};
struct FSStub { bool exists(const char*) { return false; } bool exists(const String&) { return false; } File open(const char*, const char* = "r") { return File(); } File open(const String&, const char* = "r") { return File(); } };
extern FSStub WLED_FS;
#include "fcn_declare.h"
#include "bus_manager.h"
#include "FX.h"

#ifdef WLED_DEFINE_GLOBAL_VARS
  #define WLED_GLOBAL
  #define _INIT(x) = x
#else
  #define WLED_GLOBAL extern
  #define _INIT(x)
#endif
WLED_GLOBAL WS2812FX strip;
WLED_GLOBAL std::vector<BusConfig> busConfigs;
WLED_GLOBAL byte errorFlag _INIT(0);
WLED_GLOBAL byte bri _INIT(128);
WLED_GLOBAL byte briMultiplier _INIT(100);
WLED_GLOBAL byte blendingStyle _INIT(0);
WLED_GLOBAL byte paletteBlend _INIT(0);
WLED_GLOBAL bool gammaCorrectCol _INIT(true);
WLED_GLOBAL bool gammaCorrectBri _INIT(false);
WLED_GLOBAL float gammaCorrectVal _INIT(2.2f);
WLED_GLOBAL bool applyGamma _INIT(true);
WLED_GLOBAL bool useAMPM _INIT(false);
WLED_GLOBAL time_t localTime _INIT(1700000000);
WLED_GLOBAL byte randomPaletteChangeTime _INIT(5);
WLED_GLOBAL bool useHarmonicRandomPalette _INIT(true);
WLED_GLOBAL bool useRainbowWheel _INIT(false);
WLED_GLOBAL bool autoSegments _INIT(false);
WLED_GLOBAL byte realtimeMode _INIT(0);
WLED_GLOBAL byte interfaceUpdateCallMode _INIT(0);
WLED_GLOBAL uint8_t currentLedmap _INIT(0);
WLED_GLOBAL bool realtimeRespectLedMaps _INIT(true);
WLED_GLOBAL bool useMainSegmentOnly _INIT(false);
WLED_GLOBAL byte realtimeOverride _INIT(0);
WLED_GLOBAL bool stateChanged _INIT(false);
WLED_GLOBAL bool offMode _INIT(false);
WLED_GLOBAL bool gifDecodeActive _INIT(false);
WLED_GLOBAL uint32_t ledMaps _INIT(1);
WLED_GLOBAL uint16_t ledmapMaxSize _INIT(0);
WLED_GLOBAL int8_t loadLedmap _INIT(-1);
WLED_GLOBAL JsonDocument* pDoc _INIT(nullptr);
WLED_GLOBAL int8_t currentPlaylist _INIT(-1);
extern um_data_t* stubAudio;                                  // audio data supplied from outside; nullptr: WLED simulates sound
namespace UsermodManager { inline bool getUMData(um_data_t** data, uint8_t) { if (stubAudio) *data = stubAudio; return stubAudio; } inline void handleOverlayDraw() {} inline void onStateChange(uint8_t) {} }
