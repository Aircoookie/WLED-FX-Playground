// Raw volume with its own smoothing, a peak marker above the bar
void mode_meter_b() {
  um_data_t* um = getAudioData();
  const int raw = *(int16_t*)um->u_data[1];
  const uint8_t dt = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) : 0;
  SEGENV.step = strip.now;
  float* smooth = nullptr;
  if (!SEGENV.allocateData(2 * sizeof(float))) FX_FALLBACK_STATIC;
  smooth = (float*)SEGENV.data;                                   // [0] bar, [1] peak, both 0 to 1
  const float now = MIN(raw * (SEGMENT.intensity + 20) / 30000.0f, 1.0f);
  if (now > smooth[0]) smooth[0] = now; else smooth[0] = MAX(now, smooth[0] - dt * 0.002f);
  if (now > smooth[1]) smooth[1] = now; else smooth[1] = MAX(now, smooth[1] - dt * 0.0006f);
  const int bar = smooth[0] * SEGLEN + 0.5f, peak = smooth[1] * SEGLEN - 0.5f;
  SEGMENT.fill(BLACK);
  for (int i = 0; i < bar; i++) SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(i * 255 / SEGLEN, false, false, 0));
  if (peak >= bar && smooth[1] > 0) SEGMENT.setPixelColor(peak, SEGMENT.color_from_palette(peak * 255 / SEGLEN, false, false, 0));
}
static const char _data_FX_MODE_METER_B[] PROGMEM = "Meter B@,Sensitivity;!;!;1v;pal=11";
