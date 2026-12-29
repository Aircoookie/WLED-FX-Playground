// Colors for one line of C++. The only state that crosses lines is "inside a block comment".
export const KEYWORDS = new Set(('alignas auto bool break case char class const constexpr continue default delete do double else enum extern false float for goto if inline int long '
	+ 'mutable namespace new nullptr operator private protected public register reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this true '
	+ 'typedef typename union unsigned using virtual void volatile while').split(' '));
export const TYPES = new Set('uint8_t uint16_t uint32_t int8_t int16_t int32_t size_t byte uint_fast8_t uint_fast16_t int_fast16_t CRGB CRGBW CHSV CHSV32 CRGBPalette16 um_data_t'.split(' '));

const TOKEN = /\/\/.*|\/\*.*?(?:\*\/|$)|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|0[xX][\da-fA-F']+\w*|\.?\d[\d.']*(?:[eE][-+]?\d+)?\w*|[A-Za-z_]\w*|\s+|./gu;

// Returns { tokens: [[text, class]], state } with state 1 if a block comment stays open.
// Classes: c comment, s string, n number, k keyword, t type, a API name, p preprocessor, '' anything else
// isApi(name, isMember): is it a name of WLED's effect API? isMember: it stands behind "." or "->"
export function tokenize(line, state, isApi = () => false) {
	const tokens = [];
	let rest = line;
	if (state) {
		const end = line.indexOf('*/');
		if (end < 0) return { tokens: line ? [[line, 'c']] : [], state: 1 };
		tokens.push([line.slice(0, end + 2), 'c']);
		rest = line.slice(end + 2);
		state = 0;
	}
	const isDirective = /^\s*#/.test(rest);
	let first = true, before = '';
	for (const [text] of rest.matchAll(TOKEN)) {
		let kind = '';
		const c = text[0];
		if (text.startsWith('//')) kind = 'c';
		else if (text.startsWith('/*')) { kind = 'c'; if (text.length < 4 || !text.endsWith('*/')) state = 1; }
		else if (c === '"' || c === "'") kind = 's';
		else if (/\d/.test(c) || (c === '.' && text.length > 1)) kind = 'n';
		else if (/[A-Za-z_]/.test(c)) {
			if (isDirective && first) { kind = 'p'; first = false; }   // include, define, if ...
			else kind = KEYWORDS.has(text) ? 'k' : TYPES.has(text) ? 't' : isApi(text, before.endsWith('.') || before.endsWith('->')) ? 'a' : '';
		} else if (c === '#' && isDirective) kind = 'p';
		if (kind || text.trim()) before = before.slice(-1) + text;
		const last = tokens[tokens.length - 1];
		if (last && last[1] === kind) last[0] += text;   // fewer DOM nodes
		else tokens.push([text, kind]);
	}
	return { tokens, state };
}
