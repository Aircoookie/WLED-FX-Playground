// sim_boot.S - start code, exceptions and timer interrupt for QEMU's machine "sim" (the C library brings the window vectors)

  .section .boottramp,"ax"
  .align 4
  .global _boot
_boot:
  j 1f
  .align 4
.Lentry: .word _start
1: l32r a0, .Lentry
  jx a0

// ---------- exceptions ----------
  .section .UserExceptionVector.text,"ax"
  j userException

  .data
  .align 4
excSave:   .word 0, 0                                        // address to continue at, a3
  .global excInfo
excInfo:   .word 0, 0, 0                                     // cause, pc, address

  .text
  .align 4
  .literal_position
userException:
  wsr.excsave1 a2
  movi a2, excSave
  s32i a3, a2, 4
  rsr.exccause a3
  bnei a3, 1, 1f
  rsr.epc1 a3                                                // SYSCALL: setjmp() and longjmp() want all register windows on the stack
  addi a3, a3, 3
  s32i a3, a2, 0
  movi a3, spillWindows
  j 2f
1: movi a2, excInfo                                          // everything else is reported and ends the program
  s32i a3, a2, 0
  rsr.epc1 a3
  s32i a3, a2, 4
  rsr.excvaddr a3
  s32i a3, a2, 8
  movi a3, reportException
2: wsr.epc1 a3
  movi a2, excSave
  l32i a3, a2, 4
  rsr.excsave1 a2
  rfe
  .align 4
reportException:
  call8 platformException

// Continues in the context of the interrupted function, uses only a12..a15. Same method as spill_registers_kernel of Linux (64 registers)
  .align 4
spillWindows:
  call12 1f
  j 2f
  retw
  .align 4
1: _entry a1, 48
  addi a12, a0, 3
  _entry a1, 48
  mov a12, a0
  _entry a1, 48
  mov a12, a0
  _entry a1, 16
  mov a12, a12
  retw
2: movi a12, excSave
  l32i a12, a12, 0
  jx a12

// ---------- time limit: timer 1, interrupt 15, level 3 ----------
// Counts down, then writes the prepared jump words over the loop headers. Assembler code, because C functions would need the window handling
  .section .Level3InterruptVector.text,"ax"
  j timerInterrupt

  .data
  .align 4
timerSave: .word 0, 0, 0, 0

  .text
  .align 4
  .literal_position
timerInterrupt:
  wsr.excsave3 a2
  movi a2, timerSave
  s32i a3, a2, 0
  s32i a4, a2, 4
  s32i a5, a2, 8
  s32i a6, a2, 12
  rsr.ccompare1 a3                                           // next tick, this also clears the interrupt
  movi a4, timerPeriod
  l32i a4, a4, 0
3: add a3, a3, a4
  wsr.ccompare1 a3
  esync
  rsr.ccount a5                                              // already over, because the PC was busy with something else: take the tick after it,
  sub a5, a3, a5                                             // otherwise the next interrupt comes after 2^32 clock cycles
  bltz a5, 3b
  movi a3, watchTicks
  l32i a4, a3, 0
  beqz a4, 2f
  addi a4, a4, -1
  s32i a4, a3, 0
  bnez a4, 2f
  movi a3, watchPatches
  movi a4, watchCount
  l32i a4, a4, 0
1: beqz a4, 2f
  l32i a5, a3, 0
  l32i a6, a3, 4
  s32i a6, a5, 0
  addi a3, a3, 8
  addi a4, a4, -1
  j 1b
2: memw
  isync
  l32i a3, a2, 0
  l32i a4, a2, 4
  l32i a5, a2, 8
  l32i a6, a2, 12
  rsr.excsave3 a2
  rfi 3
