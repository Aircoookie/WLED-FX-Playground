// Small raw deflate (RFC 1951) with fixed Huffman codes: the browser's CompressionStream works only asynchronously.
export function deflateRaw(data) {
  const out = [];
  let bits = 0, count = 0;
  const put = (value, n) => { bits |= value << count; count += n; while (count >= 8) { out.push(bits & 255); bits >>>= 8; count -= 8; } };
  const code = (value, n) => { let r = 0; for (let i = 0; i < n; i++) r |= ((value >> i) & 1) << (n - 1 - i); put(r, n); };          // Huffman codes: highest bit first
  const literal = (v) => { if (v < 144) code(48 + v, 8); else if (v < 256) code(400 + v - 144, 9); else if (v < 280) code(v - 256, 7); else code(192 + v - 280, 8); };
  const lengthOf = (n) => { if (n === 258) return [285, 0, 0]; let i = 0; while (i < 27 && LENGTH[i + 1] <= n) i++; return [257 + i, i < 8 ? 0 : (i - 4) >> 2, n - LENGTH[i]]; };
  const distanceOf = (d) => { let i = 0; while (i < 29 && DISTANCE[i + 1] <= d) i++; return [i, i < 4 ? 0 : (i - 2) >> 1, d - DISTANCE[i]]; };

  put(1, 1); put(1, 2);                                                    // last block, fixed codes
  const last = new Map(), previous = new Int32Array(data.length).fill(-1);
  const remember = (i) => { if (i + 2 < data.length) { const key = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16); previous[i] = last.get(key) ?? -1; last.set(key, i); } };
  for (let i = 0; i < data.length;) {
    let best = 0, from = 0;
    if (i + 2 < data.length) {
      let p = last.get(data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)) ?? -1;
      for (let tries = 0; p >= 0 && i - p <= 32768 && tries < 32; tries++, p = previous[p]) {
        let n = 3;
        while (n < 258 && i + n < data.length && data[p + n] === data[i + n]) n++;
        if (n > best) { best = n; from = i - p; }
      }
    }
    if (best >= 3) {
      const [l, lBits, lExtra] = lengthOf(best), [d, dBits, dExtra] = distanceOf(from);
      literal(l); if (lBits) put(lExtra, lBits);
      code(d, 5); if (dBits) put(dExtra, dBits);
      for (let k = 0; k < best; k++) remember(i++);
    } else { literal(data[i]); remember(i++); }
  }
  literal(256);
  if (count) out.push(bits & 255);
  return Uint8Array.from(out);
}
const LENGTH = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227];
const DISTANCE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
