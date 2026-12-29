ENTRY(_start)
SECTIONS {
  . = 0x80000000;
  .text : { *(.text._start) *(.text .text.*) }
  .rodata : { *(.rodata .rodata.* .srodata .srodata.*) }
  .init_array : { __init_array_start = .; KEEP(*(SORT_BY_INIT_PRIORITY(.init_array.*))) KEEP(*(.init_array .ctors)) __init_array_end = .; }
  .data : { *(.data .data.*) __global_pointer$ = . + 0x800; *(.sdata .sdata.*) }
  __bss_start = .;
  .bss : { *(.sbss .sbss.*) *(.bss .bss.* COMMON) }
  . = ALIGN(16); _end = .;
  /DISCARD/ : { *(.comment) *(.riscv.attributes) *(.eh_frame*) *(.note*) }
}
