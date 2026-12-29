#!/bin/bash
# run.sh chip...: flash and RAM that custom effects need in WLED (chips: esp32 esp32s2 esp32s3 esp32c3 esp32c6)
# Links the objects of an existing WLED build (folder WLED_BUILD, same WLED version as the prototype, link time optimization) once more:
#   same      unchanged, should give nearly the size of the original
#   none      with the small changes of the prototype in WLED itself
#   stub      with the usermod device/custom_fx, but stub.cpp instead of an engine
#   compiler, interpreter   with one of the engines
D=$(cd "$(dirname "$0")" && pwd); J=$(cd "$D/../.." && pwd); FX=$J/../device/custom_fx
W=${WLED:?name the wled00 folder of WLED with the pull request of the prototype}/..; OLD=${WLED_BUILD:?name the .pio folder of a finished build of the same version}; PIO=~/.platformio/packages; F=$PIO/framework-arduinoespressif32
limit() { while [ "$(jobs -rp | wc -l)" -ge 4 ]; do wait -n; done; }
one() {
  chip=$1; mem=dio_qspi; R=$PIO/toolchain-riscv32-esp; X=$R/bin/riscv32-esp-elf
  case $chip in esp32*c*) ;; *) R=$PIO/toolchain-xtensa-esp-elf; X=$R/bin/xtensa-$chip-elf;; esac
  case $chip in esp32) env=esp32dev;; esp32s2) env=lolin_s2_mini;; esp32s3) env=esp32s3dev_16MB_opi_hub75; mem=qio_opi_80m;; esp32c3) env=c3_base;; esp32c6) env=c6_base;; *) echo "no build for $chip"; return 1;; esac
  B=$OLD/build/$env; P=$F/tools/esp32-arduino-libs/$chip; o=$J/tmp/wled/$chip; S=$o/src; mkdir -p "$S"
  cp "$FX"/{custom_fx.cpp,wfx_host.cpp,wfx_host.h,wfx_vm.cpp,wfx_vm.h} "$J"/src/* "$D/stub.cpp" "$S/"           # one folder, like in WLED
  specs="s#-specs=[^ \"]*picolibc\.specs#-specs=$(find $R -name picolibc.specs | head -1)#g"
  sed -E "$specs; s/-flto=auto//g; s/\$/ -flto/" $P/flags/cpp_flags > "$o/flags"; sed -E "$specs; s/-flto(=auto)?( |$)/ /g" $P/flags/ld_flags > "$o/ldflags"
  sed "s#-T sections.ld#-T $B/dynarray_sections.ld#" $P/flags/ld_scripts > "$o/scripts"
  inc=("-I$S" "-I$F/cores/esp32" "-I$F/variants/$chip" "-I$W/wled00"); for d in $F/libraries/*/src $W/lib/*; do inc+=("-I$d"); done
  for d in "$OLD/libdeps/$env"/*; do if [ -d "$d/src" ]; then inc+=("-I$d/src"); else inc+=("-I$d"); fi; done
  defs=(-DARDUINO=10812 -DESP32 -DARDUINO_ARCH_ESP32 -DCORE_DEBUG_LEVEL=0 -DWLED_WATCHDOG_TIMEOUT=0 -DWLED_USE_SHARED_RMT -DWLED_ENABLE_DMX_INPUT -DESP32_ARDUINO_NO_RGB_BUILTIN
        -D_IR_ENABLE_DEFAULT_=false -D__unreachable=__builtin_unreachable '-DARDUINO_BOARD="test"' '-DARDUINO_VARIANT="test"')
  cc() { limit; mkdir -p "$o/$1"; $X-g++ "@$o/flags" @$P/flags/defines -iprefix $P/include/ @$P/flags/includes -I$P/$mem/include "${inc[@]}" -Os -w "${defs[@]}" "$3" -c "$2" -o "$o/$1/$(basename "$2").o" || echo "FAILED $2"; }
  cc core "$W/wled00/wled_effect.cpp" -DWFX_COMPILE_RISCV & cc stub "$S/stub.cpp" -DWFX_COMPILE_RISCV &
  for f in custom_fx wfx_host; do cc user "$S/$f.cpp" -DWFX_COMPILE_RISCV & cc userVm "$S/$f.cpp" -DWFX_COMPILER=0 & done; cc vm "$S/wfx_vm.cpp" -DWFX_COMPILER=0 & wait
  for f in "$J"/src/*.cpp; do f=$S/$(basename "$f"); limit; cc jit "$f" -DWFX_COMPILE_RISCV & limit; cc vm "$f" -DWFX_COMPILER=0 & done; wait
  count() { $X-size -A "$2" | awk -v v="$1" -v c=$chip '$1 ~ /^\.(iram0|dram0|flash|rtc)/ && $1 !~ /dummy|noload|heap/ {if ($1 ~ /bss/) b += $2; else n += $2; if ($1 ~ /iram/) i += $2} END {printf "%-8s %-12s flash %d (IRAM %d), RAM set to zero %d\n", c, v, n, i, b}'; }
  link() {                                                   # link name objects...
    objects=(); libs=("$B/libFrameworkArduino.a"); while read -r f; do [ "$1" != same ] && [[ $f == */src/wled_effect.cpp.o ]] || objects+=("$f"); done < <(find "$B/src" -name '*.o')
    for d in "$B"/lib???; do a=$(ls "$d"/*.a 2> /dev/null); if [ -n "$a" ]; then libs+=("$a"); else while read -r f; do objects+=("$f"); done < <(find "$d" -name '*.o'); fi; done
    $X-g++ -flto=4 -Os "@$o/ldflags" -L$P/lib -L$P/ld -L$P/$mem "@$o/scripts" "${objects[@]}" "${@:2}" -Wl,--start-group "${libs[@]}" @$P/flags/ld_libs -Wl,--end-group -o "$o/$1.elf" > "$o/$1.log" 2>&1 ||
      { echo "$1: link failed"; grep -E "undefined|rror|overflow" "$o/$1.log" | cut -c1-200 | head -4; return; }
    count "$1" "$o/$1.elf"; rm -f "$o/$1.elf"
  }
  count original "$B/firmware.elf"; link same; link none "$o"/core/*.o; link stub "$o"/{core,user,stub}/*.o; link compiler "$o"/{core,user,jit}/*.o; link interpreter "$o"/{core,userVm,vm}/*.o
}
for c in "$@"; do one $c; done
