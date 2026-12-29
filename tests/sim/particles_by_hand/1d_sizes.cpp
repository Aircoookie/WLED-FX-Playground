#define BEGIN(sources, fraction, bytes, advanced) ParticleSystem1D *PartSys = nullptr; if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, sources, fraction, bytes, advanced)) FX_FALLBACK_STATIC;
#define NEXT } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
void mode_j_call8(void) { // SEGENV.call as a counter that starts again: soft collisions look at it
  BEGIN(2, 255, 0, false)
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->enableParticleCollisions(true, 40); PartSys->setGravity(8);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  NEXT
  if (SEGENV.call >= 8) SEGENV.call = 1; // cycle of 7 frames
  PartSys->sources[0].source.hue += 9;
  if (SEGENV.call & 1) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_j_callfix(void) { // the first frame again and again
  BEGIN(2, 255, 0, false)
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->enableParticleCollisions(true, 40); PartSys->setGravity(8);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 60; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  NEXT
  SEGENV.call = 8;
  PartSys->sources[0].source.hue += 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_j_wrapmid(void) { // particle of 5 pixels that wraps
  BEGIN(1, 255, 0, true)
    PartSys->setWrap(true);
    PartSys->particles[0].x = 0; PartSys->particles[0].vx = 5; PartSys->particles[0].ttl = 200; PartSys->particles[0].hue = 40; PartSys->particleFlags[0].perpetual = true; PartSys->advPartProps[0].size = SEGMENT.custom1;
  NEXT
  PartSys->update();
}
void mode_j_copy(void) { // a copy of the system: two systems with different settings, the same particles
  BEGIN(1, 255, 0, false)
    PartSys->setWrap(true); PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 200; PartSys->sources[0].v = 20; PartSys->sources[0].var = 9;
  NEXT
  ParticleSystem1D other = *PartSys;
  PartSys->sources[0].source.hue += 5;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
  other.setParticleSize(80); other.setMotionBlur(200); other.applyForce(3); other.setGravity(4);
  other.update();
}
void mode_j_pointer(void) { // the particle array is replaced by a part of itself
  BEGIN(1, 255, 0, true)
    PartSys->setWrap(true); PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 200; PartSys->sources[0].v = 20; PartSys->sources[0].var = 9; PartSys->sources[0].sat = 99;
  NEXT
  PartSys->sources[0].source.hue += 5;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->particles += 4; PartSys->particleFlags += 4; PartSys->advPartProps += 4; PartSys->usedParticles -= 4;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
  PartSys->particles -= 4; PartSys->particleFlags -= 4; PartSys->advPartProps -= 4; PartSys->usedParticles += 4;
}
void mode_j_sizebig(void) { // setSize() larger than the segment, on a mapping it fits into WLED's buffer
  BEGIN(1, 255, 0, false)
    PartSys->setWrap(true); PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 200; PartSys->sources[0].v = 60; PartSys->sources[0].var = 9;
  NEXT
  if (SEGMENT.is2D()) PartSys->setSize(SEGLEN + 3);
  PartSys->sources[0].source.hue += 5;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_j_minus(void) { // result -1 as index, as in PS Dancing Shadows, but only read
  BEGIN(1, 0, 0, true)
    PartSys->setWrap(true); PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 200; PartSys->sources[0].v = 60; PartSys->sources[0].var = 9;
  NEXT
  for (int i = 0; i < 20; i++) { const int32_t n = PartSys->sprayEmit(PartSys->sources[0]); PartSys->sources[0].source.hue += n < 0 ? 1 : n; }
  PartSys->update();
}
void mode_j_reinit_same(void) { // creates the system again when a setting changes, same size: particles go on in WLED
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0 || SEGENV.call == 15) {
    if (!initParticleSystem1D(PartSys, 2, 255, 0, true)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->enableParticleCollisions(true, 140); PartSys->setParticleSize(1);
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sat = 255; PartSys->sources[0].sourceFlags.collide = true;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->sources[0].source.hue += 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_j_reinit_adv(void) { // the same with a slider that switches the advanced properties on
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0 || SEGENV.call == 15) {
    if (!initParticleSystem1D(PartSys, 2, SEGENV.call ? 100 : 255, 0, SEGENV.call > 0)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->enableParticleCollisions(true, 140);
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sat = 255; PartSys->sources[0].size = 40; PartSys->sources[0].sourceFlags.collide = true;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->sources[0].source.hue += 9;
  for (int i = 0; i < 6; i++) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
