#define BEGIN(sources, fraction, bytes, advanced) ParticleSystem1D *PartSys = nullptr; if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, sources, fraction, bytes, advanced)) FX_FALLBACK_STATIC;
#define NEXT } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
void mode_i_call(void) { // the effect sets SEGENV.call itself: soft collisions look at it
  BEGIN(2, 255, 0, false)
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->enableParticleCollisions(true, 40); PartSys->setGravity(8);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  NEXT
  if (SEGENV.call > 4) SEGENV.call = 1; // short cycle
  PartSys->sources[0].source.hue += 9;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_i_call0(void) { // starts again after a while, as PacMan does
  if (SEGENV.aux0++ == 25) SEGENV.call = 0;
  BEGIN(2, 255, 0, false)
    PartSys->setBounce(true); PartSys->setParticleSize(1); PartSys->enableParticleCollisions(true, 40); PartSys->setGravity(8);
    PartSys->sources[0].minLife = 300; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  NEXT
  PartSys->sources[0].source.hue += 9;
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_i_again(void) { // creates the system again while it runs, call is not 0: nothing is cleared
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call % 10 == 0) {
    const bool advanced = SEGENV.call % 20 == 0;
    if (!initParticleSystem1D(PartSys, 1 + SEGENV.call / 5, 255 - SEGENV.call * 3, 4, advanced)) FX_FALLBACK_STATIC;
    if (SEGENV.call == 0) { PartSys->setBounce(true); PartSys->enableParticleCollisions(true, 140); PartSys->setGravity(5); PartSys->setColorByAge(true); }
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->sources[0].source.hue += 9;
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_i_bigger(void) { // needs more memory later
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call % 10 == 0) {
    if (!initParticleSystem1D(PartSys, 1 + SEGENV.call / 5, 100 + SEGENV.call * 3, 4 + SEGENV.call * 10, SEGENV.call >= 20)) FX_FALLBACK_STATIC;
    PartSys->setBounce(true); PartSys->enableParticleCollisions(true, 140); PartSys->setGravity(5); PartSys->setColorByAge(true);
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PartSys->sources[0].source.hue += 9;
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_i_wrapbig(void) { // large particles that wrap
  BEGIN(1, 255, 0, true)
    PartSys->setWrap(true);
    for (uint32_t i = 0; i < 2; i++) { PartSys->particles[i].x = i * PartSys->maxX / 2; PartSys->particles[i].vx = 7 + i; PartSys->particles[i].ttl = 100; PartSys->particles[i].hue = i * 100; PartSys->particleFlags[i].perpetual = true; PartSys->advPartProps[i].size = 255; }
  NEXT
  PartSys->update();
}
void mode_i_data(void) { // additional bytes, odd number
  BEGIN(3, 200, 23, SEGLEN > 100)
    PartSys->setWrap(true);
    PartSys->sources[2].minLife = 100; PartSys->sources[2].maxLife = 600; PartSys->sources[2].v = 30;
    for (int i = 0; i < 23; i++) if (PartSys->PSdataEnd[i]) FX_FALLBACK_STATIC;
  NEXT
  uint8_t *d = PartSys->PSdataEnd;
  for (int i = 0; i < 23; i++) d[i] += i * 3 + SEGENV.call;
  PartSys->sources[2].source.hue = d[SEGENV.call % 23];
  const int32_t n = PartSys->sprayEmit(PartSys->sources[2]);
  if (n >= 0) { PartSys->particles[n].x = d[(n + 5) % 23] * PartSys->maxXpixel >> 3; PartSys->particleFlags[n].custom2 = true; }
  PartSys->setMotionBlur(d[4]);
  PartSys->update();
}
void mode_i_unaligned(void) { // additional bytes: a flag and then a source of its own
  BEGIN(1, 255, 1 + sizeof(PSsource1D), false)
    PartSys->setWrap(true);
  NEXT
  uint8_t *d = PartSys->PSdataEnd; PSsource1D *own = reinterpret_cast<PSsource1D *>(d + 1);
  own->minLife = 100; own->maxLife = 300; own->v = 20; own->source.x = PartSys->maxX / 2; own->source.hue = SEGENV.call * 5;
  d[0]++;
  PartSys->sprayEmit(*own);
  PartSys->update();
}
void mode_i_local(void) { // sources on the stack, odd neighbours
  uint8_t odd[3] = {1, 2, 3};
  BEGIN(1, 255, 0, true)
    PartSys->setWrap(true); PartSys->setGravity(-3);
  NEXT
  static uint8_t rest[5]; rest[SEGENV.call % 5]++;
  PSsource1D own; own.minLife = 100; own.maxLife = 300; own.v = 20; own.var = 5; own.sat = 200; own.size = 90; own.source.x = PartSys->maxX / odd[1]; own.source.hue = SEGENV.call * 5 + rest[2]; own.sourceFlags.asByte = 0; own.sourceFlags.reversegrav = true;
  PartSys->sprayEmit(own);
  PartSys->update();
}
void mode_i_used(void) { // usedParticles is changed directly, also to 0
  BEGIN(1, 255, 0, false)
    PartSys->setBounce(true); PartSys->enableParticleCollisions(true, 200);
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  NEXT
  static const uint8_t many[5] = {8, 0, 3, 12, 1};
  PartSys->usedParticles = many[SEGENV.call / 3 % 5];
  int32_t n = 0; for (int i = 0; i < 4; i++) n += PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->sources[0].source.hue += n * 20; PartSys->applyForce(3); PartSys->applyFriction(3);
  PartSys->update();
}
void mode_i_sized(void) { // per particle size switched on without advanced properties, and advanced properties taken away
  BEGIN(1, 255, 0, SEGLEN > 100)
    PartSys->setBounce(true); PartSys->enableParticleCollisions(true, 200); PartSys->setWallHardness(100);
    PartSys->sources[0].minLife = 100; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 30; PartSys->sources[0].var = 20; PartSys->sources[0].sourceFlags.collide = true;
  NEXT
  PartSys->perParticleSize = true;
  if (SEGENV.call == 20) PartSys->advPartProps = nullptr;
  PartSys->sources[0].source.hue += 20; PartSys->sources[0].size += 11; PartSys->sources[0].sat = 180;
  for (int i = 0; i < 2; i++) PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->update();
}
void mode_i_twice(void) { // update() twice, never, or before the settings
  BEGIN(4, 255, 0, true)
    PartSys->setWrap(true); PartSys->setKillOutOfBounds(true);
    for (int i = 0; i < 4; i++) { PartSys->sources[i].minLife = 20 + i; PartSys->sources[i].maxLife = 60; PartSys->sources[i].v = 30 - 20 * i; PartSys->sources[i].size = i * 60; PartSys->sources[i].sat = 255 - i * 50; PartSys->sources[i].source.hue = i * 60; PartSys->sources[i].source.x = i * PartSys->maxX / 3; PartSys->sources[i].source.vx = 9; }
  NEXT
  if (SEGENV.call % 7 == 3) return;
  PartSys->update();
  for (int i = 0; i < 4; i++) { PartSys->particleMoveUpdate(PartSys->sources[i].source, PartSys->sources[i].sourceFlags); PartSys->sprayEmit(PartSys->sources[i]); if (PartSys->sources[i].source.ttl == 0) PartSys->sources[i].source.ttl = 5; }
  if (SEGENV.call % 5 == 1) { PartSys->setBounce(SEGENV.call & 1); PartSys->setSmearBlur(SEGENV.call); PartSys->update(); }
  PartSys->setMotionBlur(SEGENV.call * 6);
}
void mode_i_own(void) { // particles of the effect itself with size, move with the hard radius of the last one, then collisions
  BEGIN(1, 255, sizeof(PSparticle1D) + 8, true)
    PartSys->enableParticleCollisions(true, 90); PartSys->setBounce(true);
    PartSys->sources[0].minLife = 200; PartSys->sources[0].maxLife = 600; PartSys->sources[0].v = 10; PartSys->sources[0].var = 30; PartSys->sources[0].sourceFlags.collide = true;
    reinterpret_cast<PSparticle1D *>(PartSys->PSdataEnd)->ttl = 60000; reinterpret_cast<PSparticle1D *>(PartSys->PSdataEnd)->vx = 40;
  NEXT
  PSparticle1D &p = *reinterpret_cast<PSparticle1D *>(PartSys->PSdataEnd); PSparticleFlags1D &f = *reinterpret_cast<PSparticleFlags1D *>(PartSys->PSdataEnd + sizeof(PSparticle1D)); PSadvancedParticle1D &a = *reinterpret_cast<PSadvancedParticle1D *>(PartSys->PSdataEnd + sizeof(PSparticle1D) + 1);
  a.size = 200 - SEGENV.call; PSsettings1D how; how.asByte = 0; how.bounce = true; how.colorByAge = true;
  PartSys->particleMoveUpdate(p, f, &how, &a);
  if (SEGENV.call & 8) PartSys->perParticleSize = false; else PartSys->perParticleSize = true;
  PartSys->sources[0].source.x = p.x; PartSys->sources[0].source.hue = p.hue + SEGENV.call * 4; PartSys->sources[0].size = SEGENV.call; PartSys->sources[0].sat = 255;
  PartSys->sprayEmit(PartSys->sources[0]);
  PartSys->applyForce(p, SEGENV.call & 1 ? 3 : -40, a.forcecounter);
  PartSys->update();
}
