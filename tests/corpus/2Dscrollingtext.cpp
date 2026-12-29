// Scrolling Text: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

////////////////////////////
//     2D Scrolling text  //
////////////////////////////
void mode_2Dscrollingtext(void) {
  if (!strip.isMatrix || !SEGMENT.is2D()) FX_FALLBACK_STATIC; // not a 2D set-up
  FontManager fontManager(&SEGMENT);
  const int cols = SEG_W;
  const int rows = SEG_H;

  // generate time/date if there are any # tokens or no segment name set
  char text[WLED_MAX_SEGNAME_LEN+1] = {'\0'};
  size_t result_pos = 0;
  char sec[5];
  int  AmPmHour = hour(localTime);
  bool isitAM = true;
  if (useAMPM) {
    if (AmPmHour > 11) { AmPmHour -= 12; isitAM = false; }
    if (AmPmHour == 0) { AmPmHour  = 12; }
    strcpy_P(sec, isitAM ? " AM" : " PM");
  } else {
    sprintf_P(sec, ":%02d", second(localTime));
  }

  // prepare text string from segment name
  size_t len = 0;
  if (SEGMENT.name) len = strlen(SEGMENT.name); // note: SEGMENT.name is limited to WLED_MAX_SEGNAME_LEN
  if (len == 0) {
    // fallback if empty segment name: display date and time "#MON #DD #YYYY #TIME"
    sprintf_P(text, "%s %d, %d %d:%02d%s", monthShortStr(month(localTime)), day(localTime), year(localTime), AmPmHour, minute(localTime), sec);
    fontManager.cacheNumbers(true); // cache all numbers when using clock to avoid frequent re-caching
  } else {
    size_t i = 0;
    while (i < len) {
      if (SEGMENT.name[i] == '#') {
        char token[7]; // copy up to 6 chars + null terminator
        bool zero = false; // a 0 suffix means display leading zeros
        size_t j = 0;
        while (j < 6 && i + j < len) {
          token[j] = std::toupper(SEGMENT.name[i + j]);
          if(token[j] == '0')
            zero = true; // 0 suffix found. Note: there is an edge case where a '0' could be part of a trailing text and not the token, handling it is not worth the effort
          j++;
        }
        token[j] = '\0';
        int advance = 5; // number of chars to advance in 'text' after processing the token

        // Process token
        char temp[32];
        if      (!strncmp_P(token,"#DATE",5))  sprintf_P(temp, zero?"%02d.%02d.%04d":"%d.%d.%d",   day(localTime),   month(localTime),  year(localTime));
        else if (!strncmp_P(token,"#DDMM",5))  sprintf_P(temp, zero?"%02d.%02d"     :"%d.%d",      day(localTime),   month(localTime));
        else if (!strncmp_P(token,"#MMDD",5))  sprintf_P(temp, zero?"%02d/%02d"     :"%d/%d",      month(localTime), day(localTime));
        else if (!strncmp_P(token,"#TIME",5))  sprintf_P(temp, zero?"%02d:%02d%s"   :"%2d:%02d%s", AmPmHour,         minute(localTime), sec);
        else if (!strncmp_P(token,"#HHMM",5))  sprintf_P(temp, zero?"%02d:%02d"     :"%d:%02d",    AmPmHour,         minute(localTime));
        else if (!strncmp_P(token,"#YYYY",5))  sprintf_P(temp,          "%04d"                 ,         year(localTime));
        else if (!strncmp_P(token,"#MONL",5))  strlcpy  (temp, monthStr(month(localTime)), sizeof(temp));
        else if (!strncmp_P(token,"#DDDD",5))  strlcpy  (temp, dayStr(weekday(localTime)), sizeof(temp));
        else if (!strncmp_P(token,"#YY",3))  { sprintf  (temp,          ("%02d")                     ,         year(localTime)%100); advance = 3; }
        else if (!strncmp_P(token,"#HH",3))  { sprintf  (temp, zero?    ("%02d")          :    ("%d"),         AmPmHour); advance = 3; }
        else if (!strncmp_P(token,"#MM",3))  { sprintf  (temp, zero?    ("%02d")          :    ("%d"),         minute(localTime)); advance = 3; }
        else if (!strncmp_P(token,"#SS",3))  { sprintf  (temp, zero?    ("%02d")          :    ("%d"),         second(localTime)); advance = 3; }
        else if (!strncmp_P(token,"#MON",4)) { strlcpy  (temp, monthShortStr(month(localTime)), sizeof(temp)); advance = 4; }
        else if (!strncmp_P(token,"#MO",3))  { sprintf  (temp, zero?    ("%02d")          :    ("%d"),         month(localTime)); advance = 3; }
        else if (!strncmp_P(token,"#DAY",4)) { strlcpy  (temp, dayShortStr(weekday(localTime)), sizeof(temp)); advance = 4; }
        else if (!strncmp_P(token,"#DD",3))  { sprintf  (temp, zero?    ("%02d")          :    ("%d"),         day(localTime)); advance = 3; }
        else { temp[0] = '#'; temp[1] = '\0'; zero = false; advance = 1; } // Unknown token, just copy the #

        if(zero) advance++; // skip the '0' suffix
        size_t temp_len = strlen(temp);
        if (result_pos + temp_len < WLED_MAX_SEGNAME_LEN) {
          strcpy(text + result_pos, temp);
          result_pos += temp_len;
        }
        fontManager.cacheNumbers(true); // cache all numbers when using clocks to avoid frequent re-caching
        i += advance;
      }
      else {
        if (result_pos < WLED_MAX_SEGNAME_LEN) {
          text[result_pos++] = SEGMENT.name[i++]; // no token, just copy char
        } else
          break; // buffer full
      }
    }
  }

  // Font selection
  bool useCustomFont = SEGMENT.check2;
  uint8_t fontNum = map(SEGMENT.custom2, 0, 255, 0, 4);

  // letters orientation: -2/+2 = upside down, -1 = 90° clockwise, 0 = normal, 1 = 90° counterclockwise
  const int8_t rotate = map(SEGMENT.custom3, 0, 31, -2, 2);
  const bool isRotated = (rotate == 1 || rotate == -1); // +/- 90° rotated, swap width and height for calculations

  // Load the font
  if (!fontManager.loadFont(fontNum, text, useCustomFont)) return; // note: FontManageraccess can lead to crashes if font loading fails due to low heap

  // Get font dimensions
  uint8_t fontHeight = fontManager.getFontHeight();
  uint8_t fontWidth = fontManager.getFontWidth(); // for fonts with variable width, this is the max letter width
  uint8_t letterSpacing = isRotated ? 1 : fontManager.getFontSpacing(); // when rotated use spacing of 1, otherwise use font defined spacing

  // Calculate total text width
  int totalTextWidth = 0;
  int idx = 0;
  const int numberOfChars = utf8_strlen(text);

  for (int c = 0; c < numberOfChars; c++) {
    uint8_t charLen;
    uint32_t unicode = utf8_decode(&text[idx], &charLen);
    idx += charLen;

    if (isRotated) {
      totalTextWidth += fontHeight + letterSpacing; // use height when rotated, spacing of 1
    } else {
      totalTextWidth += fontManager.getGlyphWidth(unicode) + letterSpacing;
    }
  }
  totalTextWidth -= letterSpacing; // remove spacing after last character
  const uint32_t scrollInterval = map(SEGMENT.speed, 0, 255, 250, 50);
  const bool scrollStepDue = strip.now - SEGENV.step >= scrollInterval;

  // y-offset calculation
  int yoffset = map(SEGMENT.intensity, 0, 255, -rows / 2, rows / 2);

  if (totalTextWidth <= cols) {
    // if text fits matrix width, scroll vertically
    int speed = map(SEGMENT.speed, 0, 255, 5000, 1000);
    int frac = strip.now % speed + 1;
    if (SEGMENT.intensity == 255) {
      yoffset = (2 * frac * rows)/speed - rows;
    } else if (SEGMENT.intensity == 0) {
      yoffset = rows - (2 * frac * rows)/speed;
    }
  }

  // scroll step (AUX0 is current scrolling offset)
  if (scrollStepDue) {
    if (totalTextWidth > cols) {
      if (SEGMENT.check3) { // reverse direction
        if (SEGENV.aux0 == 0) SEGENV.aux0 = totalTextWidth + cols - 1;
        else --SEGENV.aux0;
      } else {
        ++SEGENV.aux0 %= totalTextWidth + cols;
      }
    } else {
      SEGENV.aux0 = (cols + totalTextWidth) / 2; // text fits, position it at the center
    }
    ++SEGENV.aux1 &= 0xFF; // color shift
    SEGENV.step = strip.now;
  }

  SEGMENT.fade_out(255 - (SEGMENT.custom1>>4));  // trail
  uint32_t col1 = SEGMENT.color_from_palette(SEGENV.aux1, false, PALETTE_SOLID_WRAP, 0);
  uint32_t col2 = BLACK;

  // if gradient is selected and palette is default (0) drawCharacter() uses gradient from SEGCOLOR(0) to SEGCOLOR(2)
  // otherwise col2 == BLACK means use currently selected palette for gradient
  // if gradient is not selected set both colors the same
  if (SEGMENT.check1) { // use gradient
    if (SEGMENT.palette == 0) { // use colors for gradient
      col1 = SEGCOLOR(0);
      col2 = SEGCOLOR(2);
    }
  } else col2 = col1; // force characters to use single color (from palette)

  // Draw characters
  idx = 0;
  int currentXOffset = 0; // offset of current glyph from text start

  for (int c = 0; c < numberOfChars; c++) {
    uint8_t charLen;
    uint32_t unicode = utf8_decode(&text[idx], &charLen);
    idx += charLen;
    int unrotatedWidth = fontManager.getGlyphWidth(unicode);
    int glyphWidth  = isRotated ? fontHeight     : unrotatedWidth;  // use font height for width if 90° rotated
    int glyphHeight = isRotated ? unrotatedWidth : fontHeight;      // use (variable) glyph-width for height if 90° rotated
    int drawX = int(cols) - int(SEGENV.aux0) + currentXOffset;      // aux0 is (scrolling) offset, no offset position is right side boarder (cols)
    if (drawX >= cols) break; // skip if character is off-screen on the right
    int advance = glyphWidth + letterSpacing;

    if (drawX + advance < 0) {
      currentXOffset += advance;
      continue; // Skip if off-screen on the left
    }

    int16_t drawY = yoffset + (rows - glyphHeight) / 2; // center glyph vertically

    fontManager.drawCharacter(unicode, drawX, drawY, col1, col2, rotate);
    currentXOffset += advance;
  }
}
static const char _data_FX_MODE_2DSCROLLTEXT[] PROGMEM = "Scrolling Text@!,Y Offset,Trail,Font size,Rotate,Gradient,Custom Font,Reverse;!,!,Gradient;!;2;ix=128,c1=0,rev=0,mi=0,rY=0,mY=0";
