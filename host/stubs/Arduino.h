// Stand-in for the parts of the Arduino core that WLED's effect code uses. Shared by host.wasm (clang) and the native reference build (g++).
#pragma once
#include <algorithm>
#include <type_traits>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <memory>
#include <string>
#include <vector>
#include <strings.h>
#include <sys/types.h>
#include <time.h>

#ifndef M_TWOPI
#define M_TWOPI (3.14159265358979323846 * 2.0)
#endif
#define PI 3.1415926535897932384626433832795
#define HALF_PI 1.5707963267948966192313216916398
#define TWO_PI 6.283185307179586476925286766559
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define PROGMEM
#define PGM_P const char*
#define PSTR(s) (s)
#define F(s) (s)
#define FPSTR(s) (s)
#define IRAM_ATTR
#define DRAM_ATTR
#define IRAM_ATTR_YN
typedef uint8_t byte;
class __FlashStringHelper;
using std::min; using std::max; using std::abs; using std::isinf; using std::isnan; using std::round;
#define constrain(amt,low,high) ((amt)<(low)?(low):((amt)>(high)?(high):(amt)))
#define radians(deg) ((deg)*DEG_TO_RAD)
#define sq(x) ((x)*(x))
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
#define bitWrite(value, bit, bitvalue) ((bitvalue) ? bitSet(value, bit) : bitClear(value, bit))
#define pgm_read_byte(p) (*(const uint8_t*)(p))
#define pgm_read_byte_near(p) (*(const uint8_t*)(p))
#define pgm_read_word(p) (*(const uint16_t*)(p))
#define pgm_read_ptr(p) (*(void* const*)(p))
#ifdef __wasm__
#define pgm_read_dword(p) (*(const uint32_t*)(p))
#else
// loadPalette() reads a table of pointers with this macro. The native build has 64 bit pointers, so these must be read as what they are.
template <class T> inline auto pgm_read_dword(const T* p) { if constexpr (std::is_pointer<T>::value) return *p; else return *(const uint32_t*)p; }
#endif
#define memcpy_P memcpy
#define strlen_P strlen
#define strcpy_P strcpy
#define strncpy_P strncpy
#define strcmp_P strcmp
#define strncmp_P strncmp
#define strstr_P strstr
#define sprintf_P sprintf
#define snprintf_P snprintf

extern uint32_t stubMillis;                                   // the time is set by the program that uses the drawing code
inline unsigned long millis() { return stubMillis; }
inline unsigned long micros() { return uint32_t(stubMillis * 1000U); }
inline void delay(unsigned long) {}
inline void yield() {}
// the ESP32 core's version of map()
inline long map(long x, long in_min, long in_max, long out_min, long out_max) {
  const long run = in_max - in_min; if (run == 0) return -1;
  const long rise = out_max - out_min, delta = x - in_min; return (delta * rise) / run + out_min;
}
class String : public std::string {
 public:
  using std::string::string; String() {} String(const std::string& s) : std::string(s) {}
  String(int v) : std::string(std::to_string(v)) {} String(unsigned v) : std::string(std::to_string(v)) {}
  bool endsWith(const char* s) const { size_t n = strlen(s); return size() >= n && !compare(size() - n, n, s); }
  char charAt(size_t i) const { return i < size() ? (*this)[i] : 0; } int toInt() const { return atoi(c_str()); }
};
struct Print { template <class T> void print(const T&) {} };
class Stream : public Print {};
class IPAddress { public: IPAddress() {} IPAddress(uint32_t) {} };
struct EspStub { uint32_t getFreeHeap() { return 200000; } uint32_t getMaxAllocHeap() { return 100000; } };
extern EspStub ESP;
#if !defined(__wasm__) && (!defined(__GLIBC__) || (__GLIBC__ == 2 && __GLIBC_MINOR__ < 38))
inline size_t strlcpy(char* d, const char* s, size_t n) { size_t l = strlen(s); if (n) { size_t c = l < n-1 ? l : n-1; memcpy(d, s, c); d[c] = 0; } return l; }
#endif

#define MALLOC_CAP_INTERNAL 1
#define MALLOC_CAP_8BIT 2
inline void heap_caps_free(void* p) { free(p); }
inline size_t heap_caps_get_free_size(uint32_t) { return 200000; }
inline size_t heap_caps_get_largest_free_block(uint32_t) { return 100000; }
