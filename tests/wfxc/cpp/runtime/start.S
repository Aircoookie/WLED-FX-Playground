  .section .text._start,"ax"
  .global _start
_start:
  .option push
  .option norelax
  la gp, __global_pointer$
  .option pop
  la sp, stackTop
  la t0, trap
  csrw mtvec, t0
  li a0, 0x6000
  csrs mstatus, a0
  la a0, __bss_start
  la a1, _end
2: bgeu a0, a1, 3f
  sw zero, 0(a0)
  addi a0, a0, 4
  j 2b
3: la s0, __init_array_start
  la s1, __init_array_end
4: bgeu s0, s1, 5f
  lw t0, 0(s0)
  jalr t0
  addi s0, s0, 4
  j 4b
5: call main
6: j 6b
# the three instructions that QEMU recognises as a call of the host
  .balign 16
semihosting:
  .option push
  .option norvc
  slli x0, x0, 0x1f
  ebreak
  srai x0, x0, 7
  .option pop
  ret
  .balign 16
trap:
  la sp, stackTop
  call trapped
  .global sysWrite
sysWrite:
  add t0, a0, a1
  sb zero, 0(t0)
  addi sp, sp, -16
  sw ra, 12(sp)
  mv a1, a0
  li a0, 4
  call semihosting
  lw ra, 12(sp)
  addi sp, sp, 16
  ret
  .global sysExit
sysExit:
  li a0, 0x18
  li a1, 0x20026
  call semihosting
  j sysExit
  .bss
  .balign 16
  .space 262144
stackTop:
