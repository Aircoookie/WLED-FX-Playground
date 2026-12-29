// Flow: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Best of both worlds from Palette and Spot effects. By Aircoookie
 */
void mode_flow(void)
{
  unsigned counter = 0;
  if (SEGMENT.speed != 0)
  {
    counter = strip.now * ((SEGMENT.speed >> 2) +1);
    counter = counter >> 8;
  }

  unsigned maxZones = SEGLEN / 6; //only looks good if each zone has at least 6 LEDs
  int zones = (SEGMENT.intensity * maxZones) >> 8;
  if (zones & 0x01) zones++; //zones must be even
  if (zones < 2) zones = 2;
  int zoneLen = SEGLEN / zones;
  int requiredZones = (SEGLEN + zoneLen - 1) / zoneLen;
  zones = requiredZones + 2; //add extra zones to cover beginning and end of segment (compensate integer truncation)
  int offset = ((int)SEGLEN - (zones * zoneLen)) / 2; // center the zones on the segment (can not use bit shift on negative number)

  for (int z = 0; z < zones; z++)
  {
    int pos = offset + z * zoneLen;
    for (int i = 0; i < zoneLen; i++)
    {
      unsigned colorIndex = (i * 255 / zoneLen) - counter;
      int led = (z & 0x01) ? i : (zoneLen -1) -i;
      if (SEGMENT.reverse) led = (zoneLen -1) -led;
      SEGMENT.setPixelColor(pos + led, SEGMENT.color_from_palette(colorIndex, false, true, 255));
    }
  }
}
static const char _data_FX_MODE_FLOW[] PROGMEM = "Flow@!,Zones;;!;;m12=1"; //vertical
