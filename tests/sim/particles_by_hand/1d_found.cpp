void mode_z_force(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, true)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1);
    for (uint32_t i = 0; i < PartSys->usedParticles; i++) {
      PartSys->particles[i].x = i * PS_P_RADIUS_1D; PartSys->particles[i].hue = i * 8; PartSys->particles[i].ttl = 500; PartSys->particleFlags[i].perpetual = true;
      PartSys->advPartProps[i].forcecounter = hw_random8();
    }
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  const int8_t wind = SEGENV.call < 20 ? 0 : 5;
  for (uint32_t i = 0; i < PartSys->usedParticles; i++) PartSys->applyForce(PartSys->particles[i], wind, PartSys->advPartProps[i].forcecounter);
  PartSys->update();
}
void mode_z_counter(void) {
  if (!SEGENV.allocateData(4)) FX_FALLBACK_STATIC;
  ParticleSystem1D *PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (SEGENV.call == 0 && !initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC;
  PSparticle1D p; p.x = 0; p.ttl = 9; p.vx = 0;
  uint8_t counter = 100;
  for (int n = 0; n < 10; n++) PartSys->applyForce(p, 0, counter);
  SEGMENT.fill(0);
  SEGMENT.setPixelColor(0, uint32_t(uint8_t(p.vx))); SEGMENT.setPixelColor(1, uint32_t(counter));
}
void mode_z_maxx(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->maxX = PartSys->maxX / 2;
  PartSys->sources[0].source.hue = SEGENV.call * 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_z_ring(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setWrap(true); PartSys->setParticleSize(255);
    PartSys->particles[0].x = 100; PartSys->particles[0].vx = 9; PartSys->particles[0].ttl = 200; PartSys->particles[0].hue = 40; PartSys->particleFlags[0].perpetual = true;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->update();
}
void mode_z_call(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 2, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->enableParticleCollisions(true, 40); PartSys->setGravity(8);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  if (SEGENV.call >= 8) SEGENV.call = 1;
  PartSys->sources[0].source.hue += 9;
  if (SEGENV.call & 1) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_z_unaligned(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 1 + sizeof(PSsource1D), false)) FX_FALLBACK_STATIC;
    PartSys->setWrap(true);
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  uint8_t *data = PartSys->PSdataEnd;
  PSsource1D *own = reinterpret_cast<PSsource1D *>(data + 1);
  own->minLife = 100; own->maxLife = 300; own->v = 20; own->source.x = PartSys->maxX / 2; own->source.hue = SEGENV.call * 5;
  data[0]++;
  PartSys->sprayEmit(*own);
  PartSys->update();
}
void mode_z_groups(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 2, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setWrap(true);
    for (int i = 0; i < 2; i++) { PartSys->sources[i].minLife = 100; PartSys->sources[i].maxLife = 200; PartSys->sources[i].v = 20 - 50 * i; PartSys->sources[i].var = 9; }
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  const uint32_t all = PartSys->usedParticles, half = all / 2;
  PartSys->sources[0].source.hue += 5; PartSys->sources[1].source.hue += 9;
  PartSys->usedParticles = half; PartSys->sprayEmit(PartSys->sources[0]); PartSys->setParticleSize(0); PartSys->setMotionBlur(0); PartSys->update();
  PartSys->particles += half; PartSys->particleFlags += half; PartSys->sprayEmit(PartSys->sources[1]); PartSys->setParticleSize(60); PartSys->setMotionBlur(255); PartSys->update();
  PartSys->particles -= half; PartSys->particleFlags -= half; PartSys->usedParticles = all;
}
void mode_z_longer(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setWrap(true); PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 200; PartSys->sources[0].v = 60; PartSys->sources[0].var = 9;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->setSize(SEGLEN + 3);
  PartSys->sources[0].source.hue += 5; PartSys->sprayEmit(PartSys->sources[0]); PartSys->update();
}
void mode_z_oneled(void) {
  if (SEGENV.call == 0) SEGENV.allocateData(40);
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) { SEGMENT.fill(0x112233); return; }
  SEGMENT.fill(0x445566);
}
void mode_z_sources(void) {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 8, 255, 40, true)) FX_FALLBACK_STATIC;
    PartSys->setWrap(true);
    for (uint32_t i = 0; i < 8; i++) { PartSys->sources[i].minLife = 100; PartSys->sources[i].maxLife = 200; PartSys->sources[i].v = 20 - 5 * i; PartSys->sources[i].var = 9; PartSys->sources[i].size = i * 20; PartSys->sources[i].sat = 255 - i * 20; PartSys->sources[i].source.hue = i * 30; }
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  if (SEGENV.call >= 20) { PartSys->numSources = 4; PartSys->updateSystem(); }
  PartSys->sprayEmit(PartSys->sources[SEGENV.call % PartSys->numSources]);
  PartSys->update();
}
