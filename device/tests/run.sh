#!/bin/bash
# run.sh [pc] [emulator]: tests of the interpreter (device/custom_fx/wfx_vm.cpp) with random programs, damaged files and hand-made attacks
#   pc        with AddressSanitizer and UBSan, results compared with V8
#   emulator  the same in QEMU as ESP32-C3, C6 (instruction set of C5, too), P4, S2 and S3. QEMU: see jit/tests/device/run.sh
# Everything runs a second time (emulator: on two chips) with pages of 8 instructions, so that all kinds of instructions meet the end of a page
# Modules come from jit/tests/makebatch.mjs and attack.mjs. Needs Node.js, GCC and PlatformIO's toolchains. Exit code 1 if anything failed
main() {
T=$(cd "$(dirname "$0")" && pwd); J=$(cd "$T/../../jit/tests" && pwd); D=$T/../custom_fx; W=$T/tmp; mkdir -p "$W/batches"; parts=${*:-pc emulator}; JOBS=5
bg() { while [ "$(jobs -rp | wc -l)" -ge $JOBS ]; do wait -n; done; "$@" & }
quiet() { "$@" > /dev/null 2>&1; }
mk="node $J/makebatch.mjs"
for i in $(seq 0 29); do bg quiet $mk "$W/batches/r$i.bin" $((40000 + 400 * i)) $((40400 + 400 * i)); done
for i in $(seq 0 9); do bg quiet $mk "$W/batches/w$i.bin" $((70000 + 100 * i)) $((70100 + 100 * i)) 1 wide; done; wait
for i in $(seq 0 11); do bg quiet $mk "$W/batches/m$i.bin" --mutate "$W/batches/r$i.bin" 800 $((50 + i)); done; wait
rm -f "$W"/batches/a*.bin; for i in $(seq 0 66); do bg quiet node "$J/attack.mjs" "$W/batches/a$i.bin" $i; done; wait   # each attack alone: some are too large for the emulated C3 and would end a longer batch

if [[ " $parts " == *" pc "* ]]; then
  F="-std=c++17 -O1 -g -Wall -Wno-unused-function -Wno-attributes -DWFX_VM_TEST -DWFX_COMPILER=0 -DWFX_VM_POLL()=(--vmFuel<=0) -include $T/fuel.h -I$D"
  for n in 512 8; do bg g++ $F -DWFX_VM_PAGE=$n -fsanitize=address,undefined -fno-sanitize=alignment -fno-sanitize-recover=undefined "$T/vmtest.cpp" "$D/wfx_vm.cpp" -o "$W/vmtest$n"; done; wait
  for n in 512 8; do for k in r w m a; do bg eval "\"$W/vmtest$n\" -q \"$W\"/batches/$k*.bin > \"$W/pc$n.$k\" 2>&1"; done; done; wait
  for n in 512 8; do for k in r w m a; do echo "pc, pages of $n, $k: $(tail -1 "$W/pc$n.$k")"; grep -q "^modules" <(tail -1 "$W/pc$n.$k") || echo "FAILED: pc $n $k did not finish"; done; done
fi

if [[ " $parts " == *" emulator "* ]]; then
  P=~/.platformio/packages; L=$J/device
  OPT="-std=gnu++17 -Os -g -fno-exceptions -fno-rtti -fno-threadsafe-statics -DWFX_THREAD_LOCAL= -DWFX_VM_TEST -DWFX_COMPILER=0 -DWFX_VM_POLL()=(vmStopWord!=0) -include $T/stop.h -ffunction-sections -fdata-sections -Wall -I$D -I$L"
  for chip in c3 c6 p4 s2 s3 c3/8 s3/8; do
    t=${chip%/*}; page=512; [ "$t" = "$chip" ] || page=${chip#*/}
    O=$W/$t.$page; mkdir -p "$O"; virt="$T/platform_riscv_virt.cpp $L/virt_start.S"
    LV="-nostartfiles -nostdlib -Wl,--no-warn-rwx-segments -T $L/virt.ld -T app.elf.ld -Wl,--start-group -lc -lm -lstdc++ -lsemihost -lpthread_stubs -lgcc -Wl,--end-group"
    case $t in
      c3) G=$P/toolchain-riscv32-esp/bin/riscv32-esp-elf-g++; F="-march=rv32imc_zicsr_zifencei -mabi=ilp32 -specs=esp32c3.qemu.specs"; src=$L/platform_riscv.cpp; link="-L$L"; run=c3;;
      c6) G=$P/toolchain-riscv32-esp/bin/riscv32-esp-elf-g++; F="-march=rv32imac_zicsr_zifencei_zaamo_zalrsc -mabi=ilp32 -DPLATFORM_VIRT"; src=$virt; link=$LV; run=p4;;
      p4) G=$P/toolchain-riscv32-esp/bin/riscv32-esp-elf-g++; F="-march=rv32imafc_zicsr_zifencei_zaamo_zalrsc -mabi=ilp32f -DPLATFORM_VIRT"; src=$virt; link=$LV; run=p4;;
      s2|s3) G=$P/toolchain-xtensa-esp-elf/bin/xtensa-esp32$t-elf-g++; lib=$P/toolchain-xtensa-esp-elf/xtensa-esp-elf/lib/esp32$t; F=-mlongcalls; src="$L/platform_xtensa.cpp $L/sim_boot.S"; run=$t
        link="-nostartfiles -nostdlib $lib/crt1-sim.o -Wl,--no-warn-rwx-segments -Wl,-T,$L/sim_xtensa.ld -Wl,--start-group -lc -lm -lstdc++ -Wl,--whole-archive -lgloss -lsys_qemu -Wl,--no-whole-archive -lpthread_stubs -lgcc -Wl,--end-group";;
    esac
    for f in "$T/runner_vm.cpp" "$D/wfx_vm.cpp" $src; do bg $G $F $OPT -DWFX_VM_PAGE=$page -c "$f" -o "$O/$(basename "$f").o"; done; wait
    $G $F -Wl,--gc-sections "$O"/*.o $link -o "$O.elf" > "$O/link.log" 2>&1 || { echo "FAILED: $chip: link error"; grep -E "undefined|rror:" "$O/link.log" | head -3; continue; }
    one() { d=$W/run/$t.$page.$(basename "$1" .bin); mkdir -p "$d"; cp "$1" "$d/batch.bin"; "$L/run.sh" $run "$O.elf" "$d" 600 > "$d/log" 2>&1; rm "$d/batch.bin"; }
    for b in "$W"/batches/*.bin; do bg one "$b"; done; wait
    for k in r w m a; do echo "$chip $k: $(cat "$W"/run/$t.$page.$k[0-9]*/log | grep "^modules" | awk '{gsub(",", ""); for (i = 1; i <= NF; i++) { if ($i == "modules") m += $(i+1); if ($i == "V8") s += $(i+1); if ($i == "expected") e += $(i+1); if ($i == "reference") n += $(i+1); if ($i == "different") d += $(i+1); if ($i == "rejected") r += $(i+1); if ($i == "UNSAFE") u += $(i+1) }} END {print m, "modules, same as V8", s ", ended as expected", e ", ran without reference", n ", different", d ", rejected", r ", UNSAFE", u}')"; done
    grep -L "^modules" "$W"/run/$t.$page.*/log | sed 's/^/FAILED, no result: /'; grep -h "^seed\|EXCEPTION" "$W"/run/$t.$page.*/log | sort | uniq -c | head -5
  done
fi
}

[ "$1" != "" ] && for p in "$@"; do case $p in pc|emulator) ;; *) echo "unknown part $p"; exit 2;; esac; done
log=$(mktemp); main "$@" 2>&1 | tee "$log"
wrong=$(grep -E "FAILED|EXCEPTION|ERROR:|runtime error|rror:|wrong [1-9]|different [1-9]|UNSAFE [1-9]|^ *[0-9]+ seed" "$log"); rm "$log"
[ -z "$wrong" ] || { echo "===== NOT PASSED"; echo "$wrong"; exit 1; }
echo "===== all passed"; exit 0
