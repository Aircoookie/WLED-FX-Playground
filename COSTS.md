# What costs time on the device (for the browser compiler's optimiser)

The device translates WebAssembly to native code in one fast pass (`jit/src/`, Xtensa LX6/LX7, 240 MHz). It keeps locals in registers and
combines a few neighbouring instructions, but it does **not** do common subexpressions, loop-invariant motion, strength reduction, inlining or
splitting of live ranges. Whatever of that is useful has to be done by the compiler that produces the module (clang -O2 does it).

| WebAssembly | native |
|---|---|
| `local.get` / `local.set` of a local in a register | free / 0-1 instruction |
| local that got no register | 1 load or store per use |
| add, sub, and, or, xor, shift by constant, rotate, compare + branch | 1 instruction each (taken branch about 3 cycles) |
| `(x << 1..3) + y`, `(x << 1..3) - y` | 1 instruction together |
| `x & (2^n - 1)` for n <= 16, also after `x >> k` | 1 instruction together |
| constant -2048..2047 (add: -32896..32639, compare: small table) | 1 instruction or part of the instruction |
| other constants, most f32 constants | literal load (1-2 instructions); in loops without calls up to 8 such constants stay in registers |
| i32.mul | 1 (by a power of two, 3, 5, 9: 1 cheap instruction) |
| division / remainder by a constant | unsigned 3-5, signed 5-9 instructions; by 2^k unsigned 1 |
| division by a variable | about 10-20 cycles + zero check |
| f32 add, sub, mul, compare, conversions | 1 instruction (a few cycles latency) |
| f32.div, f32.sqrt, floor, ceil, trunc, nearest, min, max, copysign | call of a helper function, 30-100 cycles. `x / constant` should be `x * (1/constant)` only where C++ allows it (exact reciprocal) |
| load / store with constant address inside static memory | 1 instruction (2 for far offsets) |
| load / store with computed address | 3 instructions (clamp to the sandbox); constant offset up to 64 is free, larger +1 |
| `spcxy`, `gpcxy` | inline, about 8 instructions |
| `spc`, `gpc` | inline, about 6 instructions on plain 1D segments, otherwise a call |
| every other host call | 10-20 cycles + the function; everything that lives across the call needs one of 5 registers or the stack; floats always go to the stack |
| call of an own function | like a host call without the function; inline small functions |
| `select(a, b, a < b)` with plain locals | 1 instruction (MIN/MAX); other `select` 3-4 |
| `br_table` | a chain of compare + decrement |
| memory.copy / memory.fill | helper call, good for more than about 16 bytes |

Registers for integer locals: 5 that survive calls + 5 that do not (only for locals whose live range contains no call); floats: about 10, none survives a call.
One integer register holds the memory limit if the function uses computed addresses. A live range is simply "first to last use in program order, extended over loops",
so reuse one local for values that do not overlap, and do not keep rarely used values alive across hot loops.
In outermost loops without calls (`spcxy`/`gpcxy` do not count as calls) the most used of the remaining locals get registers for the duration of the loop.
Operand stack: at most 48 entries (40 at calls and at the start of blocks), about 8 values can be in registers at the same time; very deep expressions are spilled.
