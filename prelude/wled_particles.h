// wled_particles.h - WLED's particle system for custom effects: ParticleSystem2D and ParticleSystem1D
//
// Second part of the API, behind wled_fx.h. The compiler reads it only if the text of an effect contains one of the two names.
// Names, default arguments and behaviour are those of WLED's FXparticleSystem.h: effects of FX.cpp compile without changes.
//
// The particles are in the memory of the effect. Work on all of them (moving, collisions, drawing) is done by the host functions
// ps2d and ps1d, which call WLED's own code (device/custom_fx/wfx_particles.h). Everything for a single particle is here.
//
// Particle system by DedeHai (Damian Schneider), EUPL 1.2. Parts of the code below and most descriptions are taken from it.
#pragma once

// operation: 0 update, 1 fire, 2 emit from the source at address a, 3 force (a, b), 4 friction a
WFX_IMPORT(ps2d) int32_t wfx_ps2d(uint32_t operation, void *system, uint32_t a, uint32_t b);
WFX_IMPORT(ps1d) int32_t wfx_ps1d(uint32_t operation, void *system, uint32_t a, uint32_t b);

// ---------------------------------------------------------------------------------------------------------------------
/// @group Particles 2D
// ---------------------------------------------------------------------------------------------------------------------
/// largest speed of a particle (vx, vy)
#define PS_P_MAXSPEED 120
/// limits a speed to -PS_P_MAXSPEED..PS_P_MAXSPEED
WFX_FN int32_t limitSpeed(const int32_t speed) { return speed > PS_P_MAXSPEED ? PS_P_MAXSPEED : (speed < -PS_P_MAXSPEED ? -PS_P_MAXSPEED : speed); }

// change of the speed by a force in 1/16 per frame. Small forces work only in some of the frames, which the counter selects
inline int32_t wfxForce(const int8_t force, uint8_t &counter) {
  if (force == 0) return 0;
  const int32_t strength = abs(force);
  if (strength >= 16) return force / 16;
  counter += strength;
  if (counter <= 15) return 0;
  counter -= 16;
  return force < 0 ? -1 : 1;
}
/// @hidden
inline uint8_t calculateEllipseBrightness(int32_t dx, int32_t dy, int32_t rxsq, int32_t rysq, uint8_t maxBrightness) {
  const uint32_t distance = ((uint32_t)(dx * dx) << 8) / rxsq + ((uint32_t)(dy * dy) << 8) / rysq;
  return distance >= 256 ? 0 : (maxBrightness * (256 - distance)) >> 8;
}
// false if the particle has left the picture completely
inline bool wfxInside(int32_t &position, const int32_t max, const int32_t radius, const bool wrap) {
  if ((uint32_t)position <= (uint32_t)max) return true;
  if (!wrap) return position >= -radius && position <= max + radius;
  position = position % (max + 1);
  if (position < 0) position += max + 1;
  return true;
}

/// largest number of particles of a 2D system
#define MAXPARTICLES_2D 2048
/// largest number of sources of a 2D system
#define MAXSOURCES_2D 128
/// @hidden
#define SOURCEREDUCTIONFACTOR 4
/// positions in a 2D system: 64 steps are one pixel, (0,0) is the lower left corner
#define PS_P_RADIUS 64
/// half a pixel in the units of positions
#define PS_P_HALFRADIUS (PS_P_RADIUS >> 1)
/// position >> PS_P_RADIUS_SHIFT is the number of the pixel
#define PS_P_RADIUS_SHIFT 6
/// @hidden
#define PS_P_SURFACE 12
/// smallest radius for collisions
#define PS_P_MINHARDRADIUS 64
/// particles with less hardness than this stick together
#define PS_P_MINSURFACEHARDNESS 128

/// how a source or a particle moves, for particleMoveUpdate()
union PSsettings2D {
  struct {
    /// leaves the picture on one side and comes back on the other one
    bool wrapX : 1;
    /// leaves the picture at the top or bottom and comes back on the other side
    bool wrapY : 1;
    /// bounces off the walls on the left and on the right
    bool bounceX : 1;
    /// bounces off the floor and off the ceiling
    bool bounceY : 1;
    /// dies when it leaves the picture
    bool killoutofbounds : 1;
    /// gravity: it does not bounce at the top
    bool useGravity : 1;
    /// only for the settings of the system: particles bounce off each other
    bool useCollisions : 1;
    /// the color follows the remaining life
    bool colorByAge : 1;
  };
  /// all settings as one number
  byte asByte;
};

/// a particle
struct PSparticle {
  /// position, 64 steps are one pixel
  int16_t x;
  /// height, 64 steps are one pixel
  int16_t y;
  /// remaining life in frames, 0 = dead. It fades out during the last 128 frames, so a shorter life starts dim
  uint16_t ttl;
  /// speed to the right in steps per frame, -120..120
  int8_t vx;
  /// speed upwards in steps per frame, -120..120
  int8_t vy;
  /// position in the palette
  uint8_t hue;
  /// saturation, 255 = full color
  uint8_t sat;
};

/// flags of a particle
union PSparticleFlags {
  struct {
    /// set by the system: it is outside of the picture
    bool outofbounds : 1;
    /// takes part in collisions
    bool collide : 1;
    /// does not age
    bool perpetual : 1;
    /// free for the effect
    bool custom1 : 1;
    /// free for the effect
    bool custom2 : 1;
    /// free for the effect
    bool custom3 : 1;
    /// free for the effect
    bool custom4 : 1;
    /// free for the effect
    bool custom5 : 1;
  };
  /// all flags as one number
  byte asByte;
};

/// more properties of a particle, if the system was created with advanced = true
struct PSadvancedParticle {
  /// 255 is a diameter of 10 pixels; only used while perParticleSize is true
  uint8_t size;
  /// used by applyForce() with the number of a particle
  uint8_t forcecounter;
};

/// changes of the size of a particle, if the system was created with sizecontrol = true
struct PSsizeControl {
  /// 0 = round, 255 = as asymmetrical as possible
  uint8_t asymmetry;
  /// direction of the asymmetry: 64 = higher than wide, 192 = wider than high, 0 and 128 = round
  uint8_t asymdir;
  /// size at which it stops growing
  uint8_t maxsize;
  /// size at which it stops shrinking
  uint8_t minsize;
  /// @hidden
  uint8_t sizecounter : 4;
  /// @hidden
  uint8_t wobblecounter : 4;
  /// 0..15, 8 is one step per frame
  uint8_t growspeed : 4;
  /// 0..15, 8 is one step per frame
  uint8_t shrinkspeed : 4;
  /// 0..15, how fast the direction of the asymmetry changes
  uint8_t wobblespeed : 4;
  /// it grows now
  bool grow : 1;
  /// it shrinks now
  bool shrink : 1;
  /// grows and shrinks again and again
  bool pulsate : 1;
  /// changes the direction of the asymmetry
  bool wobble : 1;
};

/// a place that emits particles
struct PSsource {
  /// shortest life of the emitted particles in frames; less than 128 starts dim
  uint16_t minLife;
  /// longest life of the emitted particles in frames
  uint16_t maxLife;
  /// position, color and speed of the source itself
  PSparticle source;
  /// flags of the source; the emitted particles get `collide`
  PSparticleFlags sourceFlags;
  /// random part of the speed of the emitted particles
  int8_t var;
  /// speed of the emitted particles to the right
  int8_t vx;
  /// speed of the emitted particles upwards
  int8_t vy;
  /// size of the emitted particles, if the system was created with advanced = true
  uint8_t size;
};

/// Particles on a matrix, see initParticleSystem2D(). Effects have a pointer to it: PartSys->update()
class ParticleSystem2D {  // the layout is part of the ABI (PARTICLE_FIELDS in abi.mjs)
 public:
  /// all particles: PartSys->particles[i]
  PSparticle *particles;
  /// flags of all particles
  PSparticleFlags *particleFlags;
  /// all sources, 0..numSources-1
  PSsource *sources;
  /// more properties of the particles, nullptr if the system was created without them
  PSadvancedParticle *advPartProps;
  /// changes of the size, nullptr if the system was created without them
  PSsizeControl *advPartSize;
  /// memory for the effect itself: the additionalbytes of initParticleSystem2D()
  uint8_t *PSdataEnd;
  /// largest position to the right
  int32_t maxX;
  /// largest position upwards
  int32_t maxY;
  /// width in pixels - 1
  int32_t maxXpixel;
  /// height in pixels - 1
  int32_t maxYpixel;
  /// number of sources: the requested number, rounded up to a multiple of 4. A small matrix gets less
  uint32_t numSources;
  /// particles[] has this many entries for the effect, living and free ones, see setUsedParticles()
  uint32_t usedParticles;
  /// every particle has its own size (advPartProps); setParticleSize() switches this off
  bool perParticleSize;
 private:
  PSsettings2D _settings;
  uint8_t _size, _motionBlur, _smearBlur;
  int8_t _gravity;
  uint8_t _gravityCounter, _forceCounter, _wallHardness, _wallRoughness;
  uint16_t _hardness, _hardRadius, _collisionStart;
  uint32_t _count, _emitIndex, _picture;
  uint8_t _fire, _firstSlice, _reserved[10];  // particles[-1] is here: effects use the result of sprayEmit() without a check

 public:
  // the constructor of WLED: there is no `new` in custom effects
  void wfxBegin(uint32_t width, uint32_t height, uint32_t numberofparticles, uint32_t numberofsources, bool isadvanced, bool sizecontrol) {
    numSources = numberofsources;
    usedParticles = _count = numberofparticles;
    setMatrixSize(width, height);
    wfxPointers(isadvanced, sizecontrol);
    setWallHardness(255);
    setWallRoughness(0);
    setGravity(0);
    setParticleSize(1);
    _motionBlur = _smearBlur = 0;
    _emitIndex = 0;
    _collisionStart = _firstSlice = 0;
    _fire = 0;
    for (uint32_t i = 0; i < _count; i++) particles[i].sat = 255;
    for (uint32_t i = 0; i < numSources; i++) {
      sources[i].source.sat = 255;
      sources[i].source.ttl = 1;
      sources[i].sourceFlags.asByte = 0;
    }
    perParticleSize = isadvanced;
  }
  void wfxPointers(bool isadvanced, bool sizecontrol) {
    particles = reinterpret_cast<PSparticle *>(this + 1);
    particleFlags = reinterpret_cast<PSparticleFlags *>(particles + _count);
    sources = reinterpret_cast<PSsource *>(particleFlags + _count);
    PSdataEnd = reinterpret_cast<uint8_t *>(sources + numSources);
    advPartProps = nullptr;
    advPartSize = nullptr;
    if (!isadvanced) return;
    advPartProps = reinterpret_cast<PSadvancedParticle *>(PSdataEnd);
    PSdataEnd = reinterpret_cast<uint8_t *>(advPartProps + _count);
    if (!sizecontrol) return;
    advPartSize = reinterpret_cast<PSsizeControl *>(PSdataEnd);
    PSdataEnd = reinterpret_cast<uint8_t *>(advPartSize + _count);
  }

  /// moves all particles, lets them collide and draws them: the last call of an effect in each frame
  void update() { wfx_ps2d(0, this, 0, 0); }
  /// like update(), with the movement and the colors of a fire
  /// @param intensity brightness of the flames. Their height follows from the life and the speed of the particles
  void updateFire(const uint8_t intensity) { _fire = intensity > 0 ? intensity : 1; wfx_ps2d(1, this, 0, 0); }
  /// takes over changes of the segment: call it at the beginning of every frame
  void updateSystem() {
    setMatrixSize(SEG_W, SEG_H);
    wfxPointers(advPartProps != nullptr, advPartSize != nullptr);
  }
  /// moves a single particle, normally the one of a source: particleMoveUpdate(PartSys->sources[0].source, PartSys->sources[0].sourceFlags, &settings)
  /// @param options how it moves; nullptr: like the particles of the system
  void particleMoveUpdate(PSparticle &part, PSparticleFlags &partFlags, PSsettings2D *options = nullptr, PSadvancedParticle *advancedproperties = nullptr) {
    if (options == nullptr) options = &_settings;
    if (part.ttl == 0) return;
    if (!partFlags.perpetual) part.ttl--;
    if (options->colorByAge) part.hue = min(part.ttl, (uint16_t)255);
    int32_t radius = PS_P_HALFRADIUS - 1 + _size, newX = part.x + part.vx, newY = part.y + part.vy;
    partFlags.outofbounds = false;
    if (perParticleSize && advancedproperties != nullptr) {
      radius = PS_P_HALFRADIUS - 1 + advancedproperties->size;
      _hardRadius = advancedproperties->size > 0 ? PS_P_MINHARDRADIUS + ((advancedproperties->size * 52) >> 6) : PS_P_MINHARDRADIUS >> 1;
    }
    if (options->bounceY && (newY < _hardRadius || (newY > maxY - _hardRadius && !options->useGravity))) wfxBounce(part.vy, part.vx, newY, maxY);
    if (!wfxInside(newY, maxY, radius, options->wrapY)) {
      partFlags.outofbounds = true;
      if (options->killoutofbounds && (newY < 0 || !options->useGravity)) part.ttl = 0;
    }
    if (part.ttl) {
      if (options->bounceX) {
        if (newX < _hardRadius || newX > maxX - _hardRadius) wfxBounce(part.vx, part.vy, newX, maxX);
      } else if (!wfxInside(newX, maxX, radius, options->wrapX)) {
        partFlags.outofbounds = true;
        if (options->killoutofbounds) part.ttl = 0;
      }
    }
    part.x = newX;
    part.y = newY;
  }
  void wfxBounce(int8_t &incomingspeed, int8_t &parallelspeed, int32_t &position, const uint32_t maxposition) {
    incomingspeed = -incomingspeed;
    incomingspeed = (incomingspeed * _wallHardness + 128) >> 8;
    if (position < _hardRadius) position = _hardRadius;
    else position = maxposition - _hardRadius;
    if (!_wallRoughness) return;
    const int32_t incoming = abs((int32_t)incomingspeed), total = incoming + abs((int32_t)parallelspeed);
    int32_t donated = ((hw_random16(incoming << 1) - incoming) * _wallRoughness) / 255;
    parallelspeed = limitSpeed(parallelspeed + donated);
    donated = int8_t(total - abs(parallelspeed));
    incomingspeed = incomingspeed > 0 ? donated : -donated;
  }

  /// emits one particle. Returns its number, or -1 if all particles are in use
  int32_t sprayEmit(const PSsource &emitter) { return wfx_ps2d(2, this, (uint32_t)&emitter, 0); }
  /// like sprayEmit(), for flames: the remaining life of the source is added to the life of the particle
  void flameEmit(const PSsource &emitter) {
    const int number = sprayEmit(emitter);
    if (number > 0) particles[number].ttl += emitter.source.ttl;
  }
  /// emits one particle in a direction. Returns its number, or -1 if all particles are in use
  /// @param angle 0..65535 is a full circle, 0 = to the right
  int32_t angleEmit(PSsource &emitter, const uint16_t angle, const int32_t speed) {
    emitter.vx = ((int32_t)cos16_t(angle) * speed) / 32600;
    emitter.vy = ((int32_t)sin16_t(angle) * speed) / 32600;
    return sprayEmit(emitter);
  }

  /// applies the gravity of the system to a single particle, for sources
  void applyGravity(PSparticle &part) {
    uint8_t counter = _gravityCounter;
    part.vy = limitSpeed(part.vy - wfxForce(_gravity, counter));
  }
  /// changes the speed of a particle
  /// @param xforce 16 = one step faster in each frame, smaller forces work only in some of the frames
  /// @param counter variable of the effect that belongs to this particle
  void applyForce(PSparticle &part, const int8_t xforce, const int8_t yforce, uint8_t &counter) {
    uint8_t xcounter = counter & 0x0F, ycounter = counter >> 4;
    const int32_t dvx = wfxForce(xforce, xcounter), dvy = wfxForce(yforce, ycounter);
    counter = (xcounter & 0x0F) | ((ycounter << 4) & 0xF0);
    part.vx = limitSpeed(part.vx + dvx);
    part.vy = limitSpeed(part.vy + dvy);
  }
  /// changes the speed of the particle with this number; only for systems with advanced = true
  void applyForce(const uint32_t particleindex, const int8_t xforce, const int8_t yforce) {
    if (advPartProps != nullptr) applyForce(particles[particleindex], xforce, yforce, advPartProps[particleindex].forcecounter);
  }
  /// changes the speed of all particles, for example wind
  void applyForce(const int8_t xforce, const int8_t yforce) { wfx_ps2d(3, this, xforce, yforce); }
  /// force in a direction, for one particle
  /// @param angle 0..65535 is a full circle, 0 = to the right
  void applyAngleForce(PSparticle &part, const int8_t force, const uint16_t angle, uint8_t &counter) {
    applyForce(part, ((int32_t)force * cos16_t(angle)) / 32767, ((int32_t)force * sin16_t(angle)) / 32767, counter);
  }
  void applyAngleForce(const uint32_t particleindex, const int8_t force, const uint16_t angle) {
    if (advPartProps != nullptr) applyAngleForce(particles[particleindex], force, angle, advPartProps[particleindex].forcecounter);
  }
  /// force in a direction, for all particles
  void applyAngleForce(const int8_t force, const uint16_t angle) {
    applyForce(((int32_t)force * cos16_t(angle)) / 32767, ((int32_t)force * sin16_t(angle)) / 32767);
  }
  /// slows down a particle
  /// @param coefficient 0 = no friction, 255 = stops at once
  void applyFriction(PSparticle &part, const int32_t coefficient) {
    const int32_t friction = 255 - coefficient;
    part.vx = (part.vx * friction) / 255;
    part.vy = (part.vy * friction) / 255;
  }
  /// slows down all particles
  void applyFriction(const int32_t coefficient) { wfx_ps2d(4, this, coefficient, 0); }
  /// pulls a particle towards another one; only for systems with advanced = true
  /// @param swallow particles that come close disappear
  void pointAttractor(const uint32_t particleindex, PSparticle &attractor, const uint8_t strength, const bool swallow) {
    if (advPartProps == nullptr) return;
    PSparticle &part = particles[particleindex];
    const int32_t dx = attractor.x - part.x, dy = attractor.y - part.y;
    int32_t distanceSquared = dx * dx + dy * dy;
    if (distanceSquared < 8192) {
      if (swallow) {
        if (part.ttl > 7) part.ttl -= 8;
        else { part.ttl = 0; return; }
      }
      distanceSquared = 2 * PS_P_RADIUS * PS_P_RADIUS;
    }
    const int32_t force = ((int32_t)strength << 16) / distanceSquared;
    applyForce(particleindex, (int8_t)((force * dx) / 1024), (int8_t)((force * dy) / 1024));
  }

  /// share of the particles that is used, 255 = all
  void setUsedParticles(const uint8_t percentage) { usedParticles = max((uint32_t)1, (_count * (percentage + 1)) >> 8); }
  /// how hard particles are when they collide: 255 = no energy is lost, small values: they stick together
  void setCollisionHardness(const uint8_t hardness) { _hardness = hardness + 1; }
  /// how hard the walls are: 255 = particles bounce off with full speed
  void setWallHardness(const uint8_t hardness) { _wallHardness = hardness; }
  /// how much the direction changes at random when particles bounce off a wall
  void setWallRoughness(const uint8_t roughness) { _wallRoughness = roughness; }
  /// size of the picture in pixels, updateSystem() sets it to the size of the segment
  void setMatrixSize(const uint32_t x, const uint32_t y) {
    maxXpixel = x - 1;
    maxYpixel = y - 1;
    maxX = x * PS_P_RADIUS - 1;
    maxY = y * PS_P_RADIUS - 1;
  }
  /// particles leave the picture on the left and come back on the right
  void setWrapX(const bool enable) { _settings.wrapX = enable; }
  /// particles leave the picture at the top and come back at the bottom
  void setWrapY(const bool enable) { _settings.wrapY = enable; }
  /// particles bounce off the walls on the left and on the right
  void setBounceX(const bool enable) { _settings.bounceX = enable; }
  /// particles bounce off the floor and off the ceiling (with gravity only off the floor)
  void setBounceY(const bool enable) { _settings.bounceY = enable; }
  /// particles die when they leave the picture
  void setKillOutOfBounds(const bool enable) { _settings.killoutofbounds = enable; }
  /// the color of the particles follows their remaining life
  void setColorByAge(const bool enable) { _settings.colorByAge = enable; }
  /// particles leave a trail: 0 = none, 255 = a very long one
  void setMotionBlur(const uint8_t bluramount) { _motionBlur = bluramount; }
  /// blurs the whole picture
  void setSmearBlur(const uint8_t bluramount) { _smearBlur = bluramount; }
  /// size of all particles: 0 = 1 pixel, 1 = 2 pixels (at the start), 255 = 10 pixels
  void setParticleSize(const uint8_t size) {
    _size = size;
    perParticleSize = false;
    _hardRadius = size > 1 ? PS_P_MINHARDRADIUS + ((size * 52) >> 6) : size ? PS_P_MINHARDRADIUS : PS_P_MINHARDRADIUS >> 1;
  }
  /// particles fall down
  /// @param force 16 = one step faster in each frame, 0 = off, negative values: upwards
  void setGravity(const int8_t force = 8) {
    if (force) _gravity = force;
    _settings.useGravity = force != 0;
  }
  /// particles whose flag `collide` is set bounce off each other
  /// @param hardness see setCollisionHardness()
  void enableParticleCollisions(const bool enable, const uint8_t hardness = 255) { _settings.useCollisions = enable; _hardness = hardness + 1; }
};

/// number of particles that initParticleSystem2D() creates for so many pixels
WFX_FN uint32_t calculateNumberOfParticles2D(const uint32_t pixels, const bool advanced, const bool sizecontrol) {
  uint32_t number = max((uint32_t)4, min(pixels, (uint32_t)MAXPARTICLES_2D));
  if (advanced) number = (number * sizeof(PSparticle)) / (sizeof(PSparticle) + sizeof(PSadvancedParticle));
  if (sizecontrol) number /= 8;
  return (number + 3) & ~0x03;
}
/// number of sources that initParticleSystem2D() creates
WFX_FN uint32_t calculateNumberOfSources2D(const uint32_t pixels, const uint32_t requestedsources) {
  const int number = max(1, min((int)min(pixels / SOURCEREDUCTIONFACTOR, requestedsources), MAXSOURCES_2D));
  return (number + 3) & ~0x03;
}
/// memory for a particle system, part of initParticleSystem2D()
WFX_FN bool allocateParticleSystemMemory2D(const uint32_t numparticles, const uint32_t numsources, const bool advanced, const bool sizecontrol, const uint32_t additionalbytes) {
  uint32_t bytes = sizeof(ParticleSystem2D) + (sizeof(PSparticle) + sizeof(PSparticleFlags)) * numparticles + sizeof(PSsource) * numsources + additionalbytes;
  if (advanced) bytes += sizeof(PSadvancedParticle) * numparticles;
  if (sizecontrol) bytes += sizeof(PSsizeControl) * numparticles;
  return SEGMENT.allocateData(bytes);
}
/// Creates a particle system in the first frame: about one particle per pixel, less if there is not enough memory. Returns false if it is not possible.
/// In all other frames: PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);
/// @param PartSys gets the address of the system
/// @param requestedsources number of sources, at most 128 and one for each 4 pixels
/// @param additionalbytes memory for the effect itself, its address is PartSys->PSdataEnd
/// @param advanced particles have their own size and can be moved one by one with applyForce()
/// @param sizecontrol particles grow and shrink (advPartSize); there are 8 times less of them
inline bool initParticleSystem2D(ParticleSystem2D *&PartSys, const uint32_t requestedsources, const uint32_t additionalbytes = 0, bool advanced = false, const bool sizecontrol = false) {
  if (!strip.isMatrix) { SEGMENT.deallocateData(); return false; }
  const uint32_t cols = SEG_W, rows = SEG_H, pixels = cols * rows;
  if (sizecontrol) advanced = true;
  const uint32_t numsources = calculateNumberOfSources2D(pixels, requestedsources);
  for (uint32_t number = calculateNumberOfParticles2D(pixels, advanced, sizecontrol); number >= 5; number = ((number / 2) + 3) & ~0x03) {
    if (!allocateParticleSystemMemory2D(number, numsources, advanced, sizecontrol, additionalbytes)) continue;
    PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);
    PartSys->wfxBegin(cols, rows, number, numsources, advanced, sizecontrol);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------
/// @group Particles 1D
// ---------------------------------------------------------------------------------------------------------------------
/// largest number of particles of a 1D system
#define MAXPARTICLES_1D 2600
/// largest number of sources of a 1D system
#define MAXSOURCES_1D 64
/// positions in a 1D system: 32 steps are one pixel
#define PS_P_RADIUS_1D 32
/// half a pixel in the units of positions
#define PS_P_HALFRADIUS_1D (PS_P_RADIUS_1D >> 1)
/// position >> PS_P_RADIUS_SHIFT_1D is the number of the pixel
#define PS_P_RADIUS_SHIFT_1D 5
/// @hidden
#define PS_P_SURFACE_1D 5
/// smallest radius for collisions
#define PS_P_MINHARDRADIUS_1D 32
/// particles with less hardness than this stick together
#define PS_P_MINSURFACEHARDNESS_1D 120

/// how a source or a particle moves, for particleMoveUpdate()
union PSsettings1D {
  struct {
    /// leaves the strip at one end and comes back at the other one
    bool wrap : 1;
    /// bounces off the ends
    bool bounce : 1;
    /// dies when it leaves the strip
    bool killoutofbounds : 1;
    /// gravity: it does not bounce at the top
    bool useGravity : 1;
    /// only for the settings of the system: particles bounce off each other
    bool useCollisions : 1;
    /// the color follows the remaining life
    bool colorByAge : 1;
    /// the color follows the position
    bool colorByPosition : 1;
    /// @hidden
    bool unused : 1;
  };
  /// all settings as one number
  byte asByte;
};

/// a particle
struct PSparticle1D {
  /// position, 32 steps are one pixel
  int32_t x;
  /// remaining life in frames, 0 = dead. It fades out during the last 128 frames, so a shorter life starts dim
  uint16_t ttl;
  /// speed in steps per frame, -120..120
  int8_t vx;
  /// position in the palette
  uint8_t hue;
};

/// flags of a particle
union PSparticleFlags1D {
  struct {
    /// set by the system: it is outside of the strip
    bool outofbounds : 1;
    /// takes part in collisions
    bool collide : 1;
    /// does not age
    bool perpetual : 1;
    /// gravity has the other direction
    bool reversegrav : 1;
    /// @hidden
    bool forcedirection : 1;
    /// does not move, others bounce off
    bool fixed : 1;
    /// free for the effect
    bool custom1 : 1;
    /// free for the effect
    bool custom2 : 1;
  };
  /// all flags as one number
  byte asByte;
};

/// more properties of a particle, if the system was created with advanced = true
struct PSadvancedParticle1D {
  /// saturation, 255 = full color
  uint8_t sat;
  /// 255 is a diameter of 18 pixels; only used while perParticleSize is true
  uint8_t size;
  /// free for applyForce() with a counter
  uint8_t forcecounter;
};

/// a place that emits particles
struct PSsource1D {
  /// shortest life of the emitted particles in frames; less than 128 starts dim
  uint16_t minLife;
  /// longest life of the emitted particles in frames
  uint16_t maxLife;
  /// position, color and speed of the source itself
  PSparticle1D source;
  /// flags of the source; the emitted particles get `collide`, `reversegrav` and `perpetual`
  PSparticleFlags1D sourceFlags;
  /// random part of the speed of the emitted particles
  int8_t var;
  /// speed of the emitted particles
  int8_t v;
  /// saturation of the emitted particles, if the system was created with advanced = true
  uint8_t sat;
  /// size of the emitted particles, if the system was created with advanced = true
  uint8_t size;
};

/// Particles on a strip, see initParticleSystem1D(). Effects have a pointer to it: PartSys->update()
class ParticleSystem1D {  // the layout is part of the ABI (PARTICLE_FIELDS in abi.mjs)
 public:
  /// all particles: PartSys->particles[i]
  PSparticle1D *particles;
  /// flags of all particles
  PSparticleFlags1D *particleFlags;
  /// all sources, 0..numSources-1
  PSsource1D *sources;
  /// more properties of the particles, nullptr if the system was created without them
  PSadvancedParticle1D *advPartProps;
 private:
  uint32_t _sizes;
 public:
  /// memory for the effect itself: the additionalbytes of initParticleSystem1D()
  uint8_t *PSdataEnd;
  /// largest position. It is above 65535 if the strip has more than 2048 pixels: use hw_random(maxX), not hw_random16(maxX)
  int32_t maxX;
 private:
  int32_t _maxY;
 public:
  /// number of pixels - 1
  int32_t maxXpixel;
 private:
  int32_t _maxYpixel;
 public:
  /// number of sources: the requested number, rounded up to a multiple of 4
  uint32_t numSources;
  /// particles[] has this many entries for the effect, living and free ones, see setUsedParticles()
  uint32_t usedParticles;
  /// every particle has its own size (advPartProps); setParticleSize() switches this off
  bool perParticleSize;
 private:
  PSsettings1D _settings;
  uint8_t _size, _motionBlur, _smearBlur;
  int8_t _gravity;
  uint8_t _gravityCounter, _forceCounter, _wallHardness, _wallRoughness;
  uint16_t _hardness, _hardRadius, _collisionStart;
  uint32_t _count, _emitIndex;
  uint32_t *_picture;
  uint8_t _fire, _firstSlice, _reserved[10];

 public:
  // the constructor of WLED: there is no `new` in custom effects
  void wfxBegin(uint32_t length, uint32_t numberofparticles, uint32_t numberofsources, bool isadvanced) {
    numSources = numberofsources;
    usedParticles = _count = numberofparticles;
    setSize(length);
    wfxPointers(isadvanced);
    setWallHardness(255);
    setGravity(0);
    setParticleSize(0);
    _motionBlur = _smearBlur = 0;
    _emitIndex = 0;
    _collisionStart = _firstSlice = 0;
    for (uint32_t i = 0; i < numSources; i++) {
      sources[i].source.ttl = 1;
      sources[i].sourceFlags.asByte = 0;
    }
    perParticleSize = isadvanced;
    if (isadvanced) for (uint32_t i = 0; i < _count; i++) advPartProps[i].sat = 255;
  }
  // on a matrix, WLED draws the strip into a buffer and shows it with the mapping of the segment. Room for the longest strip: the diagonal or the pinwheel
  static uint32_t wfxMappingLength() {
    return SEGMENT.is2D() ? max((sqrt32_bw((SEG_H * SEG_H + SEG_W * SEG_W) << 2) + 1) >> 1, (max(SEG_W, SEG_H) + 15) & ~7) : 0;
  }
  void wfxPointers(bool isadvanced) {
    particles = reinterpret_cast<PSparticle1D *>(this + 1);
    particleFlags = reinterpret_cast<PSparticleFlags1D *>(particles + _count);
    sources = reinterpret_cast<PSsource1D *>(particleFlags + _count);
    uint32_t *end = reinterpret_cast<uint32_t *>(sources + numSources);
    const uint32_t buffer = wfxMappingLength();
    _picture = buffer ? end : nullptr;
    PSdataEnd = reinterpret_cast<uint8_t *>(end + buffer);
    advPartProps = nullptr;
    if (!isadvanced) return;
    advPartProps = reinterpret_cast<PSadvancedParticle1D *>(PSdataEnd);
    PSdataEnd = reinterpret_cast<uint8_t *>(advPartProps + _count);
  }

  /// moves all particles, lets them collide and draws them: the last call of an effect in each frame. The second color of the user, SEGCOLOR(1), is added to all pixels as background
  void update() { wfx_ps1d(0, this, 0, 0); }
  /// takes over changes of the segment: call it at the beginning of every frame
  void updateSystem() {
    setSize(SEGLEN);
    wfxPointers(advPartProps != nullptr);
  }
  /// emits one particle. Returns its number, or -1 if all particles are in use
  int32_t sprayEmit(const PSsource1D &emitter) { return wfx_ps1d(2, this, (uint32_t)&emitter, 0); }
  /// moves a single particle, normally the one of a source: particleMoveUpdate(PartSys->sources[0].source, PartSys->sources[0].sourceFlags, &settings)
  /// @param options how it moves; nullptr: like the particles of the system
  void particleMoveUpdate(PSparticle1D &part, PSparticleFlags1D &partFlags, PSsettings1D *options = nullptr, PSadvancedParticle1D *advancedproperties = nullptr) {
    if (options == nullptr) options = &_settings;
    if (part.ttl == 0) return;
    if (!partFlags.perpetual) part.ttl--;
    if (options->colorByAge) part.hue = min(part.ttl, (uint16_t)255);
    int32_t radius = PS_P_HALFRADIUS_1D - 1 + _size, newX = part.x + part.vx;
    partFlags.outofbounds = false;
    if (perParticleSize && advancedproperties != nullptr) {
      radius = PS_P_HALFRADIUS_1D - 1 + advancedproperties->size;
      _hardRadius = advancedproperties->size > 1 ? PS_P_MINHARDRADIUS_1D + ((advancedproperties->size * 52) >> 6) : PS_P_MINHARDRADIUS_1D >> 1;
    }
    if (options->bounce && (newX < _hardRadius || newX > maxX - _hardRadius)) {
      // with gravity only at the end that is the floor
      if (!options->useGravity || (partFlags.reversegrav ? newX >= _hardRadius : newX <= _hardRadius)) {
        part.vx = -part.vx;
        part.vx = (part.vx * _wallHardness) / 255;
        newX = newX < _hardRadius ? _hardRadius : maxX - _hardRadius;
      }
    }
    if (!wfxInside(newX, maxX, radius, options->wrap)) {
      partFlags.outofbounds = true;
      if (options->killoutofbounds) {
        bool kill = true;
        if (options->useGravity) kill = partFlags.reversegrav ? !(newX < 0 || newX > maxX << 2) : !(newX > 0 && newX < maxX << 2);
        if (kill) part.ttl = 0;
      }
    }
    if (!partFlags.fixed) part.x = newX;
    else part.vx = 0;
  }

  /// changes the speed of a particle
  /// @param xforce 16 = one step faster in each frame, smaller forces work only in some of the frames
  /// @param counter variable of the effect that belongs to this particle
  void applyForce(PSparticle1D &part, const int8_t xforce, uint8_t &counter) { part.vx = limitSpeed(part.vx + wfxForce(xforce, counter)); }
  /// changes the speed of all particles
  void applyForce(const int8_t xforce) { wfx_ps1d(3, this, xforce, 0); }
  /// applies the gravity of the system to a single particle, for sources
  void applyGravity(PSparticle1D &part, PSparticleFlags1D &partFlags) {
    uint8_t counter = _gravityCounter;
    const int32_t dv = wfxForce(_gravity, counter);
    part.vx = limitSpeed(part.vx - (partFlags.reversegrav ? -dv : dv));
  }
  /// slows down all particles
  /// @param coefficient 0 = no friction, 255 = they stop at once
  void applyFriction(const int32_t coefficient) { wfx_ps1d(4, this, coefficient, 0); }

  /// share of the particles that is used, 255 = all
  void setUsedParticles(const uint8_t percentage) { usedParticles = max((uint32_t)1, (_count * (percentage + 1)) >> 8); }
  /// how hard the ends are: 255 = particles bounce off with full speed
  void setWallHardness(const uint8_t hardness) { _wallHardness = hardness; }
  /// length in pixels, updateSystem() sets it to the length of the segment
  void setSize(const uint32_t x) { maxXpixel = x - 1; maxX = x * PS_P_RADIUS_1D - 1; }
  /// particles leave the strip at one end and come back at the other one
  void setWrap(const bool enable) { _settings.wrap = enable; }
  /// particles bounce off the ends (with gravity only off the lower one)
  void setBounce(const bool enable) { _settings.bounce = enable; }
  /// particles die when they leave the strip
  void setKillOutOfBounds(const bool enable) { _settings.killoutofbounds = enable; }
  /// the color of the particles follows their remaining life
  void setColorByAge(const bool enable) { _settings.colorByAge = enable; }
  /// the color of the particles follows their position
  void setColorByPosition(const bool enable) { _settings.colorByPosition = enable; }
  /// particles leave a trail: 0 = none, 255 = a very long one
  void setMotionBlur(const uint8_t bluramount) { _motionBlur = bluramount; }
  /// blurs the whole strip
  void setSmearBlur(const uint8_t bluramount) { _smearBlur = bluramount; }
  /// size of all particles: 0 = 1 pixel (at the start), 1 = 2 pixels, 255 = 18 pixels
  void setParticleSize(const uint8_t size) {
    _size = size;
    perParticleSize = false;
    _hardRadius = size > 1 ? PS_P_MINHARDRADIUS_1D + ((size * 52) >> 6) : size ? PS_P_MINHARDRADIUS_1D : PS_P_MINHARDRADIUS_1D >> 1;
  }
  /// particles fall towards the first pixel
  /// @param force 16 = one step faster in each frame, 0 = off, negative values: the other direction
  void setGravity(const int8_t force = 8) {
    if (force) _gravity = force;
    _settings.useGravity = force != 0;
  }
  /// particles whose flag `collide` is set bounce off each other
  /// @param hardness 255 = no energy is lost, small values: they stick together
  void enableParticleCollisions(const bool enable, const uint8_t hardness = 255) { _settings.useCollisions = enable; _hardness = hardness; }
};

/// number of particles that initParticleSystem1D() creates
/// @param fraction 255 = one for each pixel
WFX_FN uint32_t calculateNumberOfParticles1D(const uint32_t fraction, const bool advanced) {
  uint32_t number = min((uint32_t)SEGLEN, (uint32_t)MAXPARTICLES_1D);
  if (advanced) number = (number * sizeof(PSparticle1D)) / (sizeof(PSparticle1D) + sizeof(PSadvancedParticle1D));
  number = max((uint32_t)10, (number * (fraction + 1)) >> 8);
  return (number + 3) & ~0x03;
}
/// number of sources that initParticleSystem1D() creates
WFX_FN uint32_t calculateNumberOfSources1D(const uint32_t requestedsources) { return (max(1, min((int)requestedsources, MAXSOURCES_1D)) + 3) & ~0x03; }
/// memory for a particle system, part of initParticleSystem1D()
WFX_FN bool allocateParticleSystemMemory1D(const uint32_t numparticles, const uint32_t numsources, const bool advanced, const uint32_t additionalbytes) {
  uint32_t bytes = sizeof(ParticleSystem1D) + (sizeof(PSparticle1D) + sizeof(PSparticleFlags1D)) * numparticles + sizeof(PSsource1D) * numsources + additionalbytes;
  bytes += sizeof(uint32_t) * ParticleSystem1D::wfxMappingLength();
  if (advanced) bytes += sizeof(PSadvancedParticle1D) * numparticles;
  return SEGMENT.allocateData(bytes);
}
/// Creates a particle system in the first frame, with less particles if there is not enough memory. Returns false if it is not possible.
/// In all other frames: PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
/// @param PartSys gets the address of the system
/// @param requestedsources number of sources, at most 64
/// @param fractionofparticles 255 = one particle for each pixel
/// @param additionalbytes memory for the effect itself, its address is PartSys->PSdataEnd
/// @param advanced particles have their own size and saturation
inline bool initParticleSystem1D(ParticleSystem1D *&PartSys, const uint32_t requestedsources, const uint8_t fractionofparticles = 255, const uint32_t additionalbytes = 0, const bool advanced = false) {
  if (SEGLEN == 1) { SEGMENT.deallocateData(); return false; }
  const uint32_t numsources = calculateNumberOfSources1D(requestedsources);
  for (uint32_t number = calculateNumberOfParticles1D(fractionofparticles, advanced); number >= 10; number = ((number / 2) + 3) & ~0x03) {
    if (!allocateParticleSystemMemory1D(number, numsources, advanced, additionalbytes)) continue;
    PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
    PartSys->wfxBegin(SEGLEN, number, numsources, advanced);
    return true;
  }
  return false;
}
