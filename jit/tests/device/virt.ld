/* memory of QEMU's machine "virt", used together with app.elf.ld of the Espressif toolchain (which wants the UART symbols, they are not used) */
CPU_FREQUENCY = 40000000;
UART0_CLKDIV_REG = 0; UART0_CLKDIV_VAL = 0; UART0_STATUS = 0; UART0_TX_ADDR = 0;
MEMORY { sram_seg (RWX) : org = 0x80000000, len = 0x4000000 }
REGION_ALIAS("iram_seg", sram_seg);
REGION_ALIAS("dram_seg", sram_seg);
