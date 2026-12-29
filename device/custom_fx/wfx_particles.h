// wfx_particles.h - the loops of WLED's particle system for custom effects, used on the device and in the simulator.
//
// The ParticleSystem2D or ParticleSystem1D of a custom effect (prelude/wled_particles.h) lives in the memory of the effect. Work on all of
// its particles would be slow in there, so it runs here, with WLED's own functions for each particle: the pictures are the same.
//
// Every number and every address in the memory of the effect is untrusted and may be anything. WLED's class trusts its members, therefore
// it is never used in place: each call builds a new object from checked values. Particles are drawn only where WLED's functions stay
// inside of the picture, and all loops look at the time limit.
//
// The file that includes this one defines before:  void wfxCheckTime()   leaves the effect if it takes too long
//                                                  bool wfxTimeShort()   is half of the time for this frame over?
//                                                  bool wfxStackFor(n)   room for n more bytes on the stack?
#pragma once
#include "FXparticleSystem.h"

// Members of both classes in the memory of the effect. The layout is part of the ABI (PARTICLE_FIELDS in abi.mjs)
struct WfxParticles {
  uint32_t particles, flags, sources, advanced, sizes, dataEnd;         // addresses; advanced and sizes: 0 = the system has none
  int32_t  maxX, maxY, maxXpixel, maxYpixel;                            // 1D: without the Y values
  uint32_t numSources, usedParticles;
  uint8_t  perParticleSize, settings, particlesize, motionBlur, smearBlur; int8_t gforce; uint8_t gforcecounter, forcecounter, wallHardness, wallRoughness;
  uint16_t collisionHardness, particleHardRadius, collisionStartIdx;
  uint32_t numParticles, emitIndex, picture;                            // picture: buffer for strips that are shown on a matrix, 0 = none
  uint8_t  fire, firstSlice, reserved[10];                              // fire: brightness of the flames, 0 = normal colors; firstSlice: see wfxCollisions()
};
static_assert(sizeof(WfxParticles) == 88, "ABI: particle system");
enum WfxParticleOperation : uint32_t { WFX_PS_UPDATE, WFX_PS_FIRE, WFX_PS_EMIT, WFX_PS_FORCE, WFX_PS_FRICTION };
constexpr uint32_t WFX_PARTICLES_2D = 2048, WFX_PARTICLES_1D = 2600;    // most particles, on all chips (WLED allows half of it on an ESP32-S2)

struct WfxMemory {                                                      // memory of the effect
  uint8_t* start; uint32_t bytes, call;                                 // call: SEGENV.call, the effect may have changed it
  // An array of the effect, nullptr if it is not completely inside. The number of elements is limited by the caller
  template <class T> T* array(uint32_t address, uint32_t count) const {
    return address % alignof(T) == 0 && address <= bytes && count * sizeof(T) <= bytes - address ? reinterpret_cast<T*>(start + address) : nullptr;
  }
  // A copy of a source. Effects also keep them behind other data, at addresses that are not aligned
  template <class T> bool copy(uint32_t address, T& to) const {
    const uint8_t* from = array<uint8_t>(address, sizeof(T));
    if (from) memcpy(&to, from, sizeof(T));
    return from;
  }
};
// The largest position is where the walls are. Effects may move them (PartSys->maxY = ...), for WLED's functions only 0 and less would be a problem
static inline int32_t wfxWall(int32_t position) { return constrain(position, 1, (1 << 24) - 1); }
// So many elements of the arrays are used
static inline uint32_t wfxUsed(const WfxParticles& o) { return min(o.numParticles, max(o.usedParticles, uint32_t(o.collisionStartIdx) + 1)); }
struct WfxCall {                                                        // soft particles look at SEGMENT.call
  const uint32_t before = SEGMENT.call;
  explicit WfxCall(uint32_t call) { SEGMENT.call = call; }
  ~WfxCall() { SEGMENT.call = before; }                                 // not if the time is over; then the host takes the number of the effect anyway
};

// sprayEmit() of WLED looks for a free particle, starting behind the last new one. If all are in use, it looks at each of them in vain, and effects that emit
// hundreds of particles in one frame need more time for this than for everything else (PS Fireworks: up to 145 ms). This is the same search as a short loop.
// Result: is there one? Then `last` is the number before it, so that sprayEmit() finds it at once; otherwise it is what WLED leaves there
template <class Particle> static bool WLED_O2_ATTR wfxFindFree(const Particle* particles, uint32_t used, uint32_t& last) {
  if (!used) return false;
  if (last >= used) last = used - 1;
  auto search = [](const Particle* p, const Particle* end) { while (p < end && p->ttl) p++; return p; };
  const Particle *const end = particles + used, *const start = particles + last + 1, *p = search(start, end);
  if (p == end && (p = search(particles, start)) == start) return false;
  last = (p > particles ? p - particles : used) - 1;
  return true;
}

// handleCollisions() of WLED looks at one slice of the picture after the other. This makes the list of particles for each slice and hands it to `pairs`.
// Particles that find no room in a list are the first ones in the next frame: `first` keeps their number.
//
// WLED compares each particle with all others of the slice. If hundreds of them are at the same place, one frame can take 80 ms and more, and the
// effect would be stopped. So collisions end here when half of the time for a frame is over, and the next frame starts with the next slice (`firstSlice`)
template <class System, class Pairs>
static void WLED_O2_ATTR wfxCollisions(const System& ps, uint16_t& first, uint8_t& firstSlice, int sliceWidth, int32_t overlap, uint32_t most, Pairs pairs) {
  const uint32_t used = ps.usedParticles;
  uint32_t slices = (ps.maxX + (sliceWidth - 1)) / sliceWidth;
  if (used < most) { slices = 1; sliceWidth = ps.maxX + 1; }
  if (!wfxStackFor(most * sizeof(uint16_t))) return;
  uint16_t list[most];
  uint32_t next = hw_random16(used), index = first, slice = firstSlice < slices ? firstSlice : 0;
  firstSlice = 0;
  for (uint32_t left = slices; left; left--, slice = slice + 1 < slices ? slice + 1 : 0) {
    if (wfxTimeShort()) { firstSlice = min(slice, uint32_t(255)); break; }
    const int32_t from = slice * sliceWidth - overlap, to = from + sliceWidth + (overlap << 1);
    uint32_t count = 0;
    for (uint32_t i = 0; i < used; i++) {
      const auto& p = ps.particles[index];
      if (p.ttl > 0 && p.x >= from && p.x <= to && !ps.particleFlags[index].outofbounds && ps.particleFlags[index].collide) {
        if (count >= most) { next = index; break; }
        list[count++] = index;
      }
      if (++index >= used) index = 0;
    }
    pairs(list, count);
  }
  first = next;
}

#ifndef WLED_DISABLE_PARTICLESYSTEM2D
struct WfxParticles2D {                                                 // friend of ParticleSystem2D
  // One call of an effect. Result: number of the new particle for WFX_PS_EMIT, -1 if there is none
  static int32_t run(const WfxMemory& memory, uint32_t operation, uint32_t object, uint32_t a, uint32_t b) {
    WfxParticles* o = memory.array<WfxParticles>(object, 1); ParticleSystem2D ps; int32_t result = 0; const WfxCall call(memory.call);
    if (!o || !open(memory, *o, ps)) return -1;
    switch (operation) {
      case WFX_PS_UPDATE:   update(ps, o->firstSlice); break;
      case WFX_PS_FIRE:     ps.fireParticleupdate(); draw(ps); break;
      case WFX_PS_EMIT: {
        PSsource source;
        if (!memory.copy(a, source)) return -1;
        result = wfxFindFree(ps.particles, ps.usedParticles, ps.emitIndex) ? ps.sprayEmit(source) : -1;
        break;
      }
      case WFX_PS_FORCE:    if (ps.usedParticles) ps.applyForce(int8_t(a), int8_t(b)); break;
      case WFX_PS_FRICTION: ps.applyFriction(int32_t(a)); break;
      default: return -1;
    }
    o->emitIndex = ps.emitIndex; o->collisionStartIdx = ps.collisionStartIdx; o->particleHardRadius = ps.particleHardRadius;
    o->gforcecounter = ps.gforcecounter; o->forcecounter = ps.forcecounter;
    return result;
  }

private:
  // Fills WLED's object. Everything that decides about an address is checked; the other values only change the picture
  static bool open(const WfxMemory& memory, const WfxParticles& o, ParticleSystem2D& ps) {
    static_assert(sizeof(PSparticle) == 10 && sizeof(PSparticleFlags) == 1 && sizeof(PSadvancedParticle) == 2 && sizeof(PSsizeControl) == 7 && sizeof(PSsource) == 20, "ABI: particles 2D");
    uint32_t width = o.maxXpixel + 1, height = o.maxYpixel + 1;
    if (width - 1 >= UINT16_MAX || height - 1 >= UINT16_MAX || width * height > SEG_W * SEG_H) { width = SEG_W; height = SEG_H; }   // the segment got smaller
    if (o.numParticles > WFX_PARTICLES_2D || width * height > SEGMENT.length()) return false;
    ps.numParticles = o.numParticles; ps.usedParticles = min(o.usedParticles, o.numParticles); ps.collisionStartIdx = o.collisionStartIdx < o.numParticles ? o.collisionStartIdx : 0;
    const uint32_t count = wfxUsed(o);
    ps.particles = memory.array<PSparticle>(o.particles, count); ps.particleFlags = memory.array<PSparticleFlags>(o.flags, count);
    ps.advPartProps = o.advanced ? memory.array<PSadvancedParticle>(o.advanced, count) : nullptr;
    ps.advPartSize = o.sizes && o.advanced ? memory.array<PSsizeControl>(o.sizes, count) : nullptr;
    if (!ps.particles || !ps.particleFlags || (o.advanced && !ps.advPartProps) || (o.sizes && !ps.advPartSize)) return false;
    ps.emitIndex = o.emitIndex; ps.sources = nullptr; ps.numSources = 0; ps.PSdataEnd = nullptr; ps.framebuffer = SEGMENT.wfxPixels();
    ps.maxXpixel = width - 1; ps.maxYpixel = height - 1; ps.maxX = wfxWall(o.maxX); ps.maxY = wfxWall(o.maxY);
    ps.perParticleSize = o.perParticleSize; ps.particlesettings.asByte = o.settings; ps.particlesize = o.particlesize;
    ps.particleHardRadius = min(uint32_t(o.particleHardRadius), uint32_t(PS_P_MINHARDRADIUS + ((255 * 52) >> 6)));   // the largest one that WLED uses
    ps.motionBlur = o.motionBlur; ps.smearBlur = o.smearBlur; ps.wallHardness = o.wallHardness; ps.wallRoughness = o.wallRoughness; ps.fireIntesity = o.fire;
    ps.collisionHardness = min(int(o.collisionHardness), 256); ps.gforce = o.gforce; ps.gforcecounter = o.gforcecounter; ps.forcecounter = o.forcecounter;
    return true;
  }

  static void update(ParticleSystem2D& ps, uint8_t& firstSlice) {
    if (ps.particlesettings.useGravity) ps.applyGravity();
    if (ps.advPartSize) for (uint32_t i = 0; i < ps.usedParticles; i++) if (!ps.updateSize(&ps.advPartProps[i], &ps.advPartSize[i])) ps.particles[i].ttl = 0;
    if (ps.particlesettings.useCollisions) collide(ps, firstSlice);
    for (uint32_t i = 0; i < ps.usedParticles; i++) ps.particleMoveUpdate(ps.particles[i], ps.particleFlags[i], nullptr, ps.advPartProps ? &ps.advPartProps[i] : nullptr);
    draw(ps);
  }

  static void WLED_O2_ATTR collide(ParticleSystem2D& ps, uint8_t& firstSlice) {
    const bool sized = ps.perParticleSize && ps.advPartProps;
    const uint32_t distance = ps.particleHardRadius << 1, limit = distance * distance;
    wfxCollisions(ps, ps.collisionStartIdx, firstSlice, 6 * PS_P_RADIUS, sized ? 512 : distance, max(uint32_t(50), (ps.usedParticles + 1) / 2), [&](const uint16_t* list, uint32_t count) {
      for (uint32_t i = 0; i < count && !wfxTimeShort(); i++) {
        PSparticle& one = ps.particles[list[i]];
        for (uint32_t j = i + 1; j < count; j++) {
          PSparticle& two = ps.particles[list[j]];
          uint32_t close = limit; int32_t mass1 = 0, mass2 = 0;           // 0: both have the same mass
          if (sized) {
            const uint32_t size1 = ps.advPartProps[list[i]].size, size2 = ps.advPartProps[list[j]].size;
            const uint32_t near = (PS_P_MINHARDRADIUS << 1) + (((size1 + size2) * 52) >> 6), area1 = (PS_P_RADIUS + size1) * (PS_P_RADIUS + size1), area2 = (PS_P_RADIUS + size2) * (PS_P_RADIUS + size2);
            close = near * near; mass1 = (area2 << 8) / (area1 + area2); mass2 = (area1 << 8) / (area1 + area2);
          }
          const int32_t dx = (two.x + two.vx) - (one.x + one.vx);
          if (uint32_t(dx * dx) >= close) continue;
          const int32_t dy = (two.y + two.vy) - (one.y + one.vy);
          if (uint32_t(dy * dy) < close) ps.collideParticles(one, two, dx, dy, close, mass1, mass2);
        }
      }
    });
  }

  // Is every pixel inside after WLED has moved it to the other side? renderLargeParticle() adds or subtracts the width only once, the function for
  // particles of up to 2 pixels does not expect any that are farther outside than half a pixel. last: number of the last pixel
  static bool canWrap(int32_t position, int32_t last, uint32_t size) {
    if (size < 2) return position >= -PS_P_HALFRADIUS && position < ((last + 1) << PS_P_RADIUS_SHIFT) + PS_P_HALFRADIUS;
    const int32_t radius = int32_t(size + PS_P_RADIUS + 1) >> PS_P_RADIUS_SHIFT, center = position >> PS_P_RADIUS_SHIFT;
    return center - radius > -last - 2 && center + radius <= 2 * last + 1;
  }

  static void draw(ParticleSystem2D& ps) {
    const uint32_t pixels = (ps.maxXpixel + 1) * (ps.maxYpixel + 1);
    if (!ps.framebuffer) return;
    if (ps.motionBlur) for (uint32_t i = 0; i < pixels; i++) ps.framebuffer[i] = fast_color_scale(ps.framebuffer[i], ps.motionBlur);
    else memset(ps.framebuffer, 0, pixels * sizeof(uint32_t));
    const PSsettings2D set = ps.particlesettings; const TBlendType blend = set.colorByAge ? LINEARBLEND_NOWRAP : LINEARBLEND;
    // WLED's functions get a copy of each particle: the arrays of the effect may overlap, but nothing may change between the checks here and the drawing
    ParticleSystem2D one = ps; PSparticle p = {}; PSadvancedParticle props = {}; PSsizeControl control = {};
    one.particles = &p; one.advPartProps = ps.advPartProps ? &props : nullptr; one.advPartSize = ps.advPartSize ? &control : nullptr;
    for (uint32_t i = 0; i < ps.usedParticles; i++) {
      if (!ps.particles[i].ttl || ps.particleFlags[i].outofbounds) continue;
      wfxCheckTime();
      CRGBW color; uint32_t brightness; p = ps.particles[i];
      if (ps.advPartProps) props = ps.advPartProps[i];
      if (ps.advPartSize) control = ps.advPartSize[i];
      if (ps.fireIntesity) {
        brightness = min(uint32_t(p.ttl) * (3 + (ps.fireIntesity >> 5)) + 5, uint32_t(255));
        color = ColorFromPalette(SEGPALETTE, brightness, 255, LINEARBLEND_NOWRAP);
      } else {
        brightness = min(p.ttl << 1, 255);
        color = ColorFromPalette(SEGPALETTE, p.hue, 255, blend);
        if (p.sat < 255) { CHSV32 hsv = color; hsv.s = min(hsv.s, p.sat); hsv2rgb_spectrum(hsv, color); }
      }
      uint32_t width = ps.perParticleSize && ps.advPartProps ? 1 + props.size : ps.particlesize, height = width;
      if (width > 1 && ps.advPartSize && control.asymmetry) {                 // as in renderLargeParticle(), which draws all of these
        ps.getParticleXYsize(&props, &control, width, height);
        width = max(width, uint32_t(2)); height = max(height, uint32_t(2));
      }
      const bool wideX = set.wrapX && !canWrap(p.x, ps.maxXpixel, width), wideY = set.wrapY && !canWrap(p.y, ps.maxYpixel, height);
      if (!wideX && !wideY) { one.renderParticle(0, gamma8(brightness), color, set.wrapX, set.wrapY); continue; }
      const PSparticle center = p;                                          // larger than the picture: once more on each side of it, without wrapping
      for (int x = -wideX; x <= wideX; x++) for (int y = -wideY; y <= wideY; y++) {
        p.x = center.x + x * ((ps.maxXpixel + 1) << PS_P_RADIUS_SHIFT); p.y = center.y + y * ((ps.maxYpixel + 1) << PS_P_RADIUS_SHIFT);
        one.renderParticle(0, gamma8(brightness), color, set.wrapX && !wideX, set.wrapY && !wideY);
      }
    }
    if (ps.smearBlur) SEGMENT.blur2D(ps.smearBlur, ps.smearBlur, true);
  }
};
#endif

#ifndef WLED_DISABLE_PARTICLESYSTEM1D
struct WfxParticles1D {                                                 // friend of ParticleSystem1D
  static int32_t run(const WfxMemory& memory, uint32_t operation, uint32_t object, uint32_t a, uint32_t) {
    WfxParticles* o = memory.array<WfxParticles>(object, 1); ParticleSystem1D ps; int32_t result = 0; const WfxCall call(memory.call);
    if (!o || !open(memory, *o, ps)) return -1;
    switch (operation) {
      case WFX_PS_UPDATE:   update(ps, o->firstSlice); break;
      case WFX_PS_EMIT: {
        PSsource1D source;
        if (!memory.copy(a, source)) return -1;
        result = wfxFindFree(ps.particles, ps.usedParticles, ps.emitIndex) ? ps.sprayEmit(source) : -1;
        break;
      }
      case WFX_PS_FORCE:    ps.applyForce(int8_t(a)); break;
      case WFX_PS_FRICTION: ps.applyFriction(int32_t(a)); break;
      default: return -1;
    }
    o->emitIndex = ps.emitIndex; o->collisionStartIdx = ps.collisionStartIdx; o->particleHardRadius = ps.particleHardRadius;
    o->gforcecounter = ps.gforcecounter; o->forcecounter = ps.forcecounter;
    return result;
  }

private:
  static bool isMapped() {                                              // WLED draws into a buffer first and then lets setPixelColor() do the mapping
#ifndef WLED_DISABLE_2D
    return SEGMENT.is2D() && SEGMENT.map1D2D;
#else
    return false;
#endif
  }
  static bool open(const WfxMemory& memory, const WfxParticles& o, ParticleSystem1D& ps) {
    static_assert(sizeof(PSparticle1D) == 8 && sizeof(PSparticleFlags1D) == 1 && sizeof(PSadvancedParticle1D) == 3 && sizeof(PSsource1D) == 20, "ABI: particles 1D");
    uint32_t length = o.maxXpixel + 1;
    if (!isMapped()) length = min(length, uint32_t(SEGLEN));                // setSize() of the effect may be larger, the buffer for mappings has more room
    if (o.numParticles > WFX_PARTICLES_1D || length - 1 >= UINT16_MAX || (!isMapped() && length > SEGMENT.length())) return false;
    ps.numParticles = o.numParticles; ps.usedParticles = min(o.usedParticles, o.numParticles); ps.collisionStartIdx = o.collisionStartIdx < o.numParticles ? o.collisionStartIdx : 0;
    const uint32_t count = wfxUsed(o);
    ps.particles = memory.array<PSparticle1D>(o.particles, count); ps.particleFlags = memory.array<PSparticleFlags1D>(o.flags, count);
    ps.advPartProps = o.advanced ? memory.array<PSadvancedParticle1D>(o.advanced, count) : nullptr;
    ps.framebuffer = !isMapped() ? SEGMENT.wfxPixels() : o.picture ? memory.array<uint32_t>(o.picture, length) : nullptr;
    if (!ps.particles || !ps.particleFlags || (o.advanced && !ps.advPartProps)) return false;
    ps.emitIndex = o.emitIndex; ps.sources = nullptr; ps.numSources = 0; ps.PSdataEnd = nullptr;
    ps.maxXpixel = length - 1; ps.maxX = wfxWall(o.maxX);
    ps.perParticleSize = o.perParticleSize; ps.particlesettings.asByte = o.settings; ps.particlesize = o.particlesize;
    ps.particleHardRadius = min(uint32_t(o.particleHardRadius), uint32_t(PS_P_MINHARDRADIUS_1D + ((255 * 52) >> 6)));
    ps.motionBlur = o.motionBlur; ps.smearBlur = o.smearBlur; ps.wallHardness = o.wallHardness;
    ps.collisionHardness = min(int(o.collisionHardness), 256); ps.gforce = o.gforce; ps.gforcecounter = o.gforcecounter; ps.forcecounter = o.forcecounter;
    return true;
  }

  static void update(ParticleSystem1D& ps, uint8_t& firstSlice) {
    if (ps.particlesettings.useGravity) ps.applyGravity();
    if (ps.particlesettings.useCollisions) { collide(ps, firstSlice); if (ps.perParticleSize) collide(ps, firstSlice); }
    for (uint32_t i = 0; i < ps.usedParticles; i++) ps.particleMoveUpdate(ps.particles[i], ps.particleFlags[i], nullptr, ps.advPartProps ? &ps.advPartProps[i] : nullptr);
    if (ps.particlesettings.colorByPosition) {
      const uint32_t scale = (255 << 16) / ps.maxX;
      for (uint32_t i = 0; i < ps.usedParticles; i++) ps.particles[i].hue = (scale * ps.particles[i].x) >> 16;
    }
    draw(ps);
  }

  static void WLED_O2_ATTR collide(ParticleSystem1D& ps, uint8_t& firstSlice) {
    const bool sized = ps.perParticleSize && ps.advPartProps;
    const uint32_t distance = ps.particleHardRadius << 1;
    uint32_t close = max(uint32_t(2 * PS_P_MAXSPEED), sized ? uint32_t(512 * 52) >> 6 : distance); close *= close;
    wfxCollisions(ps, ps.collisionStartIdx, firstSlice, 64 * PS_P_RADIUS_1D, sized ? 512 : distance + 2 * PS_P_MAXSPEED, max(uint32_t(50), (ps.usedParticles + 1) / 4), [&](const uint16_t* list, uint32_t count) {
      for (uint32_t i = 0; i < count && !wfxTimeShort(); i++) {
        for (uint32_t j = i + 1; j < count; j++) {
          const int32_t dx = ps.particles[list[j]].x - ps.particles[list[i]].x;
          if (uint32_t(dx * dx) <= close) ps.collideParticles(list[i], list[j], dx, distance);
        }
      }
    });
  }

  // As in 2D; here WLED draws one more pixel on both sides
  static bool canWrap(int32_t position, int32_t last, uint32_t size) {
    if (size < 2) return position >= -PS_P_HALFRADIUS_1D && position < ((last + 1) << PS_P_RADIUS_SHIFT_1D) + PS_P_HALFRADIUS_1D;
    const int32_t radius = (int32_t(size + PS_P_RADIUS_1D + 1) >> PS_P_RADIUS_SHIFT_1D) + 1, center = position >> PS_P_RADIUS_SHIFT_1D;
    return center - radius > -last - 2 && center + radius <= 2 * last + 1;
  }

  static void draw(ParticleSystem1D& ps) {
    const uint32_t length = ps.maxXpixel + 1;
    if (!ps.framebuffer) return;
    if (ps.motionBlur) for (uint32_t i = 0; i < length; i++) ps.framebuffer[i] = fast_color_scale(ps.framebuffer[i], ps.motionBlur);
    else memset(ps.framebuffer, 0, length * sizeof(uint32_t));
    const PSsettings1D set = ps.particlesettings; const TBlendType blend = set.colorByAge || set.colorByPosition ? LINEARBLEND_NOWRAP : LINEARBLEND;
    ParticleSystem1D one = ps; PSparticle1D p = {}; PSadvancedParticle1D props = {};   // a copy of each particle as in 2D
    one.particles = &p; one.advPartProps = ps.advPartProps ? &props : nullptr;
    for (uint32_t i = 0; i < ps.usedParticles; i++) {
      if (!ps.particles[i].ttl || ps.particleFlags[i].outofbounds) continue;
      wfxCheckTime();
      p = ps.particles[i];
      if (ps.advPartProps) props = ps.advPartProps[i];
      const uint32_t brightness = min(p.ttl << 1, 255);
      CRGBW color = ColorFromPalette(SEGPALETTE, p.hue, 255, blend);
      if (ps.advPartProps && props.sat < 255) { CHSV32 hsv = color; hsv.s = props.sat; hsv2rgb_spectrum(hsv, color); }
      const uint32_t size = ps.perParticleSize && ps.advPartProps ? 1 + props.size : ps.particlesize;
      if (!set.wrap || canWrap(p.x, ps.maxXpixel, size)) { one.renderParticle(0, gamma8(brightness), color, set.wrap); continue; }
      const int32_t center = p.x, strip = (ps.maxXpixel + 1) << PS_P_RADIUS_SHIFT_1D;
      if (abs(center) > (1 << 28)) continue;                              // far away, and the sums below stay small
      for (p.x = center - strip; p.x <= center + strip; p.x += strip) one.renderParticle(0, gamma8(brightness), color, false);
    }
    if (ps.smearBlur) SEGMENT.blur(ps.smearBlur, true);
    if (const CRGBW background = SEGCOLOR(1); background > 0) {
      // WLED's function that adds colors is not visible here: a particle of one pixel on each position does the same
      ParticleSystem1D pixel = ps; PSparticle1D dot; pixel.particles = &dot; pixel.particlesize = 0; pixel.perParticleSize = false;
      for (uint32_t i = 0; i < length; i++) { dot.x = i << PS_P_RADIUS_SHIFT_1D; pixel.renderParticle(0, 255, background, false); }
    }
    if (isMapped()) for (uint32_t i = 0; i < length; i++) { if (!(i & 63)) wfxCheckTime(); SEGMENT.setPixelColor(int(i), ps.framebuffer[i]); }
  }
};
#endif
