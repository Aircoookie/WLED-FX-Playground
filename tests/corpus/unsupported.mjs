// Effects that cannot work with ABI 1, with the reason. All others are expected to work.
const CHASE = 'its helper chase() asks for SEGMENT.mode, the number of the running built-in effect';
export const UNSUPPORTED = {
  mode_copy_segment: 'reads the pixels of other segments (strip.getSegment)',
  mode_chase_color: CHASE, mode_chase_random: CHASE, mode_chase_rainbow: CHASE, mode_chase_rainbow_white: CHASE,
  mode_morsecode: 'needs the text entered as name of the segment (SEGMENT.name)',
  mode_2Dscrollingtext: 'needs fonts, the name of the segment and time formatting',
  mode_image: 'plays GIF files from the file system of the device',
};
