// Stand-in for bus_manager.h: one virtual RGB output without hardware
#pragma once
#include "const.h"
#include "colors.h"
enum BusDriverType : uint8_t { BUSDRV_RMT = 0, BUSDRV_PARHW = 1, BUSDRV_BITBANG = 2 };
struct BusConfig {
  uint8_t type = TYPE_NONE; uint8_t pins[5] = {255,255,255,255,255}; uint16_t start = 0, count = 1; uint8_t driverType = 0; uint8_t autoWhite = 0;
  BusConfig() {} BusConfig(uint8_t t, uint8_t*, uint16_t s, uint16_t c = 1) : type(t), start(s), count(c) {}
};
struct Bus {
  uint16_t len = 65535;
  uint16_t getStart() const { return 0; } uint16_t getLength() const { return len; } bool isOk() const { return true; } void begin() {}
  bool hasRGB() const { return true; } bool hasWhite() const { return false; } bool hasCCT() const { return false; } bool isPWM() const { return false; }
  bool isOffRefreshRequired() const { return false; } void setBrightness16(uint16_t) {} bool containsPixel(unsigned p) const { return p < len; }
  uint8_t getAutoWhiteMode() const { return 0; } static uint8_t getGlobalAWMode() { return AW_GLOBAL_DISABLED; }
  static int16_t getCCT() { return -1; } static void setCCT(int16_t) {} static bool isDigital(uint8_t) { return true; } static bool is2Pin(uint8_t) { return false; }
};
struct ColorOrderMap {};
namespace BusManager {
  inline Bus bus;
  inline size_t getNumBusses() { return 1; } inline Bus* getBus(size_t) { return &bus; } inline void removeAll() {} inline bool allocateHardware(uint8_t, const uint8_t*, uint8_t&) { return true; }
  inline int add(const BusConfig&, bool) { return 0; } inline void setExpectedRmtChannelCount(uint8_t) {} inline void initializeABL() {}
  inline void setSegmentCCT(int16_t, bool = false) {} inline uint32_t getPixelColor(unsigned) { return 0; } inline void setPixelColor(unsigned, uint32_t) {}
  inline void updateGammaUse() {} inline bool canAllShow() { return true; } inline void clearPixels(unsigned) {} inline void show() {} inline void setBrightness16(uint16_t, bool = false) {}
  inline uint16_t getTotalLength(bool = false) { return bus.len; }
}
