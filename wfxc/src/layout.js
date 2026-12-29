// Memory layout of structs: offsets, sizes, bit fields (as GCC and clang do for this kind of structs)
import { MEM_SIZE } from './ir.js';
import { plain } from './types.js';

const alignUp = (n, a) => Math.ceil(n / a) * a;

// The alignment that a type really has: 'packed' structs have none
export const realAlign = (t) => (t.kind === 'array' ? realAlign(t.of) : t.kind === 'struct' ? t.base.realAlign : t.align);

// Places of the members in bits. limit: largest alignment ('packed', #pragma pack), or 0; alignOf: alignment of a type
function places(st, limit, alignOf) {
  let bits = 0, align = 1, size = 0;
  const at = st.fields.map((f) => {
    const t = f.type, own = limit ? Math.min(limit, alignOf(t)) : alignOf(t), unit = t.size * 8;
    if (st.union) bits = 0;
    if (f.width === undefined) bits = alignUp(bits, own * 8);
    else if (f.width === 0 || (!limit && (bits % unit) + f.width > unit)) bits = alignUp(bits, unit);        // a bit field stays inside of one unit of its type
    const start = bits;
    bits += f.width ?? unit;
    if (!(f.unnamed && f.width !== undefined)) align = Math.max(align, own);
    size = Math.max(size, bits);
    return start;
  });
  return { at, align, size: Math.max(1, alignUp(Math.ceil(size / 8), align)) };
}

// fields: [{name, type, width (bit field) | undefined, anon (members are visible in the outer struct), unnamed}]
// Returns null or {field, message, hint} if the struct is not possible
export function layoutStruct(st, limit, word) {
  const { at, align, size } = places(st, 0, (t) => t.align), real = places(st, limit, realAlign);
  st.fields.forEach((f, i) => {
    const t = f.type;
    if (f.width === undefined || t.size > 4) f.off = Math.ceil(at[i] / 8);
    else { f.off = Math.floor(at[i] / (t.size * 8)) * t.size; f.bits = { pos: at[i] - f.off * 8, width: f.width }; }
    if (f.name) st.fieldMap.set(f.name, f);
    if (f.anon) for (const [name, inner] of t.fieldMap) if (!st.fieldMap.has(name)) st.fieldMap.set(name, { ...inner, off: f.off + inner.off, owner: f });
  });
  st.align = align;
  st.realAlign = real.align;
  st.size = size;
  st.complete = true;
  st.hasMutable = st.fields.some((f) => f.mutable || innerType(f.type).hasMutable);
  st.hasAddress = st.fields.some((f) => { const t = innerType(f.type); return isAddress(t) || t.base.hasAddress; });
  const wide = st.fields.find((f) => f.width !== undefined && f.type.size > 4);
  if (wide) return { field: wide, message: 'bit fields of a type with 64 bits are not supported', hint: 'use uint32_t for the bit fields, or shift the values yourself' };
  if (real.size === size && real.at.every((bits, i) => bits === at[i])) return null;
  return { field: {}, message: `'${word}' changes the places of the members of '${st.name}': this is not supported`, hint: 'order the members by their size, large ones first, or read the bytes one by one: data[0] | data[1] << 8' };
}
const innerType = (t) => { while (t.kind === 'array') t = t.of; return t; };
const isAddress = (t) => t.kind === 'ptr' || t.kind === 'ref';

// Kind of memory access for a scalar type
export function memOf(type) {
  const t = plain(type);
  if (t.kind === 'float') return 'f32';
  if (t.kind !== 'int' || t.size >= 4) return 'i32';
  return (t.signed ? 's' : 'u') + t.size * 8;
}

// Scalar parts of a type: [{off, mem, pointer}], or null if there are more than `max`
export function leavesOf(type, max = 16) {
  let list = [];
  const visit = (t, off) => {
    if (list.length > max) return;
    if (t.kind === 'array') { if (t.count > max) { list.length = max + 1; return; } for (let i = 0; i < t.count; i++) visit(t.of, off + i * t.of.size); return; }
    if (t.kind !== 'struct') { list.push({ off, mem: memOf(t), pointer: isAddress(t) }); if (t.is64) list.push({ off: off + 4, mem: 'i32' }); return; }
    if (t.union && t.size > max * 4) { list.length = max + 1; return; }
    if (t.union) { for (const l of unionLeaves(t)) list.push({ off: off + l.off, mem: l.mem, pointer: t.base.hasAddress }); return; }
    for (const f of t.fields) {
      if (f.width === undefined) visit(f.type, off + f.off);
      else if (!f.unnamed) bitUnit({ off: off + f.off, mem: memOf(f.type) });
    }
  };
  // the memory units of bit fields can overlap: keep the larger one
  const inside = (a, b) => a.off >= b.off && a.off + MEM_SIZE[a.mem] <= b.off + MEM_SIZE[b.mem];
  const bitUnit = (unit) => { if (!list.some((l) => inside(unit, l))) { list = list.filter((l) => !inside(l, unit)); list.push(unit); } };
  visit(type, 0);
  return list.length > max ? null : list;
}

// A union is copied like its first member that uses all bytes, else in units of its alignment. Floats are copied as integers:
// the bytes may be anything
function unionLeaves(t) {
  for (const f of t.fields) {
    const list = f.width === undefined && f.type.size === t.size ? leavesOf(f.type, t.size) : null;
    if (list && list.reduce((n, l) => n + MEM_SIZE[l.mem], 0) === t.size) return list.map((l) => ({ off: l.off, mem: l.mem === 'f32' ? 'i32' : l.mem }));
  }
  const unit = Math.min(t.align, 4), mem = unit === 4 ? 'i32' : unit === 2 ? 'u16' : 'u8';
  return Array.from({ length: t.size / unit }, (_, i) => ({ off: i * unit, mem }));
}
export { MEM_SIZE };
