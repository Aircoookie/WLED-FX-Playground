void mode_h_plain(void) { // control: must be the same
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 2, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1);
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 300; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->sources[0].source.hue = SEGENV.call * 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_h_force0(void) { // force 0 with a counter above 15 in applyForce() for one particle
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, true)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1);
    for (uint32_t i = 0; i < PartSys->usedParticles; i++) {
      PartSys->particles[i].x = i * PS_P_RADIUS_1D; PartSys->particles[i].hue = i * 8; PartSys->particles[i].ttl = 500; PartSys->particleFlags[i].perpetual = true;
      PartSys->advPartProps[i].forcecounter = hw_random8(); // particles start with different phases
    }
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  const int8_t wind = SEGENV.call < 20 ? 0 : 5; // no wind at first
  for (uint32_t i = 0; i < PartSys->usedParticles; i++) PartSys->applyForce(PartSys->particles[i], wind, PartSys->advPartProps[i].forcecounter);
  PartSys->update();
}
void mode_h_maxx_half(void) { // effect limits the movement to the first half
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
void mode_h_maxx_more(void) { // walls 10 pixels outside of the strip
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->maxX += 10 * PS_P_RADIUS_1D;
  PartSys->sources[0].source.x = PartSys->maxXpixel * PS_P_RADIUS_1D / 2;
  PartSys->sources[0].source.hue = SEGENV.call * 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_h_maxxpixel(void) { // effect draws the last pixels itself
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->maxXpixel -= 4;
  PartSys->sources[0].source.hue = SEGENV.call * 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_h_setsize(void) { // the official way: must be the same
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem1D(PartSys, 1, 255, 0, false)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->setMotionBlur(100);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->setSize(1 + (SEGENV.call * 3) % SEGLEN);
  PartSys->sources[0].source.hue = SEGENV.call * 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
