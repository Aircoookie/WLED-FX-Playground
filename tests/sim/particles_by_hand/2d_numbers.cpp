#define BEGIN(sources, extra, adv, sizes) ParticleSystem2D *PartSys = nullptr; const bool first = SEGENV.call == 0; if (first) { if (!initParticleSystem2D(PartSys, sources, extra, adv, sizes)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
#define SRC(n) PartSys->sources[n]
static void start(PSsource &s, int x, int y, int vx, int vy, int var, int hue) { s.minLife = 60; s.maxLife = 200; s.source.x = x; s.source.y = y; s.source.hue = hue; s.vx = vx; s.vy = vy; s.var = var; s.source.ttl = 500; }

void mode_control() {
  /// control
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 15, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setGravity(); PartSys->setMotionBlur(100); }
  SRC(0).source.hue += 3;
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_minus1_vx() {
  /// number of sprayEmit() used without a check, all particles in use: particles[-1].vx, .vy
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 15, 0); PartSys->setUsedParticles(20); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 2; i++) { int32_t n = PartSys->sprayEmit(SRC(0)); PartSys->particles[n].vx = 5 + (SEGENV.call & 15); PartSys->particles[n].vy = 20; }
  PartSys->update();
}
void mode_minus1_ttl() {
  /// the same with particles[-1].ttl = 200
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 15, 0); PartSys->setUsedParticles(20); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 2; i++) { int32_t n = PartSys->sprayEmit(SRC(0)); PartSys->particles[n].ttl = 200; }
  PartSys->update();
}
void mode_minus1_hue() {
  /// the same with particles[-1].hue and .sat
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 15, 0); PartSys->setUsedParticles(20); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 2; i++) { int32_t n = PartSys->sprayEmit(SRC(0)); PartSys->particles[n].hue = SEGENV.call * 5; PartSys->particles[n].sat = 200; }
  PartSys->update();
}
void mode_minus1_flags() {
  /// the same with particleFlags[-1].perpetual
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 15, 0); PartSys->setUsedParticles(20); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 2; i++) { int32_t n = PartSys->sprayEmit(SRC(0)); PartSys->particleFlags[n].perpetual = SEGENV.call & 1; }
  PartSys->update();
}
void mode_friction_one() {
  /// applyFriction() for single particles
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 60, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(SRC(0));
  for (uint32_t i = 0; i < PartSys->usedParticles; i += 2) PartSys->applyFriction(PartSys->particles[i], 5 + (i & 31));
  PartSys->update();
}
void mode_friction_all() {
  /// applyFriction() for all particles
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 60, 0); SRC(0).sourceFlags.collide = true; PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->enableParticleCollisions(true, 100); }
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(SRC(0));
  PartSys->applyFriction(5 + (SEGENV.call & 31));
  PartSys->update();
}
void mode_friction_one16() {
  /// applyFriction(particle, 16) for single particles
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 60, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(SRC(0));
  for (uint32_t i = 0; i < PartSys->usedParticles; i++) PartSys->applyFriction(PartSys->particles[i], 16);
  PartSys->update();
}
void mode_friction_all16() {
  /// applyFriction(16) for all particles
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 60, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 3; i++) PartSys->sprayEmit(SRC(0));
  PartSys->applyFriction(16);
  PartSys->update();
}
