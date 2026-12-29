// Text from devices, effect files and compiler messages may be written by strangers. Everything that is printed or given to a
// model goes through here: no characters that control the terminal or that nobody can see, and a limited length.

export const MAX_SOURCE = 100000;           // characters, as in the compiler. The longest effect of WLED has 6,600
export const MAX_NAME = 100, MAX_MESSAGE = 300;

// control characters, invisible ones, marks for the direction of writing, line separators, variation selectors
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]+/gu;

/** One line of limited length. Anything but text and numbers becomes an empty line. */
export function clean(text, length = 200) {
	const line = (typeof text === 'number' ? String(text) : typeof text === 'string' ? text : '').slice(0, 4 * length).replace(HIDDEN, ' ').replace(/ {2,}/g, ' ').trim();
	return line.length > length ? line.slice(0, length - 1) + '\u2026' : line;
}

/** Source code: keeps lines and tabs, makes hidden characters visible. */
export const cleanSource = text => text.replace(/\r\n?/g, '\n').replace(HIDDEN, found => found.replace(/[^\n\t]+/gu, '\uFFFD'));

/** JSON in which hidden characters are escaped, so that nothing is lost and nothing reaches the terminal. */
export const jsonText = value => JSON.stringify(value).replace(HIDDEN, found => Array.from({ length: found.length }, (_, i) => `\\u${found.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));

/** Text for a model: the beginning, and a note about what is missing. */
export const shorten = (text, length, hint = '') => text.length <= length ? text : `${text.slice(0, length)}\n[cut here: ${length} of ${text.length} characters${hint}]`;

export const number = value => Number.isFinite(value) ? value : 0;
