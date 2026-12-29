#!/bin/bash
# run.sh chip...: builds main.cpp against the prebuilt ESP-IDF libraries of the Arduino framework and runs it in QEMU
#   chips: esp32 esp32s3 esp32c3 esp32c5 esp32c6 esp32p4, esp32s2 is only built (there is no emulator for it)
# SIZES=1 run.sh chip...: only prints how much flash and RAM the compiler and its run time part need (own folder, keeps the image of the test)
# Method and workarounds: research note 06-exec-memory.md
D=$(cd "$(dirname "$0")" && pwd); J=$(cd "$D/../.." && pwd); PIO=~/.platformio/packages
LIBS=$PIO/framework-arduinoespressif32/tools/esp32-arduino-libs; [ -d $LIBS ] || LIBS=$PIO/framework-arduinoespressif32-libs   # Tasmota or pioarduino packages
QEMU=${WFX_QEMU:?name the folder with qemu-xtensa and qemu-riscv32 (releases of https://github.com/espressif/qemu)}; ESPTOOL=~/.platformio/penv/bin/esptool
one() {
  chip=$1; P=$LIBS/$chip; o=$J/tmp/idf/${SIZES:+sizes_}$chip; rm -rf "$o"; mkdir -p "$o"; mem=$P/qio_qspi; boot=0x0; wrap=
  case $chip in
    esp32|esp32s2|esp32s3) R=$PIO/toolchain-xtensa-esp-elf; X=$R/bin/xtensa-$chip-elf; Q=$QEMU/qemu-xtensa/qemu/bin/qemu-system-xtensa;;
    *) R=$PIO/toolchain-riscv32-esp; X=$R/bin/riscv32-esp-elf; Q=$QEMU/qemu-riscv32/qemu/bin/qemu-system-riscv32;;
  esac
  [ $chip = esp32 ] && boot=0x1000; [ $chip = esp32c5 -o $chip = esp32p4 ] && boot=0x2000
  if [ $chip = esp32s3 ]; then                               # the emulated cache controller never reports the end of this ROM function
    mem=$P/qio_qspi_80m; [ -d $mem ] || mem=$(ls -d $P/qio_qspi* | head -1); wrap="-Wl,--wrap=Cache_Occupy_Addr"
    echo 'extern "C" int __wrap_Cache_Occupy_Addr(unsigned, unsigned) { return 0; }' > "$o/stub.cpp"
  fi
  specs=$(find $R -name picolibc.specs | head -1)
  sed -E "s#-specs=[^ \"]*picolibc\.specs#-specs=$specs#g; s/-flto=auto//g" $P/flags/cpp_flags > "$o/flags"
  sed -E "s#-specs=[^ \"]*picolibc\.specs#-specs=$specs#g; s/-u _Z5setupv//; s/-u _Z4loopv//; s/-u __wrap_esp_log_writev?//g; s/-Wl,--wrap=esp_log_writev?( |$)/ /g; s/-u__wrap__ZSt17__throw_bad_allocv//; s/-flto=auto//g" $P/flags/ld_flags > "$o/ldflags"
  node "$J/tests/makebatch.mjs" "$o/effects.bin" --wasm "$J"/tests/bench/wasm/{fire2012,hiphotic,julia,life,metaballs,rainbow}.wasm > /dev/null
  node "$J/tests/attack.mjs" "$o/attack.bin" $(seq 0 32) $(seq 36 45) $(seq 48 66) > /dev/null   # without the slow host function; two of them have more than 150 KB
  node -e 'const fs=require("fs"),a=process.argv;fs.writeFileSync(a[1],a.slice(2).map(x=>{const[n,c,f]=x.split(":"),b=fs.readFileSync(f);return `extern const unsigned char ${n}[]; extern const unsigned ${c}; const unsigned char ${n}[] = {${[...b].join()}}; const unsigned ${c} = ${b.length};\n`}).join(""))' "$o/data.cpp" effectModules:effectBytes:"$o/effects.bin" attackModules:attackBytes:"$o/attack.bin"
  cc="$X-g++ @$o/flags @$P/flags/defines -iprefix $P/include/ @$P/flags/includes -I$mem/include -Os -std=gnu++17 -DWFX_NATIVE -DWFX_COMPILE_RISCV -Wno-sign-compare -w"
  pids=(); for f in "$J"/src/*.cpp "$J"/tests/bench/kernels/*.cpp "$J/tests/bench/host.cpp" "$J/tests/bench/bench.cpp" "$D/main.cpp" "$o"/*.cpp; do
    def=; [ "$(basename "$f")" = bench.cpp ] && def=-Dmain=benchMain
    $cc $def -c "$f" -o "$o/$(basename "$f").o" & pids+=($!); [ ${#pids[@]} -ge 4 ] && { wait "${pids[0]}" || return 1; pids=("${pids[@]:1}"); }
  done; for p in "${pids[@]}"; do wait "$p" || return 1; done
  link() {                                                  # link name objects...
    $X-g++ "@$o/ldflags" -L$P/lib -L$P/ld -L$mem @$P/flags/ld_scripts "${@:2}" $wrap -Wl,--start-group @$P/flags/ld_libs -Wl,--end-group -Wl,-Map="$o/$1.map" -o "$o/$1.elf" > "$o/$1.log" 2>&1 ||
      { grep -E "undefined|rror" "$o/$1.log" | head; return 1; }
  }
  link app "$o"/*.o || return 1
  if [ -n "$SIZES" ]; then                                   # flash cost: link again without the compiler
    mkdir "$o/none"; $cc -c "$D/none.cpp" -o "$o/none/none.o" && link none $(ls "$o"/*.o | grep -v /wfx_) "$o/none/none.o" || return 1
    echo "== $chip"; python3 "$D/sizes.py" $X "$o"; return
  fi
  [ $chip = esp32s2 ] && { echo "== $chip"; echo "built and linked, not run"; return; }
  bl=$P/bin/bootloader_dio_80m.elf; [ -f $bl ] || bl=$P/bin/bootloader_qio_80m.elf
  image() { $ESPTOOL --chip $chip elf2image --flash_mode dio --flash_freq 80m --flash_size 4MB -o "$1" "$2"; }           # spelling that esptool 4 and 5 understand
  printf 'nvs,data,nvs,0x9000,0x5000,\notadata,data,ota,0xe000,0x2000,\napp0,app,ota_0,0x10000,0x180000,\n' > "$o/part.csv"
  { python3 $PIO/framework-arduinoespressif32/tools/gen_esp32part.py -q "$o/part.csv" "$o/part.bin" && image "$o/boot.bin" $bl && image "$o/app.bin" "$o/app.elf" &&
    python3 -c 'import sys
flash = bytearray(b"\xff" * 0x400000)
for at, name in zip(sys.argv[2::2], sys.argv[3::2]): data = open(name, "rb").read(); flash[int(at, 0):int(at, 0) + len(data)] = data
open(sys.argv[1], "wb").write(flash)' "$o/flash.bin" $boot "$o/boot.bin" 0x8000 "$o/part.bin" 0x10000 "$o/app.bin"; } > "$o/esptool.log" 2>&1 || { tail -5 "$o/esptool.log"; return 1; }
  timeout ${SECONDS_LIMIT:-50} $Q -M $chip -nographic -no-reboot -drive file="$o/flash.bin",if=mtd,format=raw $QOPT < /dev/null > "$o/run.log" 2>&1 &
  qemu=$!; for i in $(seq 200); do sleep 0.25; kill -0 $qemu 2> /dev/null || break; grep -q -E "^DONE|Rebooting|abort\(\)" "$o/run.log" && { sleep 0.3; kill $qemu; break; }; done; wait $qemu 2> /dev/null
  echo "== $chip"; grep -a -v -E "^(ets|rst|SPIW|mode|load|entry|clock|clk_drv|Adding|Not init|configsip|I \(|ESP-ROM|Build:|SHA|boot:|qemu-system.*signal 15|$)" "$o/run.log" | tail -40
}
for c in "$@"; do one $c; done
