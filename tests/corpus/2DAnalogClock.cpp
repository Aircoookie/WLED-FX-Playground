// Analog Clock 2D: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

///////////////////////////////////////////////////////////////////////////////
//***************************  2D routines  ***********************************


/////////////////////////////
//    2D Analog Clock      //
/////////////////////////////
void mode_2DAnalogClock(void) {                  // By Andras Fekete (bandi13)
  if (!strip.isMatrix || !SEGMENT.is2D()) FX_FALLBACK_STATIC; // not a 2D set-up
  const int cols = SEG_W;
  const int rows = SEG_H;

  // use odd sized circle, to have a well-defined center pixel
  const int centerX = (cols - 1) / 2;
  const int centerY = (rows - 1) / 2;

  const int radius = min(centerX, centerY);
  const bool soft = radius > 6 && SEGMENT.check2;

  SEGMENT.fadeToBlackBy(240);
  SEGMENT.drawCircle(centerX, centerY, radius, DARKGREY, soft);
  if (radius > 8) SEGMENT.drawCircle(centerX, centerY, radius-1, DARKGREY, soft); // thicker circle

  unsigned hoursInDay =  hour(localTime) % 12;  // analog clock is always 12 hours not 24 hours
  unsigned minutesInDay = minute(localTime);
  unsigned secondsInDay = second(localTime);

  float hourAngle = radians(30.0f * (hoursInDay + minutesInDay / 60.0f) - 90.0f);
  int hourLen = radius / 2;
  int hourX = centerX + hourLen * cos_t(hourAngle);
  int hourY = centerY + hourLen * sin_t(hourAngle);

  float minuteAngle = radians(6.0f * (minutesInDay + secondsInDay / 60.0f) - 90.0f);
  int minuteLen = (radius * 7) / 10;
  int minuteX = centerX + minuteLen * cos_t(minuteAngle);
  int minuteY = centerY + minuteLen * sin_t(minuteAngle);

  if (SEGMENT.check1) {
    float secondAngle = radians(6.0f * secondsInDay - 90.0f);
    int secondLen = (radius * 9) / 10;
    int secondX = centerX + secondLen * cos_t(secondAngle);
    int secondY = centerY + secondLen * sin_t(secondAngle);
    SEGMENT.drawLine(centerX, centerY, secondX, secondY, SEGCOLOR(2) != BLACK ? SEGCOLOR(2) : BLUE, soft);
  }

  SEGMENT.drawLine(centerX, centerY, minuteX, minuteY, SEGCOLOR(1) != BLACK ? SEGCOLOR(1) : GREEN, soft);
  SEGMENT.drawLine(centerX, centerY, hourX, hourY, SEGCOLOR(0) != BLACK ? SEGCOLOR(0) : RED, soft);

} // mode_2DAnalogClock()
static const char _data_FX_MODE_2DANALOGCLOCK[] PROGMEM = "Analog Clock 2D@,,,,,Seconds,Soft;Hour,Minute,Second;;2;o1=1,o2=1";
