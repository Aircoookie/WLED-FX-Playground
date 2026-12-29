// platform.h - the little that the test programs need from an emulated machine
#pragma once
#include <stdint.h>
struct WfxModule;
extern WfxModule* platformModule;                           // the module that is running, provided by the program
void platformInit();
bool platformRead(void* to, uint32_t bytes);                // next bytes of the input file, false at its end
uint32_t platformInstructions();                            // counter of executed instructions if QEMU runs with -icount, otherwise the emulated clock
bool platformCounts();                                      // does it count instructions?
bool platformWatch(bool on);                                // starts or stops the time limit; result of stop: did it call platformTimeout()?
bool platformTimedOut();                                    // has the time limit ended?
void platformTimeout();                                     // provided by the program, called from the timer interrupt
