// Errors that are meant for the user. Everything else is a fault of the tool.

export const EXIT = { ok: 0, effect: 1, usage: 2, device: 3, decision: 4, internal: 5 };

/** kind: 'usage' (wrong arguments), 'effect' (does not work), 'device' (not reachable, locked, refuses), 'decision' (a person has to agree first) */
export class UserError extends Error {
	constructor(kind, message, details) {
		super(message);
		this.kind = kind;
		this.details = details;
	}
}
export const fail = (kind, message, details) => { throw new UserError(kind, message, details); };
