// Reading compiled effects: custom sections, raw deflate, base64
import { MAX_TEXT } from './util.js';

export function fromBase64(text) {
	const bin = atob(text), out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

// Raw deflate decoder (RFC 1951). DecompressionStream would do the same, but only asynchronously and not in older phones.
export function inflateRaw(src, sizeLimit = 1 << 22) {
	let pos = 0, bitBuf = 0, bitCnt = 0, out = new Uint8Array(Math.max(1024, src.length * 4)), len = 0;
	const need = n => {
		if (len + n > sizeLimit) throw new Error('data too large');
		if (len + n > out.length) { const o = new Uint8Array(Math.max(out.length * 2, len + n)); o.set(out.subarray(0, len)); out = o; }
	};
	const bits = n => {
		while (bitCnt < n) {
			if (pos >= src.length) throw new Error('unexpected end of data');
			bitBuf |= src[pos++] << bitCnt; bitCnt += 8;
		}
		const v = bitBuf & ((1 << n) - 1);
		bitBuf >>>= n; bitCnt -= n;
		return v;
	};
	// Huffman table as counts per length plus symbols in order (canonical code)
	const table = lengths => {
		const count = new Uint16Array(16), offs = new Uint16Array(16), symbols = new Uint16Array(lengths.length);
		for (const l of lengths) count[l]++;
		count[0] = 0;
		for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
		lengths.forEach((l, s) => { if (l) symbols[offs[l]++] = s; });
		return { count, symbols };
	};
	const symbol = t => {
		let code = 0, first = 0, index = 0;
		for (let l = 1; l < 16; l++) {
			code |= bits(1);
			const c = t.count[l];
			if (code - c < first) return t.symbols[index + code - first];
			index += c; first = first + c << 1; code <<= 1;
		}
		throw new Error('bad code');
	};
	const lenBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
	const distBase = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
	const lenExtra = i => i < 8 || i === 28 ? 0 : (i >> 2) - 1, distExtra = i => i < 4 ? 0 : (i >> 1) - 1;
	let last = 0;
	while (!last) {
		last = bits(1);
		const type = bits(2);
		if (type === 0) {
			bitBuf = bitCnt = 0;
			const n = src[pos] | src[pos + 1] << 8;
			pos += 4;
			if (pos + n > src.length) throw new Error('unexpected end of data');
			need(n); out.set(src.subarray(pos, pos + n), len); len += n; pos += n;
			continue;
		}
		if (type === 3) throw new Error('bad block');
		let lit, dist;
		if (type === 1) {
			lit = table(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
			dist = table(new Array(30).fill(5));
		} else {
			const nLit = bits(5) + 257, nDist = bits(5) + 1, nCode = bits(4) + 4, order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
			const cl = new Array(19).fill(0);
			for (let i = 0; i < nCode; i++) cl[order[i]] = bits(3);
			const ct = table(cl), all = [];
			while (all.length < nLit + nDist) {
				const s = symbol(ct);
				if (s < 16) { all.push(s); continue; }
				const value = s === 16 ? all[all.length - 1] : 0;
				let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7);
				while (n--) all.push(value);
			}
			lit = table(all.slice(0, nLit)); dist = table(all.slice(nLit, nLit + nDist));
		}
		for (;;) {
			const s = symbol(lit);
			if (s === 256) break;
			if (s < 256) { need(1); out[len++] = s; continue; }
			const n = lenBase[s - 257] + bits(lenExtra(s - 257)), ds = symbol(dist), back = distBase[ds] + bits(distExtra(ds));
			if (back > len) throw new Error('bad distance');
			need(n);
			for (let i = 0; i < n; i++, len++) out[len] = out[len - back];
		}
	}
	return out.slice(0, len);
}

// Returns the custom section `name` of a WebAssembly module, or null
export function customSection(wasm, name) {
	let pos = 8;
	const leb = () => {
		let v = 0, shift = 0, b;
		do { b = wasm[pos++]; v |= (b & 127) << shift; shift += 7; } while (b & 128 && shift < 35);
		return v >>> 0;
	};
	while (pos < wasm.length) {
		const id = wasm[pos++], size = leb(), end = pos + size;
		if (end > wasm.length) return null;
		if (id === 0) {
			const n = leb(), found = new TextDecoder().decode(wasm.subarray(pos, pos + n));
			if (found === name) return wasm.slice(pos + n, end);
		}
		pos = end;
	}
	return null;
}

export const isWasm = b => b.length > 8 && b[0] === 0 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d;

// Source text and metadata stored in a module. source is null if it was saved without source.
export function readModule(wasm) {
	if (!isWasm(wasm)) throw new Error('This is not a compiled effect.');
	const src = customSection(wasm, 'wled.src'), meta = customSection(wasm, 'wled.meta');
	return { source: src && new TextDecoder().decode(inflateRaw(src, 4 * MAX_TEXT)), meta: meta ? new TextDecoder().decode(meta) : '' };
}
