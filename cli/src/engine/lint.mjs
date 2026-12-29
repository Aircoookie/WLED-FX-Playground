// Compares the metadata string of an effect with its code. Wrong metadata means missing or dead sliders in the WLED app:
// easy to check here, hard to see in a picture.

const FIELD_OF = { sx: 'speed', ix: 'intensity', c1: 'custom1', c2: 'custom2', c3: 'custom3', o1: 'check1', o2: 'check2', o3: 'check3' };
const STANDARD_LABEL = { sx: 'Effect speed', ix: 'Effect intensity' };

/** Replaces comments and string contents by spaces, so that positions stay the same. */
export function blankComments(source) {
	return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, text => text.replace(/[^\n]/g, ' '));
}
export function position(source, index) {
	const before = source.slice(0, index);
	return { line: before.split('\n').length, col: index - before.lastIndexOf('\n') };
}

/** The metadata in the form the tool shows to people and models. */
export function describeMeta(text, parseMeta) {
	const [name, rest = ''] = text.split('@'), parsed = parseMeta(text), fields = rest.split(';');
	const labels = (fields[0] ?? '').split(','), flags = fields[3] ?? '';
	const defaults = Object.fromEntries(Object.entries(parsed.defaults ?? {}).map(([k, v]) => [k, Number(v)]).filter(([, v]) => Number.isFinite(v)));
	const hasRest = text.includes('@');                     // without "@" WLED shows speed, intensity, three colors and the palette
	const controls = Object.keys(FIELD_OF).flatMap((key, i) => {
		const label = hasRest ? (labels[i] ?? '').trim() : i < 2 ? '!' : '';
		return label ? [{ key, label: label === '!' ? STANDARD_LABEL[key] ?? key : label, default: defaults[key] ?? (i < 4 ? 128 : i === 4 ? 16 : 0), max: i < 4 ? 255 : i === 4 ? 31 : 1 }] : [];
	});
	const colors = hasRest ? (fields[1] ?? '').split(',').map(c => c.trim() !== '') : [true, true, true];
	return {
		name, text, controls, colors, defaults, flags,
		palette: hasRest ? (fields[2] ?? '').trim() !== '' : true,
		strip: !/[02]/.test(flags) || /1/.test(flags), matrix: /2/.test(flags), sound: /[vf]/.test(flags),
	};
}

export function lint(source, meta, builtinNames) {
	const out = [], code = blankComments(source), at = source.search(/_data_FX_MODE_/);
	const metaPos = position(source, at < 0 ? 0 : at);
	const add = (rule, message, pos = metaPos, extra) => out.push({ severity: 'warning', ...pos, code: rule, message, ...extra });
	if (!meta.text.includes('@') && meta.text.includes(';')) add('META_NO_AT', 'the metadata string has fields, but no "@" behind the name: WLED takes all of it as the name');
	const find = pattern => { const m = pattern.exec(code); return m && position(source, m.index); };
	const shown = key => meta.controls.find(c => c.key === key);

	for (const [key, field] of Object.entries(FIELD_OF)) {
		const used = find(new RegExp(`\\b(?:SEGMENT|SEGENV)\\s*\\.\\s*${field}\\b`)) ?? (key === 'sx' ? find(/\bSPEED_FORMULA_L\b/) : null);
		if (used && !shown(key)) add('META_MISSING_CONTROL', `the code reads ${field}, but the metadata string does not show a control for it (key ${key})`, used);
		if (!used && shown(key)) add('META_UNUSED_CONTROL', `the metadata string shows "${shown(key).label}" (key ${key}), but the code never reads SEGMENT.${field}`, metaPos, { key });
	}
	const palette = find(/\b(?:color_from_palette|SEGPALETTE|ParticleSystem[12]D)\b/);     // particles have the colors of the palette
	if (palette && !meta.palette) add('META_NO_PALETTE', 'the code uses the palette, but the palette field of the metadata string is empty, so that the user cannot choose one', palette);
	if (!palette && meta.palette && !find(/\bcolor_wheel\b/)) add('META_UNUSED_PALETTE', 'the metadata string offers a palette, but the code never uses it');
	const twoD = find(/\b(?:\w*PixelColorXY|SEG_H|drawLine|drawCircle|fillCircle|wu_pixel|move[XY]|ParticleSystem2D)\b/);
	if (twoD && !meta.matrix) add('META_NO_2D', 'the code draws in 2D, but the flags of the metadata string do not contain 2', twoD);
	const sound = find(/\bgetAudioData\b|\bum_data\b/);
	if (sound && !meta.sound) add('META_NO_SOUND', 'the code uses sound, but the flags of the metadata string contain neither v (volume) nor f (frequencies)', sound);
	for (const [i, visible] of [meta.colors[0], meta.colors[1], meta.colors[2]].entries()) {
		const used = find(new RegExp(`\\bSEGCOLOR\\s*\\(\\s*${i}\\s*\\)`));
		if (used && !visible && i > 0) add('META_MISSING_COLOR', `the code uses SEGCOLOR(${i}), but the metadata string does not show color ${i + 1}`, used);
	}
	if (builtinNames.has(meta.name.trim().toLowerCase())) add('NAME_TAKEN', `"${meta.name}" is a built-in effect of WLED and devices refuse a second one with this name; choose another name`, metaPos, { hint: 'names that are taken: wledfx api effects (MCP: fx_docs with search "effects")' });
	return out;
}
