// Reads the parts of an effect module that are not code: metadata and embedded source (custom sections, see SPEC section 2).
import { inflateRawSync } from 'node:zlib';
import { MAX_SOURCE } from '../text.mjs';

export const MAX_FILE_BYTES = 65536;       // of a module together with its source; the simulator checks the limit for the rest

export const isModule = bytes => bytes.length >= 8 && bytes[0] === 0 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6D;

/** All custom sections as { name: bytes } and their places. Returns what it understands; the simulator does the strict check. */
function customSections(wasm) {
	const out = {}, places = {};
	let p = 8;
	const leb = () => { let v = 0, shift = 0, b; do { b = wasm[p++]; v |= (b & 127) << shift; shift += 7; } while (b & 128 && shift < 35 && p < wasm.length); return v >>> 0; };
	while (p < wasm.length) {
		const start = p, id = wasm[p++], size = leb(), end = p + size;
		if (end > wasm.length) break;
		if (id === 0) {
			const length = leb(), name = Buffer.from(wasm.subarray(p, p + length)).toString('utf8');
			if (p + length <= end && !places[name]) { out[name] = wasm.subarray(p + length, end); places[name] = [start, end]; } // the first one counts, as on the device
		}
		p = end;
	}
	return { sections: out, places };
}

/** -> { meta, source }, null for what is missing or damaged */
export function readModule(wasm) {
	const { sections } = customSections(wasm), meta = sections['wled.meta'], packed = sections['wled.src'];
	let source = null;
	if (packed) try { source = inflateRawSync(packed, { maxOutputLength: 4 * MAX_SOURCE }).toString('utf8'); } catch { /* no source then */ }
	return { meta: meta ? Buffer.from(meta).toString('utf8') : null, source: source?.length > MAX_SOURCE ? null : source };
}

const leb = value => value < 128 ? [value] : [value & 127 | 128, ...leb(value >>> 7)];
/** The same module with other metadata, for example to run a preview beside a stored effect of the same name. */
export function withMeta(wasm, meta) {
	const name = Buffer.from('wled.meta'), content = Buffer.concat([Buffer.from([name.length]), name, Buffer.from(meta)]);
	const [from, to] = customSections(wasm).places['wled.meta'] ?? [8, 8];
	return new Uint8Array(Buffer.concat([wasm.subarray(0, from), Buffer.from([0, ...leb(content.length)]), content, wasm.subarray(to)]));
}
