#define BEGIN(sources, fraction, bytes, advanced) ParticleSystem1D *PartSys = nullptr; if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, sources, fraction, bytes, advanced)) FX_FALLBACK_STATIC;
#define NEXT } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
void mode_k_onewrap(void) { // one large particle (global size 255) runs in a circle
  BEGIN(1, 255, 0, false)
    PartSys->setWrap(true); PartSys->setParticleSize(255);
    PartSys->particles[0].x = 100; PartSys->particles[0].vx = 9; PartSys->particles[0].ttl = 200; PartSys->particles[0].hue = 40; PartSys->particleFlags[0].perpetual = true;
  NEXT
  PartSys->update();
}
void mode_k_onewrapadv(void) { // the same with its own size 222
  BEGIN(1, 255, 0, true)
    PartSys->setWrap(true); PartSys->advPartProps[0].size = 222;
    PartSys->particles[0].x = 100; PartSys->particles[0].vx = 9; PartSys->particles[0].ttl = 200; PartSys->particles[0].hue = 40; PartSys->particleFlags[0].perpetual = true;
  NEXT
  PartSys->update();
}
void mode_k_fixedwrap(void) { // large particle that is fixed outside of the strip, wrapping is on
  BEGIN(1, 255, 0, false)
    PartSys->setWrap(true); PartSys->setParticleSize(100);
    PartSys->particles[0].ttl = 200; PartSys->particles[0].hue = 40; PartSys->particleFlags[0].perpetual = true; PartSys->particleFlags[0].fixed = true;
  NEXT
  PartSys->particles[0].x = PartSys->maxX - 200 + SEGENV.call * 9; // the effect moves it itself
  PartSys->update();
}
void mode_k_shift(void) { // two groups of particles with different sizes: pointers moved for the second one, no advanced properties
  BEGIN(2, 255, 0, false)
    PartSys->setWrap(true);
    for (int i = 0; i < 2; i++) { PartSys->sources[i].minLife = 100; PartSys->sources[i].maxLife = 200; PartSys->sources[i].v = 20 - 50 * i; PartSys->sources[i].var = 9; }
  NEXT
  const uint32_t all = PartSys->usedParticles, half = all / 2;
  PartSys->sources[0].source.hue += 5; PartSys->sources[1].source.hue += 9;
  PartSys->usedParticles = half; PartSys->sprayEmit(PartSys->sources[0]); PartSys->setParticleSize(0); PartSys->setMotionBlur(0); PartSys->update();
  PartSys->particles += half; PartSys->particleFlags += half; PartSys->sprayEmit(PartSys->sources[1]); PartSys->setParticleSize(60); PartSys->setMotionBlur(255); PartSys->update();
  PartSys->particles -= half; PartSys->particleFlags -= half; PartSys->usedParticles = all;
}
void mode_k_single(void) { // one LED: memory of its own first, then the particle system
  if (SEGENV.call == 0) SEGENV.allocateData(40);
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC;
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 200;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) { SEGMENT.fill(0x112233 + SEGENV.call); return; }
  SEGMENT.fill(0x445566 + SEGENV.call);
}
void mode_k_counter(void) { // one counter for several things: it also counts something else
  BEGIN(1, 255, 0, false)
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->setUsedParticles(60);
    for (uint32_t i = 0; i < PartSys->usedParticles; i++) { PartSys->particles[i].x = i * 90; PartSys->particles[i].hue = i * 20; PartSys->particles[i].ttl = 500; PartSys->particleFlags[i].perpetual = true; }
  NEXT
  static uint8_t counters[4];
  const int8_t push = int8_t(cos8_t(SEGENV.call * 4) - 128) / 16; // -8..7 and often 0
  for (uint32_t i = 0; i < PartSys->usedParticles; i++) { counters[i & 3] = i * 10; PartSys->applyForce(PartSys->particles[i], push, counters[i & 3]); }
  PartSys->update();
}
