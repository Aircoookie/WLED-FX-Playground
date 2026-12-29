// wfx_target.h - selects the processor family and describes its registers and abilities
#pragma once
#include <stdint.h>

#define WFX_XTENSA_FPU 1      // ESP32, ESP32-S3
#define WFX_XTENSA     2      // ESP32-S2
#define WFX_RISCV      3      // ESP32-C3, C5, C6
#define WFX_RISCV_FPU  4      // ESP32-P4

#ifndef WFX_TARGET
  #if defined(__XTENSA__) && !defined(__XTENSA_SOFT_FLOAT__)
    #define WFX_TARGET WFX_XTENSA_FPU
  #elif defined(__XTENSA__)
    #define WFX_TARGET WFX_XTENSA
  #elif defined(__riscv) && defined(__riscv_float_abi_soft)
    #define WFX_TARGET WFX_RISCV
  #elif defined(__riscv)
    #define WFX_TARGET WFX_RISCV_FPU
  #else
    #error "no code generator for this processor (define WFX_TARGET to build one for tests)"
  #endif
#endif

#define WFX_IS_XTENSA (WFX_TARGET == WFX_XTENSA_FPU || WFX_TARGET == WFX_XTENSA)
#define WFX_HAS_FPU (WFX_TARGET == WFX_XTENSA_FPU || WFX_TARGET == WFX_RISCV_FPU)

namespace wfx {

constexpr bool HAS_FPU = WFX_HAS_FPU;                        // otherwise floats live in integer registers and helper functions calculate

struct RegList { const int8_t* r; uint8_t n; const int8_t* begin() const { return r; } const int8_t* end() const { return r + n; } };
#define WFX_REGS(name, ...) constexpr int8_t name##_[] = {__VA_ARGS__}; constexpr RegList name = {name##_, sizeof(name##_)}

// For both families:
//   TEMP     registers for the operand stack and short sequences, in the order they are tried
//   LEAF     for locals that do not live across a call (always taken before SAVED)
//   SAVED    for locals that live across calls
//   REGION   for locals that normally live in memory, during a loop without calls; HELD the same for constants
// LEAF, REGION and HELD must leave some TEMP registers free. F... are the same for float registers.
#if WFX_IS_XTENSA
// Windowed ABI, CALL8: a1 stack, a2 instance, a3..a7 survive calls, a8..a15 and all float registers do not
constexpr int REG_SP = 1, REG_INST = 2;
constexpr int REG_BLOCK = 8, FREG_BLOCK = 0;                 // result of a block
constexpr int REG_RETURN = 2;                                // result of the function that is being compiled
constexpr int REG_RESULT = 10, REG_ARG = 10, NUM_ARGS = 6;   // result and arguments of a called function
constexpr int REG_CYCLE = 8, FREG_CYCLE = 0;                 // free while arguments are moved: never an argument
constexpr uint32_t LOST = 0xFF00, FLOST = 0xFFFF;            // registers that a call destroys
WFX_REGS(TEMP, 8, 9, 10, 11, 12, 13, 14, 15);
WFX_REGS(LEAF, 15, 14, 13, 12, 11);
WFX_REGS(SAVED, 7, 6, 5, 4, 3);
WFX_REGS(REGION, 15, 14, 13, 12, 3, 4, 5, 6, 7);
WFX_REGS(HELD, 15, 14, 13, 3, 4, 5, 6, 7);
WFX_REGS(FTEMP, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15);
WFX_REGS(FLEAF, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5);
constexpr RegList FSAVED = {nullptr, 0};
constexpr RegList FREGION = FLEAF;
constexpr unsigned FLEAF_TIGHT = 7;                          // length of FLEAF if registers are scarce
constexpr bool HAS_SHIFT_ADD = true;                         // ADDX2/4/8, SUBX2/4/8
constexpr bool HAS_ZERO_REG = false;
constexpr bool RETURN_INLINE = true;                         // RETW.N everywhere instead of a jump to a common end
constexpr bool PASS_INSTANCE = true;                         // own functions get the instance as hidden first argument
constexpr uint32_t STACK_ENTRY = 0;                          // native stack used by the code around an exported function
#else
// ilp32 / ilp32f: x2 stack, s0 instance (never changes inside of a module), s1..s11 survive calls, t0..t6 and a0..a7 do not
constexpr int REG_SP = 2, REG_INST = 8;
constexpr int REG_BLOCK = 10, FREG_BLOCK = 10;               // a0, fa0
constexpr int REG_RETURN = 10;
constexpr int REG_RESULT = 10, REG_ARG = 10, NUM_ARGS = 8;
constexpr int REG_CYCLE = 5, FREG_CYCLE = 0;                 // t0, ft0
constexpr uint32_t LOST = 0xF003FCE0, FLOST = 0xF003FCFF;
// x8..x15 can be used by most compressed instructions, so they come first
WFX_REGS(TEMP, 10, 11, 12, 13, 14, 15, 5, 6, 7, 16, 17, 28, 29, 30, 31);
WFX_REGS(LEAF, 15, 14, 13, 12, 17, 16, 31, 30, 29, 28);
WFX_REGS(SAVED, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27);
WFX_REGS(REGION, 15, 14, 13, 12, 17, 16, 31, 30, 29, 28, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27);
constexpr RegList HELD = REGION;
WFX_REGS(FTEMP, 10, 11, 12, 13, 14, 15, 16, 17, 1, 2, 3, 4, 5, 6, 7, 28, 29, 30, 31);
WFX_REGS(FLEAF, 15, 14, 13, 12, 17, 16, 31, 30, 29, 28, 7, 6, 5, 4);
WFX_REGS(FSAVED, 8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27);
WFX_REGS(FREGION, 15, 14, 13, 12, 17, 16, 31, 30, 29, 28, 7, 6, 5, 4, 8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27);
constexpr unsigned FLEAF_TIGHT = 4;
constexpr bool HAS_SHIFT_ADD = false;
constexpr bool HAS_ZERO_REG = true;                          // register 0 reads as 0
constexpr bool RETURN_INLINE = false;
constexpr bool PASS_INSTANCE = false;
constexpr uint32_t STACK_ENTRY = 16;
#endif

constexpr uint8_t T_I32 = 0x7F, T_F32 = 0x7D, T_NONE = 0x40;
constexpr bool inFpu(uint8_t type) { return HAS_FPU && type == T_F32; }        // register class of a value

}  // namespace wfx
