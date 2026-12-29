import { short } from './diag.js';

// The metadata text of an effect: "Name@slider,slider,...;colors;palette;flags;defaults", see https://kno.wled.ge/interfaces/json-api/#effect-metadata
const NAME = /^_data_FX_MODE_/;

// Returns {name, meta, warnMissing: reports that the effect has no metadata, only of interest if everything else is right}
export function effectMetadata(decls, effect, options, diag) {
  const found = decls.filter((d) => d.k === 'var' && NAME.test(d.name || '')), last = found[found.length - 1];
  const init = last?.init, text = init && (init.style === 'copy' ? init.e : (init.items || init.args)[0]);
  if (last && (!text || text.k !== 'str')) diag.error(last.tok, `'${last.name}' must be a text`, `static const char ${last.name}[] PROGMEM = "My Effect@Speed;!,!;!;1";`);
  else if (last) {
    const meta = fromBytes(text.v);
    if (meta === null) { diag.error(text.tok, 'the metadata contains bytes that are no characters (UTF-8)'); return { meta: '', name: '' }; }
    const { errors } = diag, name = meta.split('@')[0];
    check(meta, text.tok, diag);
    return diag.errors > errors ? { meta: '', name: short(name) } : { meta, name };
  }
  const base = (effect ? effect.name.replace(/^mode_/, '').replace(/^2D_?/i, '') : '').replace(/_+/g, ' ').trim() || 'My effect';
  const name = options.name || base[0].toUpperCase() + base.slice(1);
  const warnMissing = () => { if (effect && !last) diag.warn(effect.tok, `the text with name and sliders of the effect is missing: it is called '${name}' and gets all sliders`, `static const char _data_FX_MODE_${effect.name.replace(/^mode_/, '').toUpperCase()}[] PROGMEM = "${name}@Speed,Intensity;!,!;!;1";`); };
  return { meta: `${name}@!,!,!,!,!,!,!,!;!,!,!;!;12`, name, warnMissing };
}

// Texts of the program contain one character for each byte (UTF-8)
function fromBytes(s) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); } catch { return null; }
}

function check(s, tok, diag) {
  const bytes = new TextEncoder().encode(s).length;
  const error = (message, hint) => diag.error(tok, message, hint);
  if (!s.split('@')[0].trim()) return error('the metadata must start with the name of the effect', '"My Effect@Speed;!,!;!;1"');
  const bad = [...s].find((c) => c < ' ' || '<>"\\'.includes(c));
  if (bad) return error(`the metadata must not contain ${bad < ' ' ? 'control characters' : `the character ${bad}`}`);
  if (bytes < 3) return error('the metadata is too short', '"My Effect@Speed;!,!;!;1"');
  if (bytes > 255) return error(`the metadata is too long: ${bytes} bytes, at most 255 are possible`);
  const warn = (message, hint) => diag.warn(tok, message, hint);
  if (!s.includes('@')) return s.includes(';') ? warn("there is no '@' behind the name of the effect", '"Name@sliders;colors;palette;flags;defaults"') : undefined;
  const [, ...rest] = s.split('@'), parts = rest.join('@').split(';');
  if (parts.length > 5) return warn(`the metadata has ${parts.length} parts, only 5 are used`, 'Name@sliders;colors;palette;flags;defaults');
  if (parts[0].split(',').length > 8) return warn(`the metadata has ${parts[0].split(',').length} sliders and checkboxes, at most 8 are possible`, '5 sliders (speed, intensity, custom1..3) and 3 checkboxes');
  if (parts[1] && parts[1].split(',').length > 3) return warn(`the metadata has ${parts[1].split(',').length} colors, at most 3 are possible`);
  if (parts[3] && !/^[0123vf]*$/.test(parts[3])) return warn(`unknown flags '${parts[3]}' in the metadata`, '1: strip, 2: matrix, v: uses volume, f: uses frequencies, 0: single pixel');
  for (const d of parts[4] ? parts[4].split(',') : []) {
    const m = d.trim().match(/^(\w+)=(-?\d+)$/);
    if (!m) return warn(`'${d}' is no default value`, 'sx=128,ix=64,pal=11');
    if (!DEFAULTS.has(m[1])) return warn(`unknown default value '${m[1]}'`, `possible are ${[...DEFAULTS].join(', ')}`);
  }
  return undefined;
}
const DEFAULTS = new Set(['sx', 'ix', 'c1', 'c2', 'c3', 'o1', 'o2', 'o3', 'pal', 'm12', 'si', 'fx', 'mi', 'rY', 'mY', 'rev', 'of', 'gp', 'sp', 'col', 'bri', 'transpose']);
