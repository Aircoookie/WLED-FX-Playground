// Random WebAssembly programs (integer + f32 subset) plus their reference result from V8
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const I = 0x7F, F = 0x7D;
export class Buf {
  constructor() { this.b = []; }
  u8(...v) { for (const x of v) this.b.push(x & 255); return this; }
  leb(v) { v >>>= 0; do { let c = v & 127; v >>>= 7; if (v) c |= 128; this.b.push(c); } while (v); return this; }
  sleb(v) { v |= 0; for (;;) { const c = v & 127; v >>= 7; if ((v === 0 && !(c & 64)) || (v === -1 && (c & 64))) { this.b.push(c); return this; } this.b.push(c | 128); } }
  f32(v) { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, v, true); for (let i = 0; i < 4; i++) this.b.push(d.getUint8(i)); return this; }
  str(s) { const u = new TextEncoder().encode(s); this.leb(u.length); this.u8(...u); return this; }
  sec(id, body) { this.u8(id).leb(body.b.length); for (const x of body.b) this.b.push(x); return this; }
  cat(o) { for (const x of o.b) this.b.push(x); return this; }
}
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
const HOST = [['i2', [I, I], I], ['i7', [I, I, I, I, I, I, I], I], ['f2', [F, I], F], ['f8', [F, F, F, F, F, F, F, F], F], ['v1', [I], 0], ['spc', [I, I], 0], ['gpc', [I], I], ['spcxy', [I, I, I], 0], ['gpcxy', [I, I], I]];
// "wide" programs: calls with more arguments than there are argument registers
const HOST_WIDE = [...HOST, ['i10', [I, I, I, I, I, I, I, I, I, I], I], ['m10', [F, I, F, I, F, I, F, I, F, I], F]];
const PW = 13, PH = 7;
const INTS = [0, 1, -1, 2, 3, 7, 8, 15, 16, 31, 32, 64, 95, 96, 100, 127, 128, 255, 256, 1000, 2047, 2048, 4096, 32767, 32768, 65535, 65536, 0x7FFFFFFF, -0x80000000, -128, -2048, -33, 0xFF00FF, 0x01010101, 10, 60, 1023];
const FLTS = [0, 1, 2, 0.5, -1, 0.25, 3.14159, 255, 256, -0.1, 1e-3, 1e6, 100, 1 / 3];
export class Gen {
  constructor(seed, size = 1, wide = false) {
    this.wide = wide; this.host = wide ? HOST_WIDE : HOST;
    this.r = rng(seed * 2654435761 + 12345); for (let i = 0; i < 5; i++) this.r();
    this.size = size;
    this.types = []; this.funcs = [];
    this.MEM = 256 + 1024;                                    // data 256..1279, no shadow stack
  }
  n(k) { return this.r() % k; }
  p(x) { return this.r() / 4294967296 < x; }
  pick(a) { return a[this.n(a.length)]; }
  type(params, res) { const k = JSON.stringify([params, res]); let i = this.types.findIndex(t => t.k === k); if (i < 0) { i = this.types.length; this.types.push({ k, params, res }); } return i; }
  konst(b, t) {
    if (t === F) { b.u8(0x43).f32(this.p(0.7) ? this.pick(FLTS) : (this.n(200000) - 100000) / 997); return; }
    b.u8(0x41).sleb(this.p(0.6) ? this.pick(INTS) : this.p(0.5) ? this.n(256) : this.r() | 0);
  }
  addr(b, d, sz) {                                            // in-bounds address; returns static offset
    const off = this.p(0.5) ? 0 : this.p(0.7) ? this.n(60) * (this.p(0.8) ? 4 : 1) : this.n(200);
    const span = 1024 - 256;
    if (this.p(0.2)) { b.u8(0x41).sleb(256 + this.n(span)); return off; }
    this.expr(b, I, d - 1);
    const m = this.pick([15, 63, 127, 255, 511]);
    b.u8(0x41).sleb(m).u8(0x71); if (this.p(0.3) && sz > 1) { b.u8(0x41).sleb(sz === 4 ? 2 : 1).u8(0x74); if (m > 127) b.u8(0x41).sleb(127).u8(0x71); }
    if (this.p(0.5)) { b.u8(0x41).sleb(256).u8(0x6A); return off; }
    return off + 256;
  }
  localOf(t) { const c = this.f.locals.map((x, i) => x === t && !this.f.reserved.has(i) ? i : -1).filter(i => i >= 0); return c.length ? this.pick(c) : -1; }
  readLocal(t) { const c = this.f.locals.map((x, i) => x === t ? i : -1).filter(i => i >= 0); return c.length ? this.pick(c) : -1; }
  noNaN(b) { const t = this.tmpF(); b.u8(0x22).leb(t).u8(0x43).f32(0).u8(0x20).leb(t).u8(0x20).leb(t).u8(0x5B).u8(0x1B); }
  tmpF() { if (this.f.tmpF == null) { this.f.locals.push(F); this.f.tmpF = this.f.locals.length - 1; this.f.reserved.add(this.f.tmpF); } return this.f.tmpF; }
  call(b, d, want) {
    const c = [];
    this.host.forEach((h, i) => { if (h[2] === want && (i < 5 || i > 8)) c.push([i, h[1]]); });
    if (want === I && this.p(0.5)) { const xy = this.p(0.6); this.coord(b, d - 2); if (xy) this.coord(b, d - 2); b.u8(0x10).leb(xy ? 8 : 6); return true; }
    this.sigs.forEach((s, i) => { if (i > this.f.idx && s[1] === want) c.push([i + this.host.length, s[0]], [i + this.host.length, s[0]]); });
    if (!c.length) return false;
    const [i, ps] = this.pick(c); for (const t of ps) this.expr(b, t, d - 2); b.u8(0x10).leb(i); return true;
  }
  coord(b, d) { this.expr(b, I, d); if (this.p(0.75)) b.u8(0x41).sleb(this.pick([15, 15, 7, 127])).u8(0x71); }   // mostly near the segment
  expr(b, t, d) {
    if (this.f.budget-- < 0) d = 0;
    if (d <= 0 || this.p(0.12)) {
      const l = this.p(0.75) ? this.readLocal(t) : -1;
      if (l >= 0) b.u8(0x20).leb(l);
      else if (this.p(0.15) && this.globals.some(g => g === t)) b.u8(0x23).leb(this.pick(this.globals.map((g, i) => g === t ? i : -1).filter(i => i >= 0)));
      else this.konst(b, t);
      return;
    }
    const k = this.n(100);
    if (k < 6) { if (this.call(b, d, t)) return; }
    if (k < 10) {                                             // block with a result
      const op = this.pick([0x02, 0x04]);
      if (op === 4) this.cond(b, d - 1);
      b.u8(op, t); this.f.lab.push({ res: t });
      if (this.p(0.4)) this.stmt(b, 1);
      this.expr(b, t, d - 1);
      if (op === 2 && this.p(0.6)) { this.cond(b, d - 1); b.u8(0x0D).leb(0); b.u8(0x1A); this.expr(b, t, d - 1); }
      if (op === 4) { b.u8(0x05); if (this.p(0.3)) this.stmt(b, 1); this.expr(b, t, d - 1); }
      b.u8(0x0B); this.f.lab.pop(); return;
    }
    if (k < 15) { this.expr(b, t, d - 1); this.expr(b, t, d - 1); this.cond(b, d - 1); b.u8(0x1B); return; }
    if (k < 19) { const l = this.localOf(t); if (l >= 0) { this.expr(b, t, d - 1); b.u8(0x22).leb(l); return; } }
    if (t === F) {
      if (k < 45) { this.expr(b, F, d - 1); this.expr(b, F, d - 1); b.u8(this.pick([0x92, 0x93, 0x94])); return; }
      if (k < 52) { this.expr(b, F, d - 1); this.expr(b, F, d - 1); b.u8(this.pick([0x95, 0x96, 0x97])); return; }
      if (k < 56) { this.expr(b, F, d - 1); b.u8(this.pick([0x8D, 0x8E, 0x8F, 0x90, 0x91])); return; }
      if (k < 62) { this.expr(b, F, d - 1); b.u8(this.pick([0x8B, 0x8C])); return; }
      if (k < 85) { this.expr(b, I, d - 1); b.u8(this.pick([0xB2, 0xB3])); return; }
      const o = this.addr(b, d - 1, 4); b.u8(0x2A, 2).leb(o); this.noNaN(b); return;
    }
    if (k < 42) { this.expr(b, I, d - 1); if (this.p(0.5)) this.konst(b, I); else this.expr(b, I, d - 1); b.u8(this.pick([0x6A, 0x6A, 0x6B, 0x6C])); return; }
    if (k < 58) { this.expr(b, I, d - 1); if (this.p(0.6)) this.konst(b, I); else this.expr(b, I, d - 1); b.u8(this.pick([0x71, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78])); return; }
    if (k < 64) { this.expr(b, I, d - 1); if (this.p(0.7)) { let c; do { c = this.p(0.7) ? this.pick(INTS) : this.r() | 0; } while (c === 0 || c === -1); b.u8(0x41).sleb(c); } else { this.expr(b, I, d - 1); if (this.p(0.95)) b.u8(0x41).sleb(1).u8(0x72).u8(0x41).sleb(0x7FFF).u8(0x71); } b.u8(this.pick([0x6D, 0x6E, 0x6F, 0x70])); return; }
    if (k < 80) { const [op, sz] = this.pick([[0x28, 4], [0x2C, 1], [0x2D, 1], [0x2E, 2], [0x2F, 2], [0x28, 4], [0x2D, 1]]); const o = this.addr(b, d - 1, sz); b.u8(op, 0).leb(o); return; }
    if (k < 84) { this.expr(b, I, d - 1); b.u8(this.pick([0x67, 0x68, 0xC0, 0xC1])); return; }
    if (k < 90) { this.expr(b, F, d - 1); this.noNaN(b); if (this.p(0.5)) b.u8(0xFC).leb(this.n(2)); else b.u8(0xBC); return; }
    this.cond(b, d);
  }
  cond(b, d) {
    const k = this.n(10);
    if (k < 6) { this.expr(b, I, d - 1); if (this.p(0.5)) this.konst(b, I); else this.expr(b, I, d - 1); b.u8(0x46 + this.n(10)); }
    else if (k < 8) { this.expr(b, F, d - 1); this.expr(b, F, d - 1); b.u8(0x5B + this.n(6)); }
    else this.expr(b, I, d - 1);
    if (this.p(0.2)) b.u8(0x45);
  }
  block(b, d, n = 1 + this.n(4)) { for (let i = 0; i < n; i++) this.stmt(b, d); }
  brOk(l) { return l.res == null; }
  stmt(b, d) {
    if (this.f.budget < 0) { b.u8(0x01); return; }
    const k = this.n(100), L = this.f.lab;
    if (k < 35) { const t = this.p(0.72) ? I : F, l = this.localOf(t); if (l < 0) return; this.expr(b, t, 1 + this.n(4)); b.u8(0x21).leb(l); return; }
    if (k < 52) {
      if (this.p(0.75)) { const [op, sz] = this.pick([[0x36, 4], [0x3A, 1], [0x3B, 2], [0x36, 4]]); const o = this.addr(b, 2, sz); this.expr(b, I, 1 + this.n(3)); b.u8(op, 0).leb(o); }
      else { const o = this.addr(b, 2, 4); this.expr(b, F, 1 + this.n(3)); this.noNaN(b); b.u8(0x38, 2).leb(o); }
      return;
    }
    if (k < 57) {
      const w = this.n(4); if (w === 0) { this.expr(b, I, 3); b.u8(0x10).leb(4); return; }
      this.coord(b, 2); if (w > 1) this.coord(b, 2); this.expr(b, I, 1 + this.n(3)); b.u8(0x10).leb(w > 1 ? 7 : 5); return;
    }
    if (k < 60) { const g = this.n(this.globals.length); if (g === 0) return; this.expr(b, this.globals[g], 3); b.u8(0x24).leb(g); return; }
    if (k < 62 && !this.f.noBulk) { b.u8(0x41).sleb(256 + this.n(400)); if (this.p(0.5)) { this.expr(b, I, 1); b.u8(0x41).sleb(this.n(200)).u8(0xFC).leb(11).u8(0); } else b.u8(0x41).sleb(256 + this.n(400)).u8(0x41).sleb(this.n(200)).u8(0xFC).leb(10).u8(0, 0); return; }
    if (d <= 0) return;
    if (k < 72) { this.cond(b, 3); b.u8(0x04, 0x40); L.push({}); this.block(b, d - 1); if (this.p(0.5)) { b.u8(0x05); this.block(b, d - 1); } b.u8(0x0B); L.pop(); return; }
    if (k < 80) {                                             // block with early exits
      b.u8(0x02, 0x40); L.push({}); this.block(b, d - 1); this.cond(b, 2); b.u8(0x0D).leb(0); this.block(b, d - 1); if (this.p(0.3)) { b.u8(0x0C).leb(0); this.block(b, 0, 1); } b.u8(0x0B); L.pop(); return;
    }
    if (k < 83) { this.cond(b, 2); const c = L.map((l, i) => this.brOk(l) && !l.loop ? L.length - 1 - i : -1).filter(i => i >= 0); if (c.length) b.u8(0x0D).leb(this.pick(c)); else b.u8(0x1A); return; }
    if (k < 86) {                                             // switch
      const n = 1 + this.n(4); for (let i = 0; i <= n; i++) { b.u8(0x02, 0x40); L.push({}); }
      this.expr(b, I, 2); if (this.p(0.6)) b.u8(0x41).sleb(7).u8(0x71); b.u8(0x0E).leb(n); for (let i = 0; i <= n; i++) b.leb(this.n(n + 1)); b.u8(0x0B); L.pop();
      for (let i = 0; i < n; i++) { this.block(b, d - 2, 1); if (this.p(0.6)) b.u8(0x0C).leb(this.n(n - i)); b.u8(0x0B); L.pop(); }
      return;
    }
    if (k < 87 && this.p(0.4)) { this.cond(b, 2); b.u8(0x04, 0x40); if (this.p(0.8)) { if (this.f.res) this.expr(b, this.f.res, 2); b.u8(0x0F); } else b.u8(0x00); b.u8(0x0B); return; }
    // counted loop
    const c = this.f.locals.length; this.f.locals.push(I); this.f.reserved.add(c);
    const n = 1 + this.n(6), up = this.p(0.5);
    b.u8(0x41).sleb(up ? 0 : n).u8(0x21).leb(c);
    const wrap = this.p(0.5); if (wrap) { b.u8(0x02, 0x40); L.push({}); }
    b.u8(0x03, 0x40); L.push({ loop: true });
    b.u8(0x23, 0, 0x41).sleb(1).u8(0x6B, 0x24, 0, 0x23, 0, 0x41, 0, 0x4C);     // fuel in global 0
    b.u8(0x0D).leb(wrap ? 1 : this.exitDepth(L));
    this.block(b, d - 1);
    if (up) b.u8(0x20).leb(c).u8(0x41).sleb(1).u8(0x6A, 0x22).leb(c).u8(0x41).sleb(n).u8(this.p(0.5) ? 0x47 : 0x48);
    else b.u8(0x20).leb(c).u8(0x41).sleb(-1).u8(0x6A, 0x22).leb(c);
    b.u8(0x0D).leb(0); b.u8(0x0B); L.pop(); if (wrap) { b.u8(0x0B); L.pop(); }
  }
  exitDepth(L) { for (let i = L.length - 2; i >= 0; i--) if (this.brOk(L[i]) && !L[i].loop) return L.length - 1 - i; return -1; }
  func(idx) {
    const [params, res] = this.sigs[idx];
    const f = this.f = { idx, locals: [...params], reserved: new Set(), lab: [], res, budget: 130 * this.size, tmpF: null };
    for (let i = 0, n = 1 + this.n(9); i < n; i++) f.locals.push(this.p(0.7) ? I : F);
    const np = params.length, b = new Buf();
    b.u8(0x02, 0x40); f.lab.push({});                         // outer block, so that every loop has an exit
    this.block(b, 3, 2 + this.n(6));
    b.u8(0x0B); f.lab.pop();
    if (res) this.expr(b, res, 2);
    b.u8(0x0B);
    // locals: groups
    const out = new Buf(), ls = f.locals.slice(np); out.leb(ls.length); for (const t of ls) out.leb(1).u8(t);
    return out.cat(b);
  }
  module() {
    const nf = 1 + this.n(4); this.sigs = [[[], 0]];
    for (let i = 1; i < nf; i++) {
      const ints = this.wide ? this.pick([0, 0.5, 1]) : 0.65;                      // wide: 5 to 10 parameters, often all of the same type
      this.sigs.push([Array.from({ length: this.wide ? 5 + this.n(6) : this.n(9) }, () => this.p(ints) ? I : F), this.pick([0, I, I, F])]);
    }
    this.globals = [I]; for (let i = 0, n = this.n(4); i < n; i++) this.globals.push(this.p(0.7) ? I : F);
    const bodies = this.sigs.map((_, i) => this.func(i));
    const imp = new Buf().leb(this.host.length); for (const h of this.host) imp.str('wled').str(h[0]).u8(0).leb(this.type(h[1], h[2]));
    const fn = new Buf().leb(nf); for (const s of this.sigs) fn.leb(this.type(s[0], s[1]));
    const ty = new Buf().leb(this.types.length); for (const t of this.types) { ty.u8(0x60).leb(t.params.length).u8(...t.params); if (t.res) ty.u8(1, t.res); else ty.u8(0); }
    const gl = new Buf().leb(this.globals.length); this.globals.forEach((g, i) => { if (g === I) gl.u8(I, 1, 0x41).sleb(i === 0 ? 120 : this.pick(INTS)).u8(0x0B); else gl.u8(F, 1, 0x43).f32(this.pick(FLTS)).u8(0x0B); });
    const ex = new Buf().leb(2 + this.globals.length).str('run').u8(0).leb(this.host.length).str('m').u8(2, 0); this.globals.forEach((g, i) => ex.str('g' + i).u8(3).leb(i));
    const code = new Buf().leb(nf); for (const c of bodies) { code.leb(c.b.length); code.cat(c); }
    const data = new Buf().leb(1).u8(0, 0x41).sleb(256).u8(0x0B).leb(1024); for (let i = 0; i < 1024; i++) data.u8(this.p(0.3) ? 0 : this.r());
    const m = new Buf().u8(0, 0x61, 0x73, 0x6D, 1, 0, 0, 0);
    m.sec(1, ty).sec(2, imp).sec(3, fn).sec(5, new Buf().u8(1, 0, 1)).sec(6, gl).sec(7, ex).sec(10, code).sec(11, data);
    return Uint8Array.from(m.b);
  }
}
const f32 = Math.fround;
export function reference(wasm) {
  const px = Uint32Array.from({ length: PW * PH }, (_, i) => Math.imul(i + 64, 0x01020305) >>> 0);
  let acc = 0; const rotl = (v, n) => (v << n | v >>> (32 - n)) >>> 0, mul = Math.imul;
  const h = {
    i2: (a, b) => rotl((mul(a, 31) ^ (b + 7)) >>> 0, 5) | 0,
    i7: (a, b, c, d, e, f, g) => (a + mul(3, b) + mul(5, c) + mul(7, d) + mul(11, e) + mul(13, f) + mul(17, g)) | 0,
    f2: (a, b) => f32(f32(a * 0.5) + (b & 255)),
    f8: (a, b, c, d, e, f, g, i) => f32(f32(f32(f32(f32(f32(f32(a - b) + c) - d) + e) - f) + g) - i),
    spc: (i, c) => { if (i >>> 0 < PW * PH) px[i] = c; }, gpc: i => i >>> 0 < PW * PH ? px[i] : 0,
    spcxy: (x, y, c) => { if (x >>> 0 < PW && y >>> 0 < PH) px[x + y * PW] = c; }, gpcxy: (x, y) => x >>> 0 < PW && y >>> 0 < PH ? px[x + y * PW] : 0,
    i10: (a, b, c, d, e, f, g, i, j, k) => (a + mul(3, b) + mul(5, c) + mul(7, d) + mul(11, e) + mul(13, f) + mul(17, g) + mul(19, i) + mul(23, j) + mul(29, k)) | 0,
    m10: (a, b, c, d, e, f, g, i, j, k) => f32(f32(f32(f32(f32(a - c) + e) - g) + j) + ((b ^ mul(3, d) ^ mul(5, f) ^ mul(7, i) ^ mul(9, k)) & 1023)),
    v1: a => { acc = mul(rotl((acc ^ a) >>> 0, 7), 0x01000193) >>> 0; },
  };
  const inst = new WebAssembly.Instance(new WebAssembly.Module(wasm), { wled: h });
  let status = 0;
  try { inst.exports.run(); } catch (e) {
    if (/unreachable/.test(e.message)) status = 1; else if (/divide by zero|remainder by zero/.test(e.message)) status = 2; else if (/unrepresentable/.test(e.message)) return null; else throw e;
  }
  const lim = 256 + 1024, mem = new Uint8Array(inst.exports.m.buffer, 0, lim);
  let x = 0x811C9DC5; for (const v of mem) x = Math.imul(x ^ v, 0x01000193) >>> 0;
  let y = 0x811C9DC5; for (const v of new Uint8Array(px.buffer)) y = Math.imul(y ^ v, 0x01000193) >>> 0; acc = (acc ^ y) >>> 0;
  return { status, hash: x, acc, mem: mem.slice() };
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [from, to, out, size] = [+process.argv[2], +process.argv[3], process.argv[4], +(process.argv[5] || 1)], o = []; let bad = 0;
  for (let s = from; s < to; s++) {
    const w = new Gen(s, size).module(); let r;
    try { r = reference(w); } catch (e) { bad++; if (bad < 4) console.error(s, e.message); continue; }
    if (r) o.push(JSON.stringify({ seed: s, wasm: Buffer.from(w).toString('base64'), status: r.status, hash: r.hash, acc: r.acc }));
  }
  fs.writeFileSync(out, o.join('\n') + '\n'); console.log(`${o.length} programs, ${bad} invalid`);
}
