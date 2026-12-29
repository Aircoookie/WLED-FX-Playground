// custom_fx.cpp - custom effects from files: registry, loading, HTTP interface (contract: SPEC.md section 6)
//
// /<name>.wfx files hold sandboxed WebAssembly modules. At start only their metadata is read, so that they appear in the effect list
// and presets find them by name. A module is translated when a segment shows the effect for the first time.
// Memory: the source text in a module file is never read into RAM, and an upload that is to be stored goes directly into a temporary file.
// Tasks: requests run in the task of the web server, which also translates new modules. Only the main loop changes the registry and the
// stored files, between two frames, when nothing else uses them.
#include "wfx_host.h"
#include "wfx_vm.h"
#include <esp_system.h>
#include <esp_heap_caps.h>
#include <atomic>
#include <vector>
#ifdef WFX_BENCH
#include "wfx_bench.h"
#endif

namespace {

constexpr size_t   MAX_CODE = 32768, MAX_FILE = 65536;       // bytes of a module without and with the source text of the effect
constexpr size_t   SPARE_BYTES = 16384;                      // of the file system: stay free for the files of WLED
constexpr unsigned MAX_EFFECTS = 48, MAX_UPLOADS = 3;        // uploads to files at the same time
constexpr uint32_t UNLOAD_MS = 15000;                        // programs of stored effects are freed if they were not shown for this long
constexpr uint32_t RETRY_MS = 10000;                         // pause after an effect could not be loaded because the memory was full, if nothing else was freed
constexpr uint32_t SHORTAGE_MS = 1500;                       // too little memory for this long is reported
constexpr int      STATUS_NO_MEMORY = 17, STATUS_CRASHED = 20, STATUS_REJECTED = 21, STATUS_TOO_OLD = 22, STATUS_TOO_NEW = 23;   // the last two: made for another version of WLED
constexpr const char *OUT_OF_MEMORY = "not enough memory", *OLD_COMES_BACK = "not enough memory, even without the running version. The stored version is loaded again",
  *OLD_IS_LOST = "not enough memory, even without the running version. That one is gone, because it was not stored", *FILE_SYSTEM_FULL = "file system full", *FILE_IN_USE = "the stored file is in use",
  *FILE_TOO_LARGE = "module too large", *CODE_TOO_LARGE = "code too large", *CANNOT_READ = "module cannot be read", *BUSY = "busy",
  *OLD_INTERFACE = "made for an older version of WLED";

struct CustomEffect : wled::RuntimeEffect {
  using RuntimeEffect::RuntimeEffect;
  WfxModule mod;                                             // no code: not loaded
  uint32_t  generation = 0, lastRun = 0, lastLoad = 0, runs = 0;
  uint32_t  fileBytes = 0;
  uint32_t  codeBytes = 0, codeHash = 0;                     // without the source text, of the version in RAM or the one that was there last. 0: not known
  uint8_t   status = 0;                                      // != 0: trap code, shows the primary color until it is selected or uploaded again
  uint8_t   strikes = 0;                                     // frames that were stopped by the time limit
  uint8_t   stoppedIn = 0;                                   // status: segment in which it happened, and the sliders at that time
  uint64_t  stoppedWith = 0;
  const char* error = nullptr;                               // why the stored module was rejected, see statusFor()
  char      function[24] = "";                               // the function that this WLED does not have in this form, if that is the reason. A web request may read it at any time, so the last byte is always 0
  uint32_t  shortageSince = 0, shortageSeen = 0;             // see noteShortage()
  bool      shortageReported = false;
  uint32_t  noMemoryAt = 0;                                  // last time that a segment got no memory for the data of the effect. 0: never
  bool      wanted = false;                                  // shown, but not loaded yet
  uint32_t  compileUs = 0, averageCycles = 0;
  String    file;                                            // path of the stored version, empty: only in RAM
  bool      unsaved = true;                                  // the version in RAM is not the stored one
};
CustomEffect* effects[MAX_EFFECTS];
bool loaded(const WfxModule& mod) { return mod.code || mod.program; }
unsigned effectCount = 0;
uint32_t generations = 0;
std::atomic<bool> paused{false};                             // no effect is loaded: the web task needs the memory for a new version
std::atomic<uint32_t> memoryFreed{0};                        // time of the last upload or deletion

// The registry is changed by the main loop only. Web requests hold this lock while they read it, the main loop while it changes it.
SemaphoreHandle_t registryLock = nullptr;
struct RegistryGuard {
  const bool ok;
  explicit RegistryGuard(uint32_t waitMs) : ok(xSemaphoreTake(registryLock, pdMS_TO_TICKS(waitMs)) == pdTRUE), held(ok) {}
  void release() { if (held) xSemaphoreGive(registryLock); held = false; }
  ~RegistryGuard() { release(); }
 private:
  bool held;
};

// Written before and cleared after every frame of a custom effect. If the chip restarts with a crash in between, the effect stays off
// until the next restart or upload, so that a boot preset cannot cause an endless series of restarts.
struct CrashMark { uint32_t magic, effect; };
RTC_NOINIT_ATTR CrashMark crashMark;
constexpr uint32_t CRASH_MAGIC = 0x57465831;
uint32_t crashedEffect = 0;

uint32_t hashOf(const void* data, size_t length, uint32_t h = 2166136261u) { for (const uint8_t* p = (const uint8_t*)data; length--; p++) h = (h ^ *p) * 16777619u; return h; }
uint32_t nameHash(const wled::Effect* e) { auto n = e->name(); return hashOf(n.data(), n.size()); }

#ifdef WFX_BENCH
uint32_t longestUs = 0;                                      // most time that the custom effects of one segment took in one frame
void noteTime(uint32_t cycles) {
  static uint32_t frame = 0, segment = 0, sum = 0; if (strip.now != frame || strip.getCurrSegmentId() != segment) { frame = strip.now; segment = strip.getCurrSegmentId(); sum = 0; }
  sum += cycles / ESP.getCpuFreqMHz(); if (sum > longestUs) longestUs = sum;
}
#endif

// ---------- rendering ----------
// Message about a stopped effect for WLED's web page, called once for each event. It is not written to errorFlag: as long as no client reads that,
// WLED would not note any more which preset is active
std::atomic<uint8_t> pendingError{0};
const CustomEffect* pendingFor = nullptr;                    // only for the main loop
void report(const CustomEffect* fx, int status) {
  const byte code = status == WFX_TRAP_TIMEOUT ? ERR_FX_TIMEOUT : status == STATUS_TOO_OLD ? ERR_FX_TOO_OLD : status == STATUS_TOO_NEW ? ERR_FX_TOO_NEW : status == STATUS_NO_MEMORY ? ERR_FX_NO_RAM :
                    status == STATUS_CRASHED ? ERR_FX_CRASHED : status == STATUS_REJECTED ? ERR_FX_REJECTED : ERR_FX_BUG;
  pendingFor = fx; pendingError = code; if (!interfaceUpdateCallMode) interfaceUpdateCallMode = CALL_MODE_WS_SEND;   // sent with the next state
}
void withdrawReport(const CustomEffect* fx) { if (pendingFor == fx) { pendingFor = nullptr; pendingError = 0; } }   // it was replaced or deleted
// Called in every frame in which an effect cannot run because of too little memory. Often that is over in a moment: when the transition from the effect
// before has ended, its memory is free. So this is only reported if it lasts
void noteShortage(CustomEffect* fx) {
  const uint32_t now = millis();
  if (!SEGMENT.call || now - fx->shortageSeen > 1000) { fx->shortageSince = now; fx->shortageReported = false; }
  if (SEGMENT.isInTransition()) fx->shortageSince = now;
  fx->shortageSeen = now;
  if (!fx->shortageReported && now - fx->shortageSince > SHORTAGE_MS) { fx->shortageReported = true; report(fx, STATUS_NO_MEMORY); }
}
uint64_t sliders(const Segment& s) { uint64_t all = 0; const uint8_t v[] = {s.speed, s.intensity, s.custom1, s.custom2, s.custom3, s.check1, s.check2, s.check3}; memcpy(&all, v, sizeof all); return all; }

void renderCustomEffect() {
  CustomEffect* fx = static_cast<CustomEffect*>(const_cast<wled::Effect*>(SEGMENT.mode.get()));
  const bool isOld = &SEGMENT != &strip.getSegment(strip.getCurrSegmentId());   // the effect before, during a transition: it ends in a moment, so nothing about it is reported
  fx->lastRun = millis();
  if (fx->status && fx->status <= WFX_ERR_STACK) {           // it was stopped. A slider may have been the cause, so it gets a new chance when it is selected again or a slider has moved
    const bool moved = strip.getCurrSegmentId() == fx->stoppedIn && sliders(SEGMENT) != fx->stoppedWith;
    if (!SEGMENT.call || moved) fx->status = fx->strikes = 0;
    if (moved && SEGMENT.call) { SEGMENT.markForReset(); return; }
  }
  if (!loaded(fx->mod) || fx->status) {
    fx->wanted = !fx->status || (fx->status == STATUS_NO_MEMORY && fx->file.length());
    if (fx->status && !fx->removed && !isOld) {
      if (fx->status == STATUS_NO_MEMORY) noteShortage(fx); else if (!SEGMENT.call) report(fx, fx->status);   // it was just selected
    }
    if (!paused && fx->status) SEGMENT.fill(SEGCOLOR(0));    // else it comes in a moment, until then the last picture stays
    return;
  }
  crashMark = {CRASH_MAGIC, nameHash(fx)};
#ifdef WFX_BENCH
  if (wfxTestCrash) abort();
#endif
  uint32_t start = ESP.getCycleCount();
  int result = wfxRunFrame(fx->mod, fx->generation);
  uint32_t cycles = ESP.getCycleCount() - start;
  crashMark.magic = 0;
#ifdef WFX_BENCH
  noteTime(cycles);
#endif
  fx->averageCycles = fx->runs++ ? fx->averageCycles - fx->averageCycles / 16 + cycles / 16 : cycles;
  if (result == WFX_NO_MEMORY) {
    SEGMENT.fill(SEGCOLOR(0)); if (isOld) return;
    noteShortage(fx); fx->noMemoryAt = millis() | 1; return;
  }
  if (result && isOld) return;                               // if it is also shown elsewhere, it stops there and is reported
  if (result == WFX_TRAP_TIMEOUT && (wfxWasDisturbed() || ++fx->strikes < 3)) { SEGMENT.markForReset(); return; }   // stopped after the third frame that was too long
  if (!result && fx->strikes && !(fx->runs & 511)) fx->strikes--;
  if (result) { fx->status = result; fx->stoppedIn = strip.getCurrSegmentId(); fx->stoppedWith = sliders(SEGMENT); report(fx, result); DEBUG_PRINTF_P("custom effect stopped: %d\n", result); }
}

// ---------- module files ----------
// They are read by objects with this function: bool (position, target, length)
struct MemoryReader { const uint8_t* data; size_t size; bool operator()(size_t at, void* to, size_t n) { if (at > size || n > size - at) return false; memcpy(to, data + at, n); return true; } };
struct FileReader {
  File& file; size_t position = SIZE_MAX;                    // only moves the position of the file if that is necessary, because it is slow
  bool operator()(size_t at, void* to, size_t n) { bool ok = (at == position || file.seek(at)) && file.read((uint8_t*)to, n) == n; position = ok ? at + n : SIZE_MAX; return ok; }
};
struct Section { size_t begin, start, end; };                // begin: of the header, start: of the content
template <class Read> uint32_t readNumber(size_t& at, size_t size, Read& read) { uint32_t r = 0; for (int shift = 0; shift < 35; shift += 7) { uint8_t b = 0; if (at >= size || !read(at++, &b, 1)) return UINT32_MAX; r |= uint32_t(b & 127) << shift; if (!(b & 128)) return r; } return UINT32_MAX; }
// Finds the first custom section with this name, or the list of imported functions if it is nullptr
template <class Read> bool findSection(const char* wanted, size_t size, Read& read, Section& found) {
  size_t p = 8; const size_t nameLength = wanted ? strlen(wanted) : 0;
  while (p + 2 < size) {
    const size_t begin = p; uint8_t id; if (!read(p++, &id, 1)) return false;
    uint32_t bytes = readNumber(p, size, read); if (bytes > size - p) return false;
    size_t end = p + bytes;
    if (id == 2 && !wanted) { found = {begin, p, end}; return true; }
    if (id == 0 && wanted) { uint32_t n = readNumber(p, size, read); char name[16]; if (n == nameLength && n < sizeof(name) && p + n <= end && read(p, name, n) && !memcmp(name, wanted, n)) { found = {begin, p + n, end}; return true; } }
    p = end;
  }
  return false;
}
// Metadata "Name@..." of a module, or an empty string. It ends up in JSON and in web pages of all kinds, so characters that could end a string or start a tag are refused.
template <class Read> String readMetadata(size_t size, Read& read) {
  Section s; char text[256]; const size_t length = findSection("wled.meta", size, read, s) ? s.end - s.start : 0;
  if (length < 2 || length > 255 || !read(s.start, text, length) || text[0] == '@') return String();
  text[length] = 0; for (size_t i = 0; i < length; i++) if (uint8_t(text[i]) < 32 || strchr("<>\"\\", text[i])) return String();
  return text;
}
// Version of the interface that the module was made for. The first editors did not write it into the module
template <class Read> unsigned readAbi(size_t size, Read& read) { Section s; uint8_t version; return findSection("wled.abi", size, read, s) && s.end - s.start == 1 && read(s.start, &version, 1) ? version : 1; }
// Name of the imported function whose entry ends at this position, or an empty string
template <class Read> void findImport(size_t position, size_t size, Read& read, char (&name)[24]) {
  name[0] = 0; Section s; if (!findSection(nullptr, size, read, s)) return;
  size_t p = s.start; uint32_t count = readNumber(p, s.end, read);
  while (count-- && p < s.end && p < position) {
    uint32_t n = readNumber(p, s.end, read); if (n > s.end - p) return;
    p += n; n = readNumber(p, s.end, read); if (n > s.end - p) return;
    const size_t start = p; p += n + 1; readNumber(p, s.end, read);   // skips the kind and the type
    if (p != position) continue;
    char text[sizeof(name)] = ""; if (n >= sizeof(text) || !read(start, text, n)) return;
    for (uint32_t i = 0; i < n; i++) if (!isalnum((uint8_t)text[i]) && text[i] != '_') return;   // it goes into JSON
    memcpy(name, text, sizeof(text)); return;
  }
}
// Status of an effect whose module was checked with this result. Also finds the name of the function if WLED does not have it in the form that the module needs
template <class Read> int statusFor(const char* error, unsigned abi, size_t position, size_t size, Read& read, char (&function)[24]) {
  function[0] = 0; if (!error) return 0;
  if (error == OUT_OF_MEMORY) return STATUS_NO_MEMORY;
  // Errors of the engines when they compare the functions that the module needs with wfxHost
  if (error != OLD_INTERFACE && strcmp(error, "unknown host function") && strcmp(error, "host function used with a wrong signature") && strcmp(error, "imports must come from the module wled")) return STATUS_REJECTED;
  if (error != OLD_INTERFACE) findImport(position, size, read, function);
  if (abi == WFX_ABI || wfxIsLeftOut(function)) return STATUS_REJECTED;
  return abi > WFX_ABI ? STATUS_TOO_NEW : STATUS_TOO_OLD;
}
// The code of a module is everything except its first section "wled.src": the source text can be longer than all the rest, and only the editor needs it
struct Code { size_t bytes, gapAt, gap; size_t inFile(size_t at) const { return at < gapAt ? at : at + gap; } };
template <class Read> Code findCode(size_t size, Read& read) { Section s; return findSection("wled.src", size, read, s) ? Code{size - (s.end - s.begin), s.begin, s.end - s.begin} : Code{size, size, 0}; }
template <class Read> bool hashCode(const Code& c, Read& read, uint32_t& hash) {
  uint8_t part[256]; hash = hashOf(nullptr, 0);
  for (size_t at = 0, n; at < c.bytes; at += n) { n = min(sizeof(part), (at < c.gapAt ? c.gapAt : c.bytes) - at); if (!read(c.inFile(at), part, n)) return false; hash = hashOf(part, n, hash); }
  return true;
}

// Checks a module and translates it for the engine of this build. interpret: use the interpreter, in builds with both engines
const char* compileModule(const uint8_t* data, size_t size, WfxModule& mod, uint32_t& us, uint32_t& position, bool interpret = false) {
  uint32_t start = micros(); const char* error = nullptr;
#if WFX_COMPILER
  if (!interpret) error = wfxCompile(data, size, wfxHost, wfxHostCount, wfxHelpers, mod, &position);
#else
  interpret = true;
#endif
#if WFX_INTERPRETER
  if (interpret || (error && (!strcmp(error, "no executable memory") || !strcmp(error, "out of memory")))) error = wfxVmLoad(data, size, wfxHost, wfxHostCount, mod, &position);
#endif
  if (error && (!strcmp(error, "no executable memory") || !strcmp(error, "out of memory"))) error = OUT_OF_MEMORY;
  us = micros() - start; return error;
}
// Called when the memory for the translation is free again, except for n bytes
const char* checkMemory(const char* error, WfxModule& mod, size_t n = 0) {
  if (error || wfxEnoughLeft(mod.code ? (const void*)mod.code : mod.program, n)) return error;
  wfxFree(mod); return OUT_OF_MEMORY;
}
// The same for a file. Its code is only in RAM while it is translated
const char* compileFile(FileReader& read, const Code& code, uint32_t& hash, WfxModule& mod, uint32_t& us, uint32_t& position, bool interpret = false) {
  uint8_t* data = (uint8_t*)wfxTempAlloc(code.bytes); if (!data) return OUT_OF_MEMORY;
  const char* error = CANNOT_READ;
  if (read(0, data, code.gapAt) && read(code.gapAt + code.gap, data + code.gapAt, code.bytes - code.gapAt)) { hash = hashOf(data, code.bytes); error = compileModule(data, code.bytes, mod, us, position, interpret); }
  wfxTempFree(data); return checkMemory(error, mod);
}

// ---------- registry ----------
CustomEffect* findCustom(const char* metadata) {
  size_t n = strcspn(metadata, "@");
  for (unsigned i = 0; i < effectCount; i++) { auto name = effects[i]->name(); if (name.size() == n && !memcmp(name.data(), metadata, n)) return effects[i]; }
  return nullptr;
}
CustomEffect* findStored(const String& file) {
  for (unsigned i = 0; i < effectCount; i++) if (file.length() && effects[i]->file == file) return effects[i];
  return nullptr;
}
bool isPlaceLeft() { for (unsigned i = 0; i < effectCount; i++) if (effects[i]->removed) return true; return effectCount < MAX_EFFECTS; }
// Does a segment refer to this effect? WLED keeps deleted segments for up to 30 s, but they do not show it (active).
// Only for the main loop: it frees the old segments of transitions, so a web request must not look at them
bool hasSegment(const CustomEffect* fx, bool active) {
  auto refers = [&](const Segment* s) { return s && s->mode.get() == fx && (s->isActive() || !active); };
  for (unsigned i = 0; i < strip.getSegmentsNum(); i++) { const Segment& s = strip.getSegment(i); if (refers(&s) || refers(s.getOldSegment())) return true; }
  return false;
}
bool isHidden(const CustomEffect* fx) { return !hasSegment(fx, true); }
// A deleted effect whose place in the effect list can be used again
CustomEffect* findUnused() { for (unsigned i = 0; i < effectCount; i++) if (effects[i]->removed && !hasSegment(effects[i], false)) return effects[i]; return nullptr; }
// Other parts of WLED may still be reading the metadata in a web request, so replaced text is freed later
struct Retired { char* text; uint32_t time; };
std::vector<Retired> retired;
void freeRetired() { while (retired.size() && millis() - retired[0].time > 10000) { free(retired[0].text); retired.erase(retired.begin()); } }

// A file that is just being downloaded cannot be deleted: the main loop tries again later
std::vector<String> obsolete;
void deleteFile(const String& file) { if (!WLED_FS.remove(file) && WLED_FS.exists(file)) obsolete.push_back(file); }
void deleteObsolete() {
  static uint32_t last = 0; if (obsolete.empty() || millis() - last < 1000) return;
  last = millis(); const String file = obsolete.front(); obsolete.erase(obsolete.begin()); if (!findStored(file)) deleteFile(file);   // the name can be in use again
}

// What the main loop has to change, see CustomFxUsermod::handOver()
struct Change {
  enum What { ADD, REMOVE, MAKE_ROOM } what;
  CustomEffect* fx = nullptr;                                // REMOVE, MAKE_ROOM: this one. ADD: result
  const char* error = nullptr;
  std::atomic<bool> done{false};
  // ADD: a new effect, or another version of one
  String metadata, file, temp;                               // file: empty if it is not stored; temp: its name until now
  WfxModule mod;                                             // without code: loaded from the file when it is needed
  uint32_t fileBytes = 0, codeBytes = 0, codeHash = 0, us = 0;
  int status = 0; char function[24] = "";                    // result of the check, as in CustomEffect
  // MAKE_ROOM: also what is shown; result: the old version was freed, that was its only copy
  bool all = false, oldFreed = false, oldLost = false;
  explicit Change(What w) : what(w) {}
};
// Is this code the one that runs, or that was loaded from the file before?
bool isKnown(const CustomEffect* fx, const Change& c) { return fx && !fx->removed && !fx->status && c.codeBytes && fx->codeBytes == c.codeBytes && fx->codeHash == c.codeHash && (loaded(fx->mod) || !fx->unsaved); }

template <class F> void forSegments(const CustomEffect* fx, F action) { for (unsigned i = 0; i < strip.getSegmentsNum(); i++) { Segment& s = strip.getSegment(i); if (s.mode.get() == fx) action(s); } }
void restart(const CustomEffect* fx) { forSegments(fx, [](Segment& s) { s.markForReset(); }); }   // the segments that show it begin with frame 0

void removeEffect(CustomEffect* fx, bool withFile) {         // the object stays, because segments and web requests may still point to it
  if (withFile && fx->file.length()) deleteFile(fx->file);
  fx->removed = true; wfxFree(fx->mod); fx->file = ""; fx->unsaved = true; fx->status = STATUS_REJECTED; fx->wanted = false; fx->codeBytes = 0; withdrawReport(fx);
}
// Adds an effect or replaces the one with the same name. After an error everything is as it was before
const char* registerEffect(Change& c) {
  CustomEffect *fx = findCustom(c.metadata.c_str()), *stored = findStored(c.file); const bool known = c.temp.length() && isKnown(fx, c);
  if (!fx) fx = stored ? stored : findUnused();              // stored: the file got another effect name, so the effect is renamed
  const bool added = !fx; char* text = known ? nullptr : strdup(c.metadata.c_str()); if (!known && !text) return OUT_OF_MEMORY;
  if (added && (effectCount == MAX_EFFECTS || !(fx = new (std::nothrow) CustomEffect(text, renderCustomEffect)))) { free(text); return "no place for another effect at the moment"; }
  if (c.temp.length() && !WLED_FS.rename(c.temp, c.file)) { free(text); if (added) delete fx; return FILE_IN_USE; }   // replaces the old file in one step, so a power failure cannot leave half a file
  const bool replaced = stored && stored != fx; if (replaced) removeEffect(stored, false);   // fx was tried under its new name before, now it gets the file and the segments
  if (c.file.length() && fx->file.length() && fx->file != c.file) deleteFile(fx->file);   // stored under a new file name: names of effects are unique, so the old file goes
  fx->error = nullptr; withdrawReport(fx); fx->fileBytes = c.fileBytes; fx->unsaved = !c.file.length(); if (c.file.length()) fx->file = c.file;   // a version that was not stored replaces the stored one until the next restart
  c.fx = fx; const wled::EffectRef mode(fx);
  if (replaced) forSegments(stored, [&](Segment& s) { s.mode = mode; s.markForReset(); });
  if (known) return nullptr;                                 // it just goes on
  if (added) { wled::Effects::addEffect(fx); effects[effectCount++] = fx; } else { retired.push_back({const_cast<char*>(fx->data), millis()}); fx->data = text; wfxFree(fx->mod); }
  fx->mod = c.mod; c.mod = WfxModule(); fx->compileUs = c.us; fx->codeBytes = c.codeBytes; fx->codeHash = c.codeHash;
  fx->generation = ++generations; fx->status = 0; fx->strikes = 0; fx->runs = 0; fx->removed = false; fx->wanted = false; fx->lastRun = millis();
  if (crashedEffect && nameHash(fx) == crashedEffect) { if (c.temp.length() || loaded(fx->mod)) crashedEffect = 0; else fx->status = STATUS_CRASHED; }   // an upload is a new chance
  restart(fx); return nullptr;
}

// Frees the program, and what the segments that show it have allocated for it
void unloadEffect(CustomEffect* fx) { wfxFree(fx->mod); forSegments(fx, [](Segment& s) { s.deallocateData(); }); }
// Does that for some of the stored effects: they come back when they are needed
bool unload(bool (*which)(const CustomEffect*)) {
  bool any = false; for (unsigned i = 0; i < effectCount; i++) { CustomEffect* fx = effects[i]; if (loaded(fx->mod) && !fx->unsaved && which(fx)) { unloadEffect(fx); any = true; } }
  return any;
}
bool isOld(const CustomEffect* fx) { return millis() - fx->lastRun > UNLOAD_MS && isHidden(fx); }   // not if the light is off or the segment is frozen, because the effect would lose its data
bool isAny(const CustomEffect*) { return true; }
// The memory was not sufficient for a new version of c.fx, or for a new effect: frees the old version and everything that is not shown. If that
// does not help, the other stored effects go as well (all): often the new effect takes the place of the one that is shown
void makeRoom(Change& c) {
  paused = true; unload(c.all ? isAny : isHidden); CustomEffect* fx = c.fx;
  if (fx && loaded(fx->mod)) {
    c.oldFreed = true; unloadEffect(fx);
    if (fx->unsaved) { fx->codeBytes = 0; if (fx->file.length()) fx->unsaved = false; else { c.oldLost = true; fx->status = STATUS_NO_MEMORY; } }
  }
}
void loadEffect(CustomEffect* fx) {
  fx->lastLoad = millis(); uint32_t position = 0; const char* error = CANNOT_READ;
  File file = WLED_FS.open(fx->file, "r"); const size_t size = file ? file.size() : 0; FileReader read{file}; fx->fileBytes = size;
  if (size && size <= MAX_FILE) {
    const Code code = findCode(size, read); auto load = [&] { return compileFile(read, code, fx->codeHash, fx->mod, fx->compileUs, position); };
    const unsigned abi = readAbi(size, read); if (abi < WFX_OLDEST_ABI) error = OLD_INTERFACE;
    else if (code.bytes <= MAX_CODE) { fx->codeBytes = code.bytes; error = load(); if (error == OUT_OF_MEMORY && unload(isHidden)) error = load(); }
    fx->status = statusFor(error, abi, code.inFile(position), size, read, fx->function);
  } else fx->status = STATUS_REJECTED;
  fx->error = fx->status >= STATUS_REJECTED ? error : nullptr; if (fx->error) report(fx, fx->status);   // too little memory: see noteShortage()
  if (!error) { fx->generation = ++generations; fx->runs = 0; fx->lastRun = millis(); restart(fx); }   // WLED has counted the frames without the effect
}
void scanFiles() {
  File root = WLED_FS.open("/", "r");
  for (File f = root.openNextFile(); f; f = root.openNextFile()) {
    String name = f.name(); if (!name.startsWith("/")) name = "/" + name;
    if (name.endsWith(".wfx.new")) { f.close(); WLED_FS.remove(name); continue; }   // left over from an interrupted upload
    if (!name.endsWith(".wfx") || f.size() > MAX_FILE || strpbrk(name.c_str(), "<>\"\\")) continue;
    Change c(Change::ADD); FileReader read{f}; c.metadata = readMetadata(f.size(), read); c.file = name; c.fileBytes = f.size();
    if (c.metadata.length() && !wled::Effects::find(c.metadata.substring(0, strcspn(c.metadata.c_str(), "@")).c_str()) && !registerEffect(c) && !c.fx->status && readAbi(f.size(), read) < WFX_OLDEST_ABI) { c.fx->status = STATUS_TOO_OLD; c.fx->error = OLD_INTERFACE; }
  }
}

// ---------- usermod ----------
class CustomFxUsermod : public Usermod {
  std::atomic<Change*> change{nullptr};                      // handed over from the web task to the main loop

  // Lets the main loop make a change between two frames and waits for it, so a client can use the effect as soon as it has the answer.
  // Returns false if the main loop was too busy: then nothing was changed, and nothing will be
  bool handOver(Change& c) {
    c.done = false; change = &c; for (unsigned i = 0; !c.done && i < 400; i++) delay(5);
    if (change.exchange(nullptr)) return false;              // still there: taken back
    while (!c.done) delay(5);
    return true;
  }
  void make(Change& c) {                                     // main loop
    if (c.what == Change::ADD) c.error = registerEffect(c); else if (c.what == Change::REMOVE) { removeEffect(c.fx, true); memoryFreed = millis(); } else makeRoom(c);
    c.done = true;                                           // from now on c belongs to the web task again
  }

  static void sendError(AsyncWebServerRequest* r, const char* error, uint32_t position = 0, int status = 0, const char* function = "") {
    const int code = error == BUSY || error == FILE_IN_USE ? 503 : error == FILE_TOO_LARGE || error == CODE_TOO_LARGE ? 413 : error == FILE_SYSTEM_FULL || !strncmp(error, OUT_OF_MEMORY, strlen(OUT_OF_MEMORY)) ? 507 : 400;
    char msg[256]; int n = snprintf(msg, sizeof msg, "{\"error\":\"%s\",\"pos\":%u", error, (unsigned)position);
    if (status >= STATUS_TOO_OLD || *function) n += snprintf(msg + n, sizeof msg - n, ",\"status\":%d,\"function\":\"%s\"", status, function);
    snprintf(msg + n, sizeof msg - n, "}"); r->send(code, "application/json", msg);
  }
  static bool allowed(AsyncWebServerRequest* r, bool answer = true) {
    const bool trusted = isTrustedSource(r); if (trusted && correctPIN) return true;
    if (answer) r->send(trusted ? 401 : 403, "application/json", trusted ? "{\"error\":\"settings are locked: enter the PIN on the device's settings page first\"}" : "{\"error\":\"blocked: request from a foreign page\"}");
    return false;
  }
  static bool isOn(AsyncWebServerRequest* r, const char* name) { return r->hasArg(name) && r->arg(name) != "0"; }
  static String fileName(AsyncWebServerRequest* r) {         // for a new file: only letters, digits, - and _
    String n = r->arg("name"); if (n.endsWith(".wfx")) n = n.substring(0, n.length() - 4);
    for (unsigned i = 0; i < n.length(); i++) if (!isalnum(n[i]) && n[i] != '-' && n[i] != '_') return String();
    return n.length() && n.length() < 28 && n.indexOf("wsec") < 0 ? "/" + n + ".wfx" : String();
  }

  // ---------- uploads ----------
  // The data of a request while it arrives: in RAM, or with "save" in a temporary file. A client may repeat a request over a second connection
  // while the first one is still running, so each has its own file. The server frees this object together with the request
  struct Body { const char* error; size_t received; int8_t slot; uint8_t tries; uint8_t data[4]; };   // slot: number of the file, -1: none
  static inline uint8_t usedSlots = 0, receiving = 0;        // one bit each, only for the web task. receiving: still waiting for data
  static String tempName(int slot) { return "/upload" + String(slot) + ".wfx.new"; }

  static void discardFile(AsyncWebServerRequest* r) {        // also when the connection ends too early
    Body* b = (Body*)r->_tempObject; if (!b || b->slot < 0) return;
    WfxLimitPause pause; const String name = tempName(b->slot); r->_tempFile.close(); if (WLED_FS.exists(name)) WLED_FS.remove(name);   // it does not exist any more if the effect was stored
    usedSlots &= ~(1 << b->slot); receiving &= usedSlots; b->slot = -1;
  }
  // First piece of an upload: checks everything that is known already. Errors are kept for upload(), which sends the answer when all data has arrived
  static void beginBody(AsyncWebServerRequest* r, size_t total) {
    const bool save = isOn(r, "save"); int slot = 0; while (usedSlots >> slot & 1) slot++;
    const char* error = !allowed(r, false) ? "not allowed" : total > MAX_FILE ? FILE_TOO_LARGE : !save ? nullptr : !fileName(r).length() ? "bad file name" : slot >= int(MAX_UPLOADS) ? BUSY :
                        WLED_FS.usedBytes() + total + SPARE_BYTES > WLED_FS.totalBytes() ? FILE_SYSTEM_FULL : nullptr;
    Body* b = (Body*)wfxTempAlloc(sizeof(Body) + (error || save ? 0 : total));
    if (!b) { b = (Body*)malloc(sizeof(Body)); error = OUT_OF_MEMORY; if (!b) return; }
    r->_tempObject = b; b->error = error; b->received = 0; b->slot = -1; b->tries = 0; if (error || !save) return;
    r->_tempFile = WLED_FS.open(tempName(slot), "w"); if (!r->_tempFile) { b->error = FILE_SYSTEM_FULL; return; }
    b->slot = slot; usedSlots |= 1 << slot; receiving |= 1 << slot; r->onDisconnect([r] { discardFile(r); });
  }
  static void receive(AsyncWebServerRequest* r, uint8_t* data, size_t length, size_t index, size_t total) {
    WfxLimitPause pause; if (!index && !r->_tempObject) beginBody(r, total);   // erasing a part of the flash takes 50 ms
    Body* b = (Body*)r->_tempObject; if (!b || b->error) return;
    if (index != b->received || length > total - index) { b->error = CANNOT_READ; return; }   // the server does not do that
    b->received += length;
    if (b->slot < 0) memcpy(b->data + index, data, length); else if (r->_tempFile.write(data, length) != length) { b->error = FILE_SYSTEM_FULL; discardFile(r); }
  }

  // Checks a module that has arrived and translates it, but not if this code is running already. Returns an error or nullptr.
  // mayUnload: other effects can be interrupted if the memory is not sufficient
  const char* prepare(Body& body, bool interpret, bool mayUnload, Change& c, uint32_t& position) {
    const size_t size = body.received; File file; if (c.temp.length()) { file = WLED_FS.open(c.temp, "r"); if (!file || file.size() != size) return FILE_SYSTEM_FULL; }   // the last data is written by close(), which does not report errors
    FileReader fromFile{file}; MemoryReader fromMemory{body.data, size}; auto read = [&](size_t at, void* to, size_t n) { return file ? fromFile(at, to, n) : fromMemory(at, to, n); };
    c.metadata = readMetadata(size, read); if (!c.metadata.length()) return "metadata missing or with forbidden characters";
    const Code code = findCode(size, read); if (code.bytes > MAX_CODE) return CODE_TOO_LARGE;
    const unsigned abi = readAbi(size, read); if (abi < WFX_OLDEST_ABI) { c.status = STATUS_TOO_OLD; return OLD_INTERFACE; }
    if (!hashCode(code, read, c.codeHash)) return CANNOT_READ;
    c.codeBytes = code.bytes;
    RegistryGuard guard(500); if (!guard.ok) return BUSY;
    CustomEffect *fx = findCustom(c.metadata.c_str()), *stored = findStored(c.file);
    if (!fx && wled::Effects::find(c.metadata.substring(0, strcspn(c.metadata.c_str(), "@")).c_str())) return "a built-in effect has this name";
    if (!fx && !stored && !isPlaceLeft()) return "too many custom effects";
    if (file && !interpret && isKnown(fx, c)) return nullptr;
    Change room(Change::MAKE_ROOM); room.fx = fx ? fx : stored; guard.release();
    if (!file) { memmove(body.data + code.gapAt, body.data + code.gapAt + code.gap, code.bytes - code.gapAt); body.received = code.bytes; }   // this function can be called again
    auto translate = [&] { WfxLimitPause pause; const char* error = file ? compileFile(fromFile, code, c.codeHash, c.mod, c.us, position, interpret) : checkMemory(compileModule(body.data, code.bytes, c.mod, c.us, position, interpret), c.mod, c.fileBytes);
      MemoryReader withoutGap{body.data, code.bytes};
      c.status = file ? statusFor(error, abi, code.inFile(position), size, fromFile, c.function) : statusFor(error, abi, position, code.bytes, withoutGap, c.function);
      position = code.inFile(position); return error; };
    const char* error = translate();
    for (int step = 0; step < 2 && error == OUT_OF_MEMORY && mayUnload; step++) { room.all = step; if (handOver(room)) error = translate(); }
    return error != OUT_OF_MEMORY || !room.oldFreed ? error : room.oldLost ? OLD_IS_LOST : OLD_COMES_BACK;
  }
  // All data has arrived
  void upload(AsyncWebServerRequest* r) {
    if (!allowed(r)) return;
    Body* body = (Body*)r->_tempObject; Change c(Change::ADD); uint32_t position = 0; if (!body) { sendError(r, "no module in the request"); return; }
    c.fileBytes = r->contentLength();
    if (body->slot >= 0) { { WfxLimitPause pause; r->_tempFile.close(); } c.file = fileName(r); c.temp = tempName(body->slot); receiving &= ~(1 << body->slot); }
    const bool again = body->tries < 4, others = again && receiving;   // the memory that other uploads need is free in a moment
    const char* error = body->error ? body->error : prepare(*body, isOn(r, "vm"), !others, c, position);
    if (!error) error = handOver(c) ? c.error : BUSY;
    wfxFree(c.mod);                                          // empty if the effect got it
    const bool later = !body->error && ((error == FILE_IN_USE && again) || (error == OUT_OF_MEMORY && others));   // somebody is downloading the old file. That and other uploads only go on when this function has ended, so it is called again
    if (later) body->tries++; else { discardFile(r); r->_tempObject = nullptr; wfxTempFree(body); }
    paused = false; memoryFreed = millis();                    // now all the memory is free again
    if (later) { r->deferResponse(); return; }
    if (error) { sendError(r, error, position, c.status, c.function); return; }
    char msg[256]; snprintf(msg, sizeof msg, "{\"name\":\"%.*s\",\"wasm\":%u,\"code\":%u,\"us\":%u,\"stack\":%u,\"id\":%d}", (int)min(strcspn(c.metadata.c_str(), "@"), size_t(120)), c.metadata.c_str(),
                            (unsigned)c.fileBytes, (unsigned)c.fx->mod.codeBytes, (unsigned)c.fx->compileUs, (unsigned)c.fx->mod.maxStack, wled::Effects::indexOf(c.fx));
    r->send(200, "application/json", msg);
  }
  static void list(AsyncWebServerRequest* r) {
    RegistryGuard guard(500); if (!guard.ok) { sendError(r, BUSY); return; }
    AsyncResponseStream* o = r->beginResponseStream("application/json");
    o->printf("{\"abi\":%u,\"arch\":\"" CONFIG_IDF_TARGET "\",\"engine\":\"%s\",\"heap\":%u,\"exec\":%u,\"fx\":[", WFX_ABI, WFX_COMPILER ? "compiler" : "interpreter", (unsigned)ESP.getFreeHeap(), (unsigned)heap_caps_get_free_size(MALLOC_CAP_EXEC));
#ifdef WFX_BENCH
    o->printf("],\"longest\":%u,\"fx\":[", (unsigned)longestUs); longestUs = 0;   // the second "fx" wins
#endif
    bool first = true;
    for (unsigned i = 0; i < effectCount; i++) {
      CustomEffect* f = effects[i]; if (f->removed) continue; auto name = f->name();
      String stored = f->file.length() ? f->file.substring(1, f->file.length() - 4) : String();   // the value for ?name=
      const int status = f->status ? f->status : f->noMemoryAt && millis() - f->noMemoryAt < 1000 ? WFX_NO_MEMORY : 0;   // in some segments it can still be running
      o->printf("%s{\"name\":\"%.*s\",\"id\":%d,\"file\":\"%s\",\"saved\":%s,\"wasm\":%u,\"code\":%u,\"us\":%u,\"static\":%u,\"stack\":%u,\"status\":%d,\"runs\":%u,\"avg\":%.1f", first ? "" : ",", (int)name.size(), name.data(), wled::Effects::indexOf(f), stored.c_str(), f->unsaved ? "false" : "true", (unsigned)f->fileBytes,
                (unsigned)f->mod.codeBytes, (unsigned)f->compileUs, (unsigned)f->mod.heapBase, (unsigned)f->mod.maxStack, status, (unsigned)f->runs, f->averageCycles / float(ESP.getCpuFreqMHz()));
      if (const char* error = f->error) o->printf(",\"error\":\"%s\",\"function\":\"%s\"", error, f->function);
      o->print("}");
      first = false;
    }
    o->print("]}"); r->send(o);
  }

 public:
  void setup() override {
    esp_reset_reason_t reason = esp_reset_reason(); bool crash = reason == ESP_RST_PANIC || reason == ESP_RST_INT_WDT || reason == ESP_RST_TASK_WDT || reason == ESP_RST_WDT;
    if (crash && crashMark.magic == CRASH_MAGIC) crashedEffect = crashMark.effect;
    crashMark.magic = 0;
    registryLock = xSemaphoreCreateMutex(); if (!registryLock) return;
    wfxSomebodyWaits = [] { return strip.isSuspended(); };
    scanFiles();
#ifdef WFX_BENCH
    wfxBenchSetup();
#endif
    server.on("/wfx/file", HTTP_GET, [](AsyncWebServerRequest* r) {
      RegistryGuard guard(500); if (!guard.ok) { sendError(r, BUSY); return; }
      const CustomEffect* fx = findStored("/" + r->arg("name") + ".wfx"); const String f = fx ? fx->file : String(); guard.release();
      if (f.length() && WLED_FS.exists(f)) r->send(WLED_FS, f, "application/octet-stream"); else r->send(404, "application/json", "{\"error\":\"no such file\"}");
    });
    server.on("/wfx/delete", HTTP_POST, [this](AsyncWebServerRequest* r) {
      if (!allowed(r)) return;
      Change c(Change::REMOVE); RegistryGuard guard(500); if (!guard.ok) { sendError(r, BUSY); return; }
      if (r->hasArg("effect")) { c.fx = findCustom(r->arg("effect").c_str()); if (c.fx && (c.fx->removed || c.fx->file.length())) c.fx = nullptr; }   // by the name of the effect: only if it is not stored
      else c.fx = findStored("/" + r->arg("name") + ".wfx");
      guard.release(); if (!c.fx) { r->send(404, "application/json", "{\"error\":\"no such effect\"}"); return; }
      if (handOver(c)) r->send(200, "application/json", "{\"ok\":true}"); else sendError(r, BUSY);
    });
    server.on("/wfx", HTTP_GET, list);
    server.on("/wfx", HTTP_POST, [this](AsyncWebServerRequest* r) { upload(r); }, nullptr, receive);
  }
  // WLED's state is about to be sent: it can take one error, in the same place as those of errorFlag
  void addToJsonState(JsonObject& state) override {
    const int other = state["error"] | 0; const uint8_t error = pendingError;   // 8 and 90 are less exact names for the same event
    if (error && (!other || other == ERR_NORAM || (other == ERR_SYS_REBOOT && error == ERR_FX_CRASHED)) && pendingError.exchange(0)) state["error"] = error;
  }
  void loop() override {                                     // same task as the effects, so nothing is running here
    if (!registryLock) return;
    if (change.load() && !strip.isSuspended()) {             // suspended: a request is changing segments
      RegistryGuard guard(20); if (!guard.ok) return;        // the list is just being read: next time
      if (Change* c = change.exchange(nullptr)) make(*c);
    }
    for (unsigned i = 0; i < effectCount && !paused; i++) if (effects[i]->wanted) {
      CustomEffect* fx = effects[i]; const uint32_t now = millis(), age = now - fx->lastLoad; fx->wanted = false;
      if (fx->status && !unload(isHidden) && age < RETRY_MS && age < now - memoryFreed) continue;   // the memory is still full
      loadEffect(fx); break;
    }
    unload(isOld); deleteObsolete();
    freeRetired();
#ifdef WFX_BENCH
    wfxBenchLoop();
#endif
  }
};
CustomFxUsermod customFx;

}  // namespace

#ifdef WFX_BENCH
static CustomEffect* asCustom(const wled::Effect* e) { for (unsigned i = 0; i < effectCount; i++) if (effects[i] == e) return effects[i]; return nullptr; }
bool wfxPrepare(const wled::Effect* e) { CustomEffect* fx = asCustom(e); if (fx && !loaded(fx->mod) && !fx->status) loadEffect(fx); if (fx) fx->lastRun = millis(); return !fx || (loaded(fx->mod) && !fx->status); }
int  wfxStatus(const wled::Effect* e) { CustomEffect* fx = asCustom(e); return fx ? fx->status : 0; }
#endif
REGISTER_USERMOD(customFx);
