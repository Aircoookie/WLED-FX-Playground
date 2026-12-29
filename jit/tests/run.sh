#!/bin/bash
# run.sh [quick|full] [part...]: runs all tests, quick takes about one minute, full about five
#   identity    PC: with -DWFX_COMPACT_LOOP_HEAD the code for Xtensa with FPU is that of the first version of the compiler (tests/ref).
#               loopheads.py: without this switch, as on the device, only the starts of loops are different
#   corpus      PC: 179 effects of WLED, compiled with clang (tests/corpus): accepted, the same comparisons with the first version, sizes
#   sanitizer   PC with AddressSanitizer and UBSan: random programs, damaged modules, attacks, failing allocations
#   emulator    QEMU: random programs give the results of V8, damaged modules and attacks stay inside of their memory
#   bench       QEMU: executed instructions compared with GCC -Os
#   idf         QEMU with ESP-IDF: executable memory, six effects, time limit
#   sizes       flash and RAM of compiler and run time part
main() {                                                     # one function, so that changes of this file do not disturb a running test
J=$(cd "$(dirname "$0")/.." && pwd); W=$J/tmp/run; mkdir -p "$W"; cd "$J" || exit 1
mode=quick; case $1 in quick|full) mode=$1; shift;; esac; parts=${*:-identity corpus sanitizer emulator bench idf sizes}
want() { [[ " $parts " == *" $1 "* ]]; }
bg() { while [ "$(jobs -rp | wc -l)" -ge 4 ]; do wait -n; done; "$@" & }                    # at most 4 processes at the same time
SRC=$(echo src/wfx_{module,analysis,compiler,softfloat,xtensa,riscv}.cpp); make="node tests/makebatch.mjs"
LIVE=$J/tmp/first                                                                         # batches of the first version, used if they exist
rm -f "$W"/*.log

# ---------- programs: r random, w functions with 5 to 10 parameters, m damaged, attack hand-made ----------
if want identity || want sanitizer || want emulator; then
  rm -f "$W"/*.bin
  if [ $mode = full ]; then
    for i in 0 1 2 3; do bg $make "$W/r$i.bin" $((1000 + 900 * i)) $((1900 + 900 * i)); bg $make "$W/w$i.bin" $((20000 + 250 * i)) $((20250 + 250 * i)) 1 wide; done; wait
    for i in 0 1 2 3 4 5; do bg $make "$W/m$i.bin" --mutate "$W/$([ $i -lt 4 ] && echo r$i || echo w$((i - 4))).bin" 5000 $((i + 1)); done
    bg $make "$W/memory.bin" 30000 30040
  else
    bg $make "$W/r0.bin" 1000 1200; bg $make "$W/w0.bin" 20000 20050 1 wide; bg $make "$W/memory.bin" 30000 30005; wait
    $make "$W/m0.bin" --mutate "$W/r0.bin" 2000 1
  fi > "$W/make.log"
  node tests/attack.mjs "$W/attack.bin" >> "$W/make.log"; wait
fi

if want identity; then
  echo "===== identity"
  mkdir -p "$W/fixed"; cp tests/ref/*.h "$W/fixed/"; patch -s -o "$W/fixed/wfx_jit.cpp" tests/ref/wfx_jit.cpp tests/ref/address_fixes.patch
  # WFX_COMPACT_LOOP_HEAD: the first version allows two short instructions at the start of a loop
  cc="g++ -std=c++17 -O2 -DWFX_TARGET=1 -DWFX_COMPACT_LOOP_HEAD -Itests/ref $SRC tests/identity.cpp tests/identity_ref.cpp"
  bg $cc -o "$W/identity"; bg $cc "-DWFX_REF=\"$W/fixed/wfx_jit.cpp\"" -o "$W/identity_fixed"; wait
  "$W/identity" tests/bench/wasm/*.wasm
  mkdir -p "$W/kernels"; python3 tests/loopheads.py "$J/tests/ref" "$W/kernels" tests/bench/wasm/*.wasm || echo FAILED
  files=("$W"/r?.bin); [ $mode = full ] && files+=($(ls $LIVE/{a,d1,d2,d3,p}.bin 2> /dev/null))
  bg eval '"$W/identity" "${files[@]}" > "$W/identity1.log"; echo "random programs, first version: $(cat "$W/identity1.log")"'
  damaged=("$W"/m?.bin); [ $mode = full ] && damaged+=($(ls $LIVE/{q1,q2,q3,q4,q5,q6,m1,m2,m3,m4,acc1,acc2,acc3,acc4,acc5,acc6,acc7,acc8}.bin 2> /dev/null))
  bg eval '"$W/identity" "${damaged[@]}" > "$W/identity2.log"; echo "damaged modules, first version without address_fixes.patch: $(grep -E "^identical" "$W/identity2.log" | sed "s/different/expected differences/")"'
  bg eval '"$W/identity_fixed" "${damaged[@]}" > "$W/identity3.log"; echo "damaged modules, first version with address_fixes.patch: $(grep -E "^identical|DIFFERENT" "$W/identity3.log")"'; wait
fi

if want corpus; then
  echo "===== corpus"
  mkdir -p "$W/abi"; node tests/hosttable.mjs "$W/abi/wfx_host_table.h"
  for t in 1 2 3 4; do bg g++ -std=c++17 -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined -DWFX_TARGET=$t "-I$W/abi" $SRC tests/corpus.cpp -o "$W/corpus$t"; done
  bg g++ -std=c++17 -O2 -DWFX_TARGET=1 -DWFX_COMPACT_LOOP_HEAD "-I$W/abi" $SRC tests/identity.cpp tests/identity_ref.cpp -o "$W/identity_corpus"; wait
  echo "first version: $("$W/identity_corpus" tests/corpus/*.wasm | grep -v ": identical")"
  python3 tests/loopheads.py "$W/abi" "$W" tests/corpus/*.wasm || echo FAILED
  for t in 1 2 3 4; do "$W/corpus$t" tests/corpus/*.wasm || echo FAILED; done
fi

if want sanitizer; then
  echo "===== sanitizer (targets: 1 Xtensa with FPU, 2 Xtensa without, 3 RISC-V without, 4 RISC-V with)"
  for t in 1 2 3 4; do bg g++ -std=c++17 -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined -DWFX_TARGET=$t $SRC tests/fuzzhost.cpp -o "$W/fuzz$t"; done; wait
  for t in 1 2 3 4; do
    bg eval "'$W/fuzz$t' -o '$W/accepted$t.old' '$W'/m?.bin > '$W/damaged$t.log' 2>&1 || echo FAILED; echo \"damaged:  \$(tail -1 '$W/damaged$t.log')\""
    bg eval "'$W/fuzz$t' '$W'/[rw]?.bin '$W/attack.bin' > '$W/programs$t.log' 2>&1 || echo FAILED; echo \"programs: \$(tail -1 '$W/programs$t.log')\""
    bg eval "'$W/fuzz$t' -m '$W/memory.bin' > '$W/memory$t.log' 2>&1 || echo FAILED; echo \"memory:   target $t: \$(head -1 '$W/memory$t.log')\""
  done; wait
fi

if want emulator; then
  echo "===== emulator"
  targets=; for t in c3 p4 s2 s3; do rm -f "$W/runner_$t.elf"; tests/device/build.sh $t tests/device/runner.cpp "$W/runner_$t.elf" && targets+=" $t" || echo "FAILED to build $t"; done
  if [ ! -f "$W/accepted2.old" ]; then                       # the damaged modules that the compiler accepts
    for t in 1 2 3 4; do bg g++ -std=c++17 -O2 -DWFX_TARGET=$t $SRC tests/fuzzhost.cpp -o "$W/plain$t"; done; wait
    for t in 1 2 3 4; do "$W/plain$t" -o "$W/accepted$t.old" "$W"/m?.bin > /dev/null; done
  fi
  # numbers 38, 46 and 47 are too large for the memory that this program leaves on the C3 (38 is in the idf part)
  node tests/attack.mjs "$W/attack_c3.bin" $(seq 0 37) $(seq 39 45) $(seq 48 66) > /dev/null; for t in p4 s2 s3; do cp "$W/attack.bin" "$W/attack_$t.bin"; done
  n=0; for t in c3:3 p4:4 s2:2 s3:1; do rm -f "$W/accepted_${t%:*}"_*; for i in 0 1 2 3 4 5; do
    out=$W/accepted_${t%:*}_$i.bin; $make "$out" --mutants "$W/accepted${t#*:}.old" 760 $((760 * i)) > /dev/null; [ -s "$out" ] || rm "$out"; done; done
  for t in $targets; do tests/device/many.sh $t "$W/runner_$t.elf" "$W/attack_$t.bin" "$W"/[rw]?.bin "$W/accepted_$t"_?.bin; done | tee "$W/emulator.log" | sed 's/;wasm .*//'
  echo "emulator, sum: $(grep -o -E "modules [0-9]+|same result as V8 [0-9]+|different [0-9]+|UNSAFE [0-9]+" "$W/emulator.log" | awk '{n = $NF; $NF = ""; s[$0] += n} END {for (k in s) printf "%s%d  ", k, s[k]}')"
fi

if want bench; then echo "===== bench (executed instructions, not clock cycles)"; tests/bench/run.sh c3 p4 s2 s3; fi

if want idf; then
  echo "===== idf"; chips="esp32c3 esp32p4"; [ $mode = full ] && chips="esp32c3 esp32c5 esp32c6 esp32p4 esp32s3 esp32"
  for c in $chips; do SIZES= tests/idf/run.sh $c 2>&1 | tee "$W/idf_$c.log"; done           # one after the other, each uses 4 processes to compile
fi
if want sizes; then
  echo "===== sizes"; chips="esp32c3 esp32s3"; [ $mode = full ] && chips="esp32 esp32s2 esp32s3 esp32c3 esp32c5 esp32c6 esp32p4"
  for c in $chips; do SIZES=1 tests/idf/run.sh $c; done
fi
}
log=$(mktemp); main "$@" 2>&1 | tee "$log"
wrong=$(grep -E "FAILED|DIFFERENT|undefined reference|rror:|error status|exit status|UNSAFE [1-9]|different [1-9]|[1-9][0-9]* wrong|wrong picture: [1-9]" "$log"); rm "$log"
[ -z "$wrong" ] || { echo "===== NOT PASSED"; echo "$wrong"; exit 1; }
echo "===== all passed"; exit 0
