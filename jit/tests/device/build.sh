#!/bin/bash
# build.sh target "program.cpp ..." out.elf [compiler options]
#   target: c3 (QEMU machine esp32c3), p4 (machine virt with the instruction set of the P4), s2 (machine sim, code without float instructions), s3 (sim)
set -e
D=$(cd "$(dirname "$0")" && pwd); J=$(cd "$D/../.." && pwd); target=$1; prog=$2; out=$3; shift 3
O=$out.objs; rm -rf "$O"; mkdir -p "$O"
SRC="$J/src/wfx_module.cpp $J/src/wfx_analysis.cpp $J/src/wfx_compiler.cpp $J/src/wfx_softfloat.cpp $J/src/wfx_xtensa.cpp $J/src/wfx_riscv.cpp $J/src/wfx_support.cpp"
OPT="-std=gnu++17 -Os -g -fno-exceptions -fno-rtti -fno-threadsafe-statics -DWFX_THREAD_LOCAL= -ffunction-sections -fdata-sections -Wall -Wextra -Wno-expansion-to-defined"
case $target in
  c3) T=~/.platformio/packages/toolchain-riscv32-esp/bin/riscv32-esp-elf; F="-march=rv32imc_zicsr_zifencei -mabi=ilp32 -specs=esp32c3.qemu.specs"; PLAT="$D/platform_riscv.cpp"; LINK="-L$D";;
  p4) T=~/.platformio/packages/toolchain-riscv32-esp/bin/riscv32-esp-elf; F="-march=rv32imafc_zicsr_zifencei_zaamo_zalrsc -mabi=ilp32f"; PLAT="$D/platform_riscv.cpp $D/virt_start.S"
      LINK="-nostartfiles -nostdlib -Wl,--no-warn-rwx-segments -T $D/virt.ld -T app.elf.ld -Wl,--start-group -lc -lm -lstdc++ -lsemihost -lpthread_stubs -lgcc -Wl,--end-group";;
  s2|s3) T=~/.platformio/packages/toolchain-xtensa-esp-elf/bin/xtensa-esp32$target-elf; L=~/.platformio/packages/toolchain-xtensa-esp-elf/xtensa-esp-elf/lib/esp32$target
      F="-mlongcalls"; PLAT="$D/platform_xtensa.cpp $D/sim_boot.S"
      LINK="-nostartfiles -nostdlib $L/crt1-sim.o -Wl,--no-warn-rwx-segments -Wl,-T,$D/sim_xtensa.ld -Wl,--start-group -lc -lm -lstdc++ -Wl,--whole-archive -lgloss -lsys_qemu -Wl,--no-whole-archive -lpthread_stubs -lgcc -Wl,--end-group";;
  *) echo "unknown target"; exit 1;;
esac
pids=()
for f in $SRC $PLAT $prog; do o=$O/$(basename "$f").o; $T-g++ $F $OPT "$@" -c "$f" -o "$o" & pids+=($!); if [ ${#pids[@]} -ge 4 ]; then wait "${pids[0]}"; pids=("${pids[@]:1}"); fi; done
for p in "${pids[@]}"; do wait "$p"; done
# the C library warns about functions that do not exist without operating system, so only real errors are shown
if ! $T-g++ $F -Wl,--gc-sections "$O"/*.o $LINK -o "$out" > "$O/link.log" 2>&1; then grep -E "undefined|rror:|multiple|cannot" "$O/link.log"; exit 1; fi
