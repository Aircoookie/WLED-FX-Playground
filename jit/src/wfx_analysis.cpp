// wfx_analysis.cpp - first look at a function: supported instructions, live ranges of locals, calls, register assignment
#include "wfx_compiler.h"
#include <utility>

namespace wfx {

constexpr size_t MAX_NESTING = 256;                          // every use of a local walks through the open blocks

// Skips the immediates of an instruction; false if the instruction is not supported. sub: second opcode after 0xFC
bool Compiler::skipImm(Reader& r, uint8_t op, uint8_t& sub) {
  sub = 0;
  if (op == 0x02 || op == 0x03 || op == 0x04) { uint8_t t = r.u8(); if (t != T_NONE && t != T_I32 && t != T_F32) return false; }
  else if (op == 0x0C || op == 0x0D || op == 0x10 || (op >= 0x20 && op <= 0x24)) r.leb();
  else if (op == 0x0E) { uint32_t n = r.leb(); if (n > 256) return false; for (uint32_t i = 0; i <= n; i++) r.leb(); }
  else if (op == 0x28 || op == 0x2A || (op >= 0x2C && op <= 0x2F) || op == 0x36 || op == 0x38 || op == 0x3A || op == 0x3B) { r.leb(); r.leb(); }
  else if (op == 0x3F || op == 0x40) r.u8();
  else if (op == 0x41) r.sleb();
  else if (op == 0x43) r.u32();
  else if (op == 0xFC) { sub = r.leb(); if (sub == 0 || sub == 1) return true; if (sub == 10) { r.u8(); r.u8(); } else if (sub == 11) r.u8(); else return false; }
  else if (op <= 0x01 || op == 0x05 || op == 0x0B || op == 0x0F || op == 0x1A || op == 0x1B || (op >= 0x45 && op <= 0x4F) || (op >= 0x5B && op <= 0x60) || op == 0x67 || op == 0x68 ||
           (op >= 0x6A && op <= 0x78) || (op >= 0x8B && op <= 0x98) || op == 0xA8 || op == 0xA9 || op == 0xB2 || op == 0xB3 || op == 0xBC || op == 0xBE || op == 0xC0 || op == 0xC1) return true;
  else return false;
  return !r.bad;
}

// Live range = first to last use in program order, extended over loops that the value has to survive
void Compiler::analyse(Reader r, const uint8_t* start) {
  struct B { uint8_t op; int id; uint32_t start; };
  Vec<B> bs; int nextId = 1; bs.push_back({2, 0, 0});
  uint32_t w = 1; bool prevConst = false;
  calls.clear(); regions.clear();
  auto loopW = [&]() { int d = 0; for (auto& b : bs) d += b.op == 3; if (d > 4) d = 4; return 1u << (3 * d); };
  auto touch = [&](uint32_t x, uint32_t p, bool write) {
    Local& l = loc[x]; l.weight += w;
    if (!l.seen) { l.seen = true; l.first = p; l.defBlock = bs.back().id; l.defDepth = bs.size() - 1; if (!write) { l.init = true; l.first = 0; } }
    else if (!l.init && !(l.defDepth < int(bs.size()) && bs[l.defDepth].id == l.defBlock)) { l.init = true; l.first = 0; }
    if (p > l.last) l.last = p;
    for (size_t d = 0; d < bs.size(); d++) if (bs[d].op == 3 && (l.init || bs[d].start > l.first)) { if (l.loopDepth < 0 || int(d) < l.loopDepth) l.loopDepth = d; break; }
  };
  while (r.p < r.e && !r.bad) {
    uint32_t p = r.p - start; const uint8_t* at = r.p; uint8_t op = r.u8(), sub; Reader im = r;
    if (!skipImm(r, op, sub)) { rd.p = at; fail(op == 0x11 ? "indirect calls are not supported" : (op >= 0x42 && op <= 0xC4) || op == 0x29 || op == 0x2B ? "64-bit types are not supported" : "unsupported instruction"); return; }
    switch (op) {
      case 0x02: case 0x03: case 0x04:
        if (bs.size() > MAX_NESTING) { rd.p = at; fail("blocks are nested too deep"); return; }
        bs.push_back({op, nextId++, p}); w = loopW(); break;
      case 0x05: bs.back().id = nextId++; break;
      case 0x0B: {
        bool lp = bs.back().op == 3; int d = bs.size() - 1;
        if (lp) for (auto& l : loc) if (l.loopDepth == d) { if (p > l.last) l.last = p; l.loopDepth = -1;
          for (int k = 0; k < d; k++) if (bs[k].op == 3 && (l.init || bs[k].start > l.first)) { l.loopDepth = k; break; } }
        if (lp) {
          uint32_t from = bs.back().start;
          if (calls.empty() || calls.back() < from) { while (regions.size() && regions.back().start > from) regions.pop_back(); regions.push_back({from, p}); }
        }
        bs.pop_back(); w = loopW(); if (bs.empty()) { if (r.p != r.e) fail("code after the end of the function"); goto done; } break;
      }
      case 0x20: case 0x21: case 0x22: { uint32_t x = im.leb(); if (x >= nLocals()) { rd = im; fail("bad local"); return; } touch(x, p, op != 0x20); break; }
      case 0x10: { uint32_t x = im.leb(); uint8_t in = x < imps.size() ? host[imps[x].host].inlined : 0; if (in != WFX_IN_SET_XY && in != WFX_IN_GET_XY) calls.push_back(p); break; }
      case 0x28: case 0x2A: case 0x2C: case 0x2D: case 0x2E: case 0x2F: if (!prevConst) loc[limitIdx].weight += w; break;
      case 0x36: case 0x38: case 0x3A: case 0x3B: loc[limitIdx].weight += w / 2 + 1; break;
      case 0xFC: if (sub >= 10 || isHelperOp(op)) calls.push_back(p); break;
      default: if (isHelperOp(op)) calls.push_back(p);
    }
    prevConst = op == 0x41;
  }
  done:
  if (r.bad || !bs.empty()) { rd = r; fail("malformed function"); return; }
  uint32_t end = r.p - start;
  Local& lim = loc[limitIdx]; lim.first = 0; lim.last = end;
  for (auto& l : loc) for (uint32_t c : calls) if (l.first < c && c < l.last) { l.cross = true; break; }
}

// Registers for the locals with the highest weight, the others get a slot in the native frame
void Compiler::assign() {
  Vec<uint16_t> order; for (size_t i = 0; i < loc.size(); i++) if (loc[i].weight) order.push_back(i);
  for (size_t i = 1; i < order.size(); i++) for (size_t j = i; j > 0 && loc[order[j]].weight > loc[order[j - 1]].weight; j--) std::swap(order[j], order[j - 1]);
  nSlots = 0;
  auto tryList = [&](Local& l, const RegList& list, unsigned n) {
    for (unsigned k = 0; k < n && k < list.n; k++) {
      bool free = true;
      for (auto& o : loc) if (o.reg == list.r[k] && inFpu(o.type) == inFpu(l.type) && !(o.last < l.first || l.last < o.first)) { free = false; break; }
      if (free) { l.reg = list.r[k]; return true; }
    }
    return false;
  };
  for (uint16_t i : order) {
    Local& l = loc[i]; bool f = inFpu(l.type), ok = false;
    if (!l.cross) ok = tryList(l, f ? FLEAF : LEAF, fn->tight ? (f ? FLEAF_TIGHT : 0) : 255);
    if (!ok) { ok = tryList(l, f ? FSAVED : SAVED, 255); if (ok) (f ? usedFsaved : usedSaved) |= 1u << l.reg; }
    if (!ok && int(i) != limitIdx) l.slot = nSlots++;
  }
}

// ---------- loops without calls ----------
// Locals that cross a call elsewhere live in the native frame. A loop without calls can keep them in registers:
// they are loaded in front of the loop and stored on the way out. Registers that are still free hold constants.
void Compiler::enterRegion(uint32_t end) {
  Vec<uint32_t> use(loc.size(), 0); Vec<bool> wr(loc.size(), false);
  Vec<HeldConst> cs; Reader r = rd; uint32_t w = 8; int d = 0; bool prevConst = false; const uint8_t* start = rd.p - 1 - pos;
  r.u8();                                                    // block type of the loop itself
  while (!r.bad && uint32_t(r.p - start) <= end) {
    uint8_t op = r.u8(), sub; Reader im = r; if (!skipImm(r, op, sub)) return;
    if (op == 0x02 || op == 0x04) d++;
    else if (op == 0x03) { d++; if (w < 4096) w *= 8; }      // inner loops count more; not lowered again, a rough estimate is enough
    else if (op == 0x0B) { if (d-- == 0) break; }
    else if (op >= 0x20 && op <= 0x22) { uint32_t x = im.leb(); use[x] += w; if (op != 0x20) wr[x] = true; }
    else if (op >= 0x28 && op <= 0x3B && !prevConst) use[limitIdx] += w;
    else if (op == 0x43 || op == 0x41) {
      int32_t v = op == 0x43 ? int32_t(im.u32()) : im.sleb(); uint8_t t = op == 0x43 ? T_F32 : T_I32;
      bool known = !constNeedsReg(t, v, r.p < r.e ? *r.p : 0); for (auto& c : cs) if (c.v == v && inFpu(c.type) == inFpu(t)) known = true;
      if (!known && cs.size() < 8) cs.push_back({v, t, 0});
    }
    prevConst = op == 0x41;
  }
  heldConst.clear(); held.clear(); inRegion = true; regionStores = false; regionCtl = ctl.size();
  auto findFree = [&](const RegList& list, bool f) {
    for (int r : list) {
      bool free = true;
      for (auto& o : loc) if (o.reg == r && inFpu(o.type) == f && !(o.last < pos || end < o.first)) { free = false; break; }
      for (auto& h : heldConst) if (h.reg == r && inFpu(h.type) == f) free = false;
      if (free) return r;
    }
    return -1;
  };
  auto noteSaved = [&](int r, bool f) { if (f) usedFsaved |= 1u << r & ~FLOST; else usedSaved |= 1u << r & ~LOST; };
  for (;;) {
    size_t best = 0; uint32_t bw = 1;                        // a single use does not pay for the load
    for (size_t i = 0; i < loc.size(); i++) if (loc[i].reg < 0 && use[i] > bw) { best = i; bw = use[i]; }
    if (bw == 1) break;
    use[best] = 0; Local& l = loc[best]; bool f = inFpu(l.type);
    int got = findFree(f ? FREGION : REGION, f);
    if (got < 0) continue;
    if (int(best) == limitIdx) loadW(got, REG_INST, 0);
    else if (l.first <= pos) mem(f ? M_LF : M_L32, got, REG_SP, slotOff(l.slot));
    l.reg = got; noteSaved(got, f); bool store = wr[best] && l.last > end; held.push_back({uint32_t(best), store}); regionStores |= store;
  }
  for (auto c : cs) {                                        // some registers stay free
    bool f = inFpu(c.type); int got = findFree(f ? FREGION : HELD, f);
    if (got < 0) continue;
    Val v = valConst(c.v, c.type); if (f) toF(v, got); else toReg(v, got);
    noteSaved(got, f); c.reg = got; heldConst.push_back(c);
  }
}
void Compiler::storeRegion() {
  for (auto& h : held) if (h.store) { const Local& l = loc[h.x]; mem(inFpu(l.type) ? M_SF : M_S32, l.reg, REG_SP, slotOff(l.slot)); }
}
void Compiler::leaveRegion() { for (auto& h : held) loc[h.x].reg = -1; held.clear(); heldConst.clear(); inRegion = false; }
int Compiler::constReg(int32_t v, uint8_t type) const { for (auto& h : heldConst) if (h.v == v && inFpu(h.type) == inFpu(type)) return h.reg; return -1; }

}  // namespace wfx
