static int32_t at = 0;
static void put(uint32_t v) { SEGMENT.setPixelColor(int(at++), v & 0xFFFFFF); }
void mode_l_sizes(void) { // sizes and places of members, results of the functions for the initialisation
  ParticleSystem1D *none = nullptr; SEGMENT.fill(0); at = 0; if (none) none->update();
  put(sizeof(PSparticle1D)); put(sizeof(PSparticleFlags1D)); put(sizeof(PSadvancedParticle1D)); put(sizeof(PSsource1D)); put(sizeof(PSsettings1D));
  put(offsetof(PSsource1D, maxLife)); put(offsetof(PSsource1D, source)); put(offsetof(PSsource1D, sourceFlags)); put(offsetof(PSsource1D, var)); put(offsetof(PSsource1D, v)); put(offsetof(PSsource1D, sat)); put(offsetof(PSsource1D, size));
  put(offsetof(PSparticle1D, ttl)); put(offsetof(PSparticle1D, vx)); put(offsetof(PSparticle1D, hue)); put(offsetof(PSadvancedParticle1D, size)); put(offsetof(PSadvancedParticle1D, forcecounter));
  put(MAXPARTICLES_1D); put(MAXSOURCES_1D); put(PS_P_RADIUS_1D); put(PS_P_HALFRADIUS_1D); put(PS_P_RADIUS_SHIFT_1D); put(PS_P_SURFACE_1D); put(PS_P_MINHARDRADIUS_1D); put(PS_P_MINSURFACEHARDNESS_1D); put(PS_P_MAXSPEED);
  PSsettings1D s; PSparticleFlags1D f;
  s.asByte = 0; s.wrap = true; put(s.asByte); s.asByte = 0; s.bounce = true; put(s.asByte); s.asByte = 0; s.killoutofbounds = true; put(s.asByte); s.asByte = 0; s.useGravity = true; put(s.asByte); s.asByte = 0; s.useCollisions = true; put(s.asByte); s.asByte = 0; s.colorByAge = true; put(s.asByte); s.asByte = 0; s.colorByPosition = true; put(s.asByte); s.asByte = 0; s.unused = true; put(s.asByte);
  f.asByte = 0; f.outofbounds = true; put(f.asByte); f.asByte = 0; f.collide = true; put(f.asByte); f.asByte = 0; f.perpetual = true; put(f.asByte); f.asByte = 0; f.reversegrav = true; put(f.asByte); f.asByte = 0; f.forcedirection = true; put(f.asByte); f.asByte = 0; f.fixed = true; put(f.asByte); f.asByte = 0; f.custom1 = true; put(f.asByte); f.asByte = 0; f.custom2 = true; put(f.asByte);
}
void mode_l_numbers(void) {
  ParticleSystem1D *none = nullptr; SEGMENT.fill(0); at = 0; if (none) none->update();
  for (int i = 0; i < 25; i++) put(calculateNumberOfParticles1D((SEGENV.call * 25 + i) * 7, i & 1));
  for (int i = 0; i < 25; i++) put(calculateNumberOfSources1D(SEGENV.call < 30 ? SEGENV.call * 25 + i - 5 : 0x7FFFFFF0u + i));
  for (int i = 0; i < 8; i++) put(limitSpeed((int(SEGENV.call) - 30) * 8 + i));
}
void mode_l_force(void) { // applyForce() for one particle: all forces, all counters of a regular use (0..15)
  SEGMENT.fill(0); at = 0;
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  uint32_t sum = 0;
  for (int force = -128; force < 128; force++) for (int c = 0; c < 16; c++) { uint8_t counter = c; PSparticle1D p; p.vx = int8_t(SEGENV.call * 5 - 100); p.x = 0; p.ttl = 9; for (int n = 0; n < 3; n++) PartSys->applyForce(p, force, counter); sum = (sum ^ (uint8_t(p.vx) | counter << 8)) * 0x01000193; }
  put(sum); put(sum >> 8);
}
void mode_l_force_all(void) { // the same with all counters 16..255 and forces that are not 0
  SEGMENT.fill(0); at = 0;
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  uint32_t sum = 0;
  for (int force = -128; force < 128; force++) if (force) for (int c = 0; c < 256; c++) { uint8_t counter = c; PSparticle1D p; p.vx = int8_t(SEGENV.call * 5 - 100); p.x = 0; p.ttl = 9; for (int n = 0; n < 2; n++) PartSys->applyForce(p, force, counter); sum = (sum ^ (uint8_t(p.vx) | counter << 8)) * 0x01000193; }
  put(sum); put(sum >> 8);
}
void mode_l_force_zero(void) { // force 0 and a counter from 16 on
  SEGMENT.fill(0); at = 0;
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  uint8_t counter = 100; PSparticle1D p; p.vx = 0; p.x = 0; p.ttl = 9;
  for (int n = 0; n < 10; n++) PartSys->applyForce(p, 0, counter);
  put(uint8_t(p.vx)); put(counter);
}
void mode_l_move(void) { // particleMoveUpdate() for one particle: many settings, flags, sizes and positions
  SEGMENT.fill(0); at = 0;
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, 1, 255, 0, true)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  uint32_t sum = 0;
  for (int n = 0; n < 6000; n++) {
    if (n % 100 == 0) { PartSys->setParticleSize(hw_random8()); if (hw_random8() & 1) PartSys->perParticleSize = true; PartSys->setWallHardness(hw_random8()); PartSys->setGravity(hw_random8()); PartSys->setSize(1 + hw_random16(SEGLEN)); }
    PSparticle1D p; PSparticleFlags1D f; PSsettings1D s; PSadvancedParticle1D a; a.sat = 0; a.size = hw_random8(); a.forcecounter = 0;
    p.x = hw_random16(3) ? int32_t(hw_random16(PartSys->maxX + 1200)) - 600 : int32_t(hw_random()) >> 8; p.vx = hw_random8(); p.ttl = hw_random8() < 20 ? hw_random8(3) : hw_random16(); p.hue = hw_random8(); f.asByte = hw_random8(); s.asByte = hw_random8();
    if (n & 1) PartSys->particleMoveUpdate(p, f, &s, n & 2 ? &a : nullptr); else PartSys->particleMoveUpdate(p, f, nullptr, n & 2 ? &a : nullptr);
    PartSys->applyGravity(p, f);
    sum = ((((sum ^ p.x) * 0x01000193 ^ p.ttl) * 0x01000193 ^ uint8_t(p.vx)) * 0x01000193 ^ p.hue) * 0x01000193 ^ f.asByte;
  }
  put(sum); put(sum >> 8);
}
