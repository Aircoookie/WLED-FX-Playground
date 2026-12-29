// Text output. Messages have the form file:line:col: severity: text, which editors and agents recognize.
import { clean } from '../text.mjs';

const PATCH = 28; // Claude counts one token per 28 x 28 pixels of a picture
export const pictureTokens = png => { const view = Buffer.from(png.buffer, png.byteOffset, 24); return Math.ceil(view.readUInt32BE(16) / PATCH) * Math.ceil(view.readUInt32BE(20) / PATCH); };
const pictureSize = png => { const view = Buffer.from(png.buffer, png.byteOffset, 24); return `${view.readUInt32BE(16)}x${view.readUInt32BE(20)}`; };
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function diagnosticLines(path, { diagnostics = [], trap, findings = [] }) {
	const file = clean(path, 1000);
	const lines = diagnostics.map(d => `${file}:${d.line}:${d.col}: ${d.severity}: ${d.message}${d.code === 'COMPILER' ? '' : ` [${d.code}]`}${d.hint ? `\n    hint: ${d.hint}` : ''}`);
	if (trap) lines.push(`${file}:${trap.line ? `${trap.line}:` : ''} error: ${trap.message}${trap.frame === undefined ? '' : ` in frame ${trap.frame}`} [TRAP]`);
	for (const f of findings) lines.push(`${f.line ? `${file}:${f.line}: ` : ''}${f.severity}: ${f.message} [${f.code}]`);
	return lines;
}

export function summary({ ok, meta, size, diagnostics = [], trap, findings = [], compiler, statistics, tested }) {
	const all = [...diagnostics, ...(trap ? [{ severity: 'error' }] : []), ...findings], n = severity => all.filter(f => f.severity === severity).length;
	const parts = [`${count(n('error'), 'error')}, ${count(n('warning'), 'warning')}, ${count(n('note'), 'note')}`];
	if (tested) parts[0] += ` (self-test with ${tested.join(', ')} LEDs, all controls at both ends, 25 and 100 frames per second, after 10 days)`;
	if (compiler?.wasmBytes) parts.push(`module ${compiler.wasmBytes} bytes`);
	if (statistics) parts.push(`${statistics.dataBytes ?? 0} bytes of effect memory with ${size} LEDs`);
	return `${ok ? 'ok' : 'failed'}: ${meta ? `"${meta.name}", ` : ''}${parts.join(', ')}`;
}

const percent = v => `${Math.round(v * 100)} %`;
function statisticsLines(s, size) {
	const motion = Object.entries(s.motion).map(([axis, m]) => `${axis}: ${m.direction === 'none' ? 'none seen' : m.direction === 'unclear' ? 'no clear direction' : `towards ${m.direction} ${axis}, about ${Math.abs(m.ledsPerSecond)} LEDs/s${m.repeats ? ' (repeating pattern, the real speed can be another one)' : ''}`}`);
	const duration = s.frames * s.msPerFrame / 1000, slow = duration < 8 && s.change.identicalFrames < 0.98 && s.change.meanPerFrame < 0.5;
	const { neverLit, litBox } = s, dark = !neverLit.count || !litBox ? '' : litBox.y ? `, ${neverLit.count} LEDs never lit (lit area: x ${litBox.x.join('-')}, y ${litBox.y.join('-')})` : `, never lit: ${neverLit.ranges.join(' ')}${neverLit.more ? ' ...' : ''}`;
	return [
		`film: ${duration.toFixed(1)} s, ${s.frames} frames, one every ${Math.round(s.msPerFrame)} ms, ${size} LEDs${slow ? '; little happens: 12 seconds show more of a slow effect' : ''}`,
		`light: ${percent(s.litFraction)} of the LEDs lit, light of the whole picture ${s.brightness.mean} of 1 on average (${s.brightness.min} to ${s.brightness.max})${dark}`,
		`colors: ${Object.entries(s.colors).map(([name, v]) => `${name} ${percent(v)}`).join(', ') || 'none'}`,
		`motion: ${motion.join('; ')}`,
		`change per frame: mean ${s.change.meanPerFrame}, largest ${s.change.max} of 255; ${percent(s.change.identicalFrames)} of the frames equal the one before; whole picture: ${s.flashesPerSecond} flashes per second${s.fastFlashingLeds > 0.01 ? `; ${percent(s.fastFlashingLeds)} of the LEDs flash more than 3 times per second (moving dots do that; a warning comes above 50 %)` : ''}`,
	];
}

export function renderText(file, result, picturePath) {
	const lines = diagnosticLines(file, result);
	if (result.statistics) lines.push(...statisticsLines(result.statistics, result.size));
	if (result.meta) lines.push(`controls: ${result.meta.controls.map(c => { const v = result.used?.[c.key] ?? c.default; return `${c.label} (${c.key}=${v}${v === c.default ? '' : `, preset ${c.default}`})`; }).join(', ') || 'none'}${result.used?.pal === undefined ? '' : `; palette ${result.used.pal}`}`);
	if (result.ascii) lines.push(result.ascii);
	if (picturePath) lines.push(`picture: ${picturePath} (${result.view}, ${pictureSize(result.picture)} pixels, about ${pictureTokens(result.picture)} tokens)`);
	lines.push(summary(result));
	return lines.join('\n');
}

/** The device did not take the effect */
export const refusedText = r => `${r.device} refused "${r.name}": ${r.refused ?? r.onDevice.state}${r.function ? ` "${r.function}"` : ''}${r.reason ? `, ${r.reason}` : ''}`;

export function previewText(r, picturePath) {
	if (r.refused) return refusedText(r);
	const d = r.onDevice, lines = [`"${r.name}" on ${r.device}: ${d.state}`];
	if (d.frameTimeUs !== undefined) lines.push(`time per frame on the device: ${d.frameTimeUs} us, ${d.devicesFps ? `${d.devicesFps} frames per second, ` : ''}${d.codeBytes} bytes of code in its memory`);
	if (r.statistics) lines.push(...statisticsLines(r.statistics, r.size));
	if (r.pictureError) lines.push(`no picture of the LEDs: ${r.pictureError}`);
	if (picturePath) lines.push(`picture of the real LEDs: ${picturePath}`);
	lines.push(r.running ? 'the effect keeps running' : 'the light is back to what it was before');
	return lines.join('\n');
}

export function listText({ device, chip, freeCodeMemory, effects, more }) {
	if (!effects.length) return `${device}: no custom effects`;
	return [`${device} (${chip || 'WLED'}, ${freeCodeMemory} bytes free for code)`, ...effects.map(e => `  ${(e.file ?? '-').padEnd(28)} "${e.name}", ${e.state}, ${e.frameTimeUs ? `${e.frameTimeUs} us per frame, ` : ''}${e.wasmBytes} bytes${e.stored ? '' : e.file ? ', the running version is not the stored one' : ', only in RAM'}`), ...(more ? [`  and ${more} more`] : [])].join('\n');
}
