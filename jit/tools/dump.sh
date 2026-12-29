#!/bin/bash
# dump.sh module.wasm target: shows the native code of a module. target: 1 Xtensa with FPU, 2 Xtensa, 3 RISC-V, 4 RISC-V with FPU
J=$(cd "$(dirname "$0")/.." && pwd); mkdir -p "$J/tmp"; b=$J/tmp/dump$2
[ "$b" -nt "$J/src/wfx_compiler.cpp" ] || g++ -std=c++17 -O1 -DWFX_TARGET=$2 "$J"/src/wfx_{module,analysis,compiler,softfloat,xtensa,riscv}.cpp "$J/tools/dump.cpp" -o "$b" || exit 1
"$b" "$1" "$b.bin" || exit 1
P=~/.platformio/packages
case $2 in
  1|2) $P/toolchain-xtensa-esp-elf/bin/xtensa-esp32s3-elf-objdump -D -b binary -m xtensa "$b.bin" | sed 1,7d;;
  *) $P/toolchain-riscv32-esp/bin/riscv32-esp-elf-objdump -D -b binary -m riscv:rv32 -M max "$b.bin" 2>/dev/null | sed 1,7d;;
esac
