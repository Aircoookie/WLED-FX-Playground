// wfx_softfloat.cpp - float instructions for chips without floating point unit (ESP32-S2, C3, C5, C6)
//
// Floats live in integer registers. Arithmetic, comparisons and conversions call helper functions (libgcc or the chip's ROM),
// everything that only changes bits is done directly.
#include "wfx_compiler.h"
#if !WFX_HAS_FPU

namespace wfx {

bool Compiler::isHelperOp(uint8_t op) {
  if (!WFX_IS_XTENSA && (op == 0x67 || op == 0x68)) return true;                  // clz, ctz
  return (op >= 0x5B && op <= 0x60) || (op >= 0x8D && op <= 0x97) || op == 0xA8 || op == 0xA9 || op == 0xB2 || op == 0xB3 || op == 0xFC;
}

void Compiler::opFloat(uint8_t op, uint8_t sub) {
  const uint32_t SIGN = 0x80000000;
  switch (op) {
    case 0x5B: case 0x5C: case 0x5D: case 0x5E: case 0x5F: case 0x60: {     // eq, ne, lt, gt, le, ge
      Val b = pop(T_F32), a = pop(T_F32); if (op == 0x5E || op == 0x60) { Val t = a; a = b; b = t; }
      helper(op <= 0x5C ? help->feq : op <= 0x5E ? help->flt : help->fle, {a, b}, T_I32); if (err) return;
      int r = st.back().reg; st.pop_back();                  // relation is true if the result is == 0, < 0, <= 0
      if (op <= 0x5C) pushCmpI(op == 0x5B ? EQ : NE, r, 0); else pushCmpI(LT, r, op <= 0x5E ? 0 : 1);
      break;
    }
    case 0x8B: { int a = reg(pop(T_F32)); int d = dest(T_F32); slli(d, a, 1); srli(d, d, 1); pushReg(d, T_F32); break; }           // abs
    case 0x8C: { int a = reg(pop(T_F32)); int s = reg(valConst(SIGN)); int d = dest(T_F32); alu(A_XOR, d, a, s); pushReg(d, T_F32); break; }     // neg
    case 0x98: {                                             // copysign
      Val b = pop(T_F32), a = pop(T_F32); int ra = reg(a), rb = reg(b); int s = allocT(); pin |= 1u << s; int t = allocT();
      srli(s, rb, 31); slli(s, s, 31); slli(t, ra, 1); srli(t, t, 1); alu(A_OR, t, t, s); pushReg(t, T_F32); break;
    }
    case 0x8D: case 0x8E: case 0x8F: case 0x90: { Val a = pop(T_F32); helper(help->funary, {a, valConst(op - 0x8D)}, T_F32); break; }     // ceil, floor, trunc, nearest
    case 0x91: { Val a = pop(T_F32); helper(help->fsqrt, {a}, T_F32); break; }
    case 0x92: case 0x93: case 0x94: case 0x95: {
      Val b = pop(T_F32), a = pop(T_F32); helper(op == 0x92 ? help->fadd : op == 0x93 ? help->fsub : op == 0x94 ? help->fmul : help->fdiv, {a, b}, T_F32); break;
    }
    case 0x96: case 0x97: { Val b = pop(T_F32), a = pop(T_F32); helper(help->fminmax, {a, b, valConst(op - 0x96)}, T_F32); break; }
    case 0xA8: case 0xA9: case 0xFC: { Val a = pop(T_F32); helper(op == 0xA9 || sub == 1 ? help->ftou : help->ftoi, {a}, T_I32); break; }
    case 0xB2: case 0xB3: { Val a = pop(T_I32); helper(op == 0xB2 ? help->itof : help->utof, {a}, T_F32); break; }
    case 0xBC: { Val v = pop(T_F32); v.type = T_I32; push(v); break; }                              // same bits, same register
    case 0xBE: { Val v = pop(T_I32); v.type = T_F32; push(v); break; }
    default: fail("unsupported instruction");
  }
}

}  // namespace wfx
#endif
