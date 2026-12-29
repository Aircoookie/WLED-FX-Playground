// PNG writer: 8 bit RGB, no filter. Needs only node:zlib.
import { deflateSync } from 'node:zlib';

// zlib.crc32 exists only since Node 20.15 / 22.2
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
	return n;
});
function crc32(bytes) {
	let crc = 0xFFFFFFFF;
	for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 255] ^ (crc >>> 8);
	return (crc ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, 'latin1');
	data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}

// Marks the pictures of this tool, so that it can tell them from other files
const MARK = chunk('tEXt', Buffer.from('Software\0wledfx')), MARK_AT = 33;      // behind signature (8 bytes) and IHDR (25 bytes)
export const OWN_PICTURE_BYTES = MARK_AT + MARK.length;
export const isOwnPicture = bytes => bytes.length >= OWN_PICTURE_BYTES && MARK.equals(bytes.subarray(MARK_AT, OWN_PICTURE_BYTES));

/** Encodes a Canvas (see canvas.mjs) as PNG file. */
export function encodePng({ w, h, rgb }) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(w, 0);
	header.writeUInt32BE(h, 4);
	header[8] = 8; // bits per channel
	header[9] = 2; // RGB
	const line = w * 3 + 1; // each line starts with its filter type, 0 = none
	const raw = Buffer.alloc(line * h);
	for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * line + 1);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', header), MARK, chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
	]);
}
