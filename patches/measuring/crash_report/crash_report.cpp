// Only for tests: keeps position and call chain of the last crashes in RTC memory and shows them at /crash. For boards without a serial cable.
// Needs the linker flag -Wl,--wrap=esp_panic_handler
#include "wled.h"
#include <esp_ota_ops.h>

static constexpr uint32_t MAGIC = 0x43525348;
static constexpr unsigned MAX_CRASHES = 6, MAX_CALLS = 24;
struct Crash { uint32_t uptime, pc, core, count, calls[MAX_CALLS]; char reason[32]; };
static RTC_NOINIT_ATTR struct { uint32_t magic, number, starts; Crash crash[MAX_CRASHES]; } saved;

// Called by the Arduino core inside the panic handler
static void IRAM_ATTR onPanic(arduino_panic_info_t *info, void *) {
  if (saved.magic != MAGIC) return;
  Crash &c = saved.crash[saved.number % MAX_CRASHES];
  saved.number++;
  c.uptime = (uint32_t)(esp_timer_get_time() / 1000);
  c.pc = (uint32_t)info->pc; c.core = info->core; c.count = 0;
  for (unsigned i = 0; i < info->backtrace_len && i < MAX_CALLS; i++) c.calls[c.count++] = info->backtrace[i];
  unsigned i = 0;
  if (info->reason) for (; i < sizeof(c.reason) - 1 && info->reason[i]; i++) c.reason[i] = info->reason[i];
  c.reason[i] = 0;
}

class CrashReport : public Usermod {
  public:
    void setup() override {
      if (saved.magic != MAGIC || saved.number > 100000) { memset(&saved, 0, sizeof(saved)); saved.magic = MAGIC; }
      saved.starts++;
      set_arduino_panic_handler(onPanic, nullptr);
      server.on("/crash", HTTP_GET, [](AsyncWebServerRequest *request) {
        char line[96], sha[17];
        esp_app_get_elf_sha256(sha, sizeof(sha));
        String out;
        out.reserve(1500);
        snprintf(line, sizeof(line), "elf %s, uptime %lu s, starts %u, crashes %u, last reset reason %d\n", sha, millis() / 1000, (unsigned)saved.starts, (unsigned)saved.number, (int)esp_reset_reason());
        out += line;
        for (unsigned n = saved.number > MAX_CRASHES ? saved.number - MAX_CRASHES : 0; n < saved.number; n++) {
          const Crash &c = saved.crash[n % MAX_CRASHES];
          snprintf(line, sizeof(line), "crash %u after %u ms, core %u, %s, pc 0x%08x, calls", n + 1, (unsigned)c.uptime, (unsigned)c.core, c.reason, (unsigned)c.pc);
          out += line;
          for (unsigned i = 0; i < c.count && i < MAX_CALLS; i++) { snprintf(line, sizeof(line), " 0x%08x", (unsigned)c.calls[i]); out += line; }
          out += '\n';
        }
        request->send(200, "text/plain", out);
      });
    }
    void loop() override {}
};
static CrashReport crash_report;
REGISTER_USERMOD(crash_report);
