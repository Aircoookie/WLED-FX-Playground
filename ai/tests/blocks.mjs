// The code blocks of the documentation as complete effect files. Used by reference.test.mjs and cli/tests/native.mjs.
export const META = 'static const char _data_FX_MODE_TEST[] PROGMEM = "Reference test@!,!;!,!,!;!;12v";';
export const blocksOf = text => [...text.matchAll(/```cpp\n([\s\S]*?)```/g)].map(m => m[1]);

/** Code from the inside of an effect: "// struct ..." comments show what stands before the function. */
export function wholeFile(block) {
	if (/void mode_/.test(block)) return block;
	const before = [...block.matchAll(/\/\/ (struct .*?};)/g)].map(m => m[1]).join('\n');
	return `${before}\nvoid mode_test() {\n${block}\n}\n${META}\n`;
}
