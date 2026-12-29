#!/bin/bash
# run.sh target program.elf directory [seconds]: runs a program in QEMU, the directory holds its input files
target=$1; elf=$(realpath "$2"); cd "$3" || exit 1; limit=${4:-55}
Q=${WFX_QEMU:?name the folder with qemu-xtensa and qemu-riscv32 (releases of https://github.com/espressif/qemu)}
case $target in
  c3) timeout $limit $Q/qemu-riscv32/qemu/bin/qemu-system-riscv32 -M esp32c3 -nographic -no-reboot -semihosting -monitor none -serial none $QOPT -kernel "$elf" 2>&1 | grep -v -E "^Not init|^Loading|^Adding";;
  p4) timeout $limit $Q/qemu-riscv32/qemu/bin/qemu-system-riscv32 -M virt -m 256 -bios none -cpu rv32,d=off,f=on,h=off,zfa=off,zawrs=off,s=off,u=off -nographic -semihosting -monitor none -serial none $QOPT -kernel "$elf" 2>&1;;
  s2|s3) timeout $limit $Q/qemu-xtensa/qemu/bin/qemu-system-xtensa -M sim -cpu esp32s3 -nographic -semihosting -monitor none -serial none $QOPT -device loader,file=batch.bin,addr=0x3F980000,force-raw=on -kernel "$elf" 2>&1;;
esac
echo "exit ${PIPESTATUS[0]}"
