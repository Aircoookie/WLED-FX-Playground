// Metadata string of an effect, read like WLED's own interface does (setEffectParameters() in wled00/data/index.js):
// "Name@slider,slider,..,checkbox,..;color,color,color;palette;flags;defaults", "!" = WLED's standard label
const SLIDERS = ['sx', 'ix', 'c1', 'c2', 'c3'], CHECKS = ['o1', 'o2', 'o3'];
export const STANDARD = { sx: 128, ix: 128, c1: 128, c2: 128, c3: 16, o1: 0, o2: 0, o3: 0, pal: 0 };
// key in the metadata -> name in sim.configure()
export const SETTING = {
  sx: 'speed', ix: 'intensity', c1: 'custom1', c2: 'custom2', c3: 'custom3', o1: 'check1', o2: 'check2', o3: 'check3', pal: 'palette', m12: 'map1D2D', si: 'soundSim',
};

export function parseMeta(meta) {
  const at = meta.indexOf('@'), name = at < 0 ? meta : meta.slice(0, at), described = at >= 0 && at + 1 < meta.length;
  const sections = described ? meta.slice(at + 1).split(';') : ['!,!', '!,!,!', '!'], [labels = '', colors = '', palette = '', flags = ''] = sections;
  const defaults = sections.length > 1 ? sections.at(-1) : '';   // WLED takes the last section, "Flow Stripe" has only four
  const list = labels.split(',').map(s => s.trim()), values = {};
  for (const d of defaults.split(',')) {
    const [key, value] = d.split('=').map(s => s.trim());
    if (/^-?\d+$/.test(value ?? '')) values[key] = +value;
  }
  const controls = (ids, from) => ids.map((id, i) => ({ id, label: list[from + i] || '', default: values[id] ?? STANDARD[id] })).filter(c => c.label);
  const has = letter => flags.includes(letter);
  return {
    name, sliders: controls(SLIDERS, 0), checks: controls(CHECKS, 5),
    colors: colors.split(',').slice(0, 3).map((label, index) => ({ index, label: label.trim() })).filter(c => c.label),
    palette: palette.trim() !== '',
    flags: { d0: has('0'), d1: has('1') || !(has('0') || has('2')), d2: has('2'), audio: has('v') || has('f'), volume: has('v'), frequency: has('f') },
    defaults: values,
  };
}
// Defaults of the metadata as settings for sim.configure()
export function defaultSettings(info) {
  const out = {};
  for (const [key, value] of Object.entries({ ...STANDARD, ...info.defaults })) if (SETTING[key]) out[SETTING[key]] = key[0] === 'o' ? !!value : value;
  return out;
}
