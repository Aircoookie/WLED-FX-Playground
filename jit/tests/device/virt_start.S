  .section .text._start,"ax"
  .global _start
_start:
  .option push
  .option norelax
  la gp, __global_pointer$
  .option pop
  la sp, __stack
  csrr a0, mhartid
1: bnez a0, 1b
  li a0, 0x6000            # mstatus.FS: floating point unit on (ignored if there is none)
  csrs mstatus, a0
  la a0, __bss_start
  la a1, _end
2: bgeu a0, a1, 3f
  sw zero, 0(a0)
  addi a0, a0, 4
  j 2b
3: call __libc_init_array
  li a0, 0
  li a1, 0
  call main
  call exit
4: j 4b
