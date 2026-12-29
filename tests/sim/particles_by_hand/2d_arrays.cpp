#define BEGIN(sources, extra, adv, sizes) ParticleSystem2D *PartSys = nullptr; const bool first = SEGENV.call == 0; if (first) { if (!initParticleSystem2D(PartSys, sources, extra, adv, sizes)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
#define SRC(n) PartSys->sources[n]
static void start(PSsource &s, int x, int y, int vx, int vy, int var, int hue) { s.minLife = 60; s.maxLife = 200; s.source.x = x; s.source.y = y; s.source.hue = hue; s.vx = vx; s.vy = vy; s.var = var; s.source.ttl = 500; }

void mode_g_sizes_off() {
  /// advPartSize = nullptr from frame 10 on: sizes stay as they are; additional bytes used through PSdataEnd before and after
  BEGIN(1, 16, true, true)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 25, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->perParticleSize = true;
    for (uint32_t i = 0; i < PartSys->usedParticles; i++) { PartSys->advPartProps[i].size = 60; PartSys->advPartSize[i].grow = true; PartSys->advPartSize[i].growspeed = 5; PartSys->advPartSize[i].maxsize = 200; PartSys->advPartSize[i].asymmetry = 100; } }
  if (SEGENV.call == 10) { PartSys->advPartSize = nullptr; PartSys->updateSystem(); }
  PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_g_adv_off() {
  /// both advanced arrays switched off at frame 10
  BEGIN(1, 0, true, true)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 25, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->perParticleSize = true; PartSys->enableParticleCollisions(true, 200); SRC(0).sourceFlags.collide = true;
    for (uint32_t i = 0; i < PartSys->usedParticles; i++) PartSys->advPartProps[i].size = 60; }
  if (SEGENV.call == 10) { PartSys->advPartSize = nullptr; PartSys->advPartProps = nullptr; }
  PartSys->sprayEmit(SRC(0)); PartSys->applyForce(3, -2);
  PartSys->update();
}
void mode_g_array_moved() {
  /// the arrays start 4 particles later in every other frame
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 25, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  PartSys->usedParticles -= first ? 4 : 0;
  if (SEGENV.call & 1) { PartSys->particles += 4; PartSys->particleFlags += 4; }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_g_xpixel() {
  /// maxXpixel is smaller than the segment, but the walls stay
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 25, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  PartSys->maxYpixel = PartSys->maxYpixel / 2;
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_g_num_sources() {
  /// numSources written directly: PSdataEnd follows after updateSystem()
  BEGIN(8, 64, false, false)
  if (first) { for (int i = 0; i < 4; i++) start(SRC(i), PartSys->maxX / 2, PartSys->maxY / 2, 10 * i, 20, 25, 60 * i); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  PartSys->numSources = SEGENV.call < 10 ? 8 : 4; PartSys->updateSystem();
  uint8_t *mine = PartSys->PSdataEnd; mine[0]++; SRC(1).source.hue = mine[0] * 5;
  for (uint32_t i = 0; i < 4; i++) PartSys->sprayEmit(SRC(i));
  PartSys->update();
}
void mode_g_per_particle_size() {
  /// perParticleSize toggled every few frames, setParticleSize() in between, blur and background in the middle
  BEGIN(1, 0, true, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 25, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->enableParticleCollisions(true, 100); SRC(0).sourceFlags.collide = true; SRC(0).size = 90; }
  if (SEGENV.call % 7 == 3) PartSys->perParticleSize = !PartSys->perParticleSize;
  if (SEGENV.call % 11 == 5) PartSys->setParticleSize(SEGENV.call * 5);
  if (SEGENV.call == 20) PartSys->setSmearBlur(40);
  if (SEGENV.call == 25) PartSys->setMotionBlur(200);
  if (SEGENV.call == 30) { PartSys->setGravity(-20); PartSys->setColorByAge(true); }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
