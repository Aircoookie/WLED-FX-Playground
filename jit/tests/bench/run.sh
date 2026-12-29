#!/bin/bash
# run.sh target...: builds the comparison of GCC -Os code and own code for c3, p4, s2 or s3 and runs it in QEMU with an instruction counter
D=$(cd "$(dirname "$0")" && pwd); J=$(cd "$D/../.." && pwd); W=$J/tmp/bench; mkdir -p "$W"
node "$J/tests/makebatch.mjs" "$W/batch.bin" --wasm "$D"/wasm/{fire2012,hiphotic,julia,life,metaballs,rainbow}.wasm > /dev/null
for t in "$@"; do                                           # one after the other, build.sh uses 4 processes
  "$J/tests/device/build.sh" $t "$(echo "$D"/kernels/*.cpp) $D/host.cpp $D/bench.cpp" "$W/bench_$t.elf" -DWFX_NATIVE -Wno-unused-parameter -Wno-sign-compare $BENCHFLAGS || exit 1
done
one() {
  t=$1; e=$W/bench_$t.elf
  case $t in s2|s3) S=~/.platformio/packages/toolchain-xtensa-esp-elf/bin/xtensa-esp32$t-elf-size; shift=6;; *) S=~/.platformio/packages/toolchain-riscv32-esp/bin/riscv32-esp-elf-size; shift=0;; esac
  mkdir -p "$W/$t"; cp "$W/batch.bin" "$W/$t/"
  echo "== $t"; QOPT="-icount shift=$shift" "$J/tests/device/run.sh" $t "$e" "$W/$t" 100
  echo "code of GCC (instructions, constants): $(for k in fire2012 hiphotic julia life metaballs rainbow; do echo -n "$k $($S -A "$e.objs/$k.cpp.o" | awk '/^\.(text|literal|rodata|srodata|sdata)/ {n += $2} END {print n}')  "; done)"
}
for t in "$@"; do one $t > "$W/$t.log" 2>&1 & done; wait
for t in "$@"; do cat "$W/$t.log"; done
