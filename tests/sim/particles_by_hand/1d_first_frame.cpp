#define BEGIN(sources, fraction, bytes, advanced) ParticleSystem1D *PartSys = nullptr; if (SEGENV.call == 0) { if (!initParticleSystem1D(PartSys, sources, fraction, bytes, advanced)) FX_FALLBACK_STATIC;
#define NEXT } else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
void mode_m_numsources(void) { // the number of sources is changed directly, with advanced properties and additional bytes
  BEGIN(8, 255, 40, true)
    PartSys->setWrap(true);
    for (uint32_t i = 0; i < 8; i++) { PartSys->sources[i].minLife = 100; PartSys->sources[i].maxLife = 200; PartSys->sources[i].v = 20 - 5 * i; PartSys->sources[i].var = 9; PartSys->sources[i].size = i * 20; PartSys->sources[i].sat = 255 - i * 20; PartSys->sources[i].source.hue = i * 30; }
  NEXT
  if (SEGENV.call >= 20) { PartSys->numSources = 4; PartSys->updateSystem(); }
  PartSys->sprayEmit(PartSys->sources[SEGENV.call % PartSys->numSources]);
  PartSys->PSdataEnd[SEGENV.call % 40]++;
  PartSys->update();
}
void mode_m_first(void) { // everything in the first frame before updateSystem(), result of sprayEmit() as index, sources moved like particles
  BEGIN(3, 191, 4, true)
    PartSys->setBounce(true); PartSys->setKillOutOfBounds(true); PartSys->setGravity(-12); PartSys->enableParticleCollisions(true, 100); PartSys->setWallHardness(200);
    for (uint32_t i = 0; i < PartSys->numSources; i++) { PartSys->sources[i].source.x = i * PartSys->maxX / 3; PartSys->sources[i].source.vx = 11 * i - 9; PartSys->sources[i].minLife = 30; PartSys->sources[i].maxLife = 90; PartSys->sources[i].var = 30; PartSys->sources[i].size = 50 * i; PartSys->sources[i].sat = 200; PartSys->sources[i].sourceFlags.collide = i & 1; PartSys->sources[i].sourceFlags.perpetual = true; }
    for (int n = 0; n < 30; n++) { const int32_t index = PartSys->sprayEmit(PartSys->sources[n % 3]); if (index >= 0) { PartSys->particles[index].hue = n * 8; PartSys->advPartProps[index].size = n; PartSys->particleFlags[index].custom1 = n & 1; } }
    PartSys->update(); PartSys->update();
  NEXT
  PSsettings1D moves; moves.asByte = 0; moves.bounce = true;
  for (uint32_t i = 0; i < PartSys->numSources; i++) {
    PartSys->particleMoveUpdate(PartSys->sources[i].source, PartSys->sources[i].sourceFlags, &moves);
    const int32_t index = PartSys->sprayEmit(PartSys->sources[i]);
    if (index > 0) { PartSys->particles[index].hue = index; PartSys->particles[index - 1].vx /= 2; PartSys->advPartProps[index].sat = 100; }
  }
  if (SEGENV.call % 16 == 15) PartSys->setParticleSize(SEGENV.call); if (SEGENV.call % 16 == 7) PartSys->perParticleSize = true;
  if (SEGENV.call % 32 == 31) PartSys->setUsedParticles(SEGENV.call); if (SEGENV.call % 32 == 15) PartSys->setUsedParticles(255);
  if (SEGENV.call == 40) for (uint32_t i = 0; i < PartSys->usedParticles; i++) PartSys->particles[i].ttl = 0;
  PartSys->update();
}
