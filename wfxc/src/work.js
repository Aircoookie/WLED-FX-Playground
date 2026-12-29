// Every text must be translated in limited time and memory, also one that was made to overload the compiler: nested templates,
// lambda functions, lists and macros can multiply the work in many ways. All of them evaluate expressions and create values,
// so it is counted there, and in the loops whose length grows faster than the program.
import { Stop } from './diag.js';

export class WorkLimit extends Stop {}

const UNITS = 220000;              // the largest effect of WLED needs 26000, 40 of them in one text 187000
let left = UNITS;
export const startWork = () => { left = UNITS; };
export const work = (units = 1) => { left -= units; if (left < 0) throw new WorkLimit(); };
export const workDone = () => UNITS - left;
