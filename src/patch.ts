/** A method as found on Obsidian's objects, called with whatever `this` and arguments it's given. */
export interface Method {
	call(thisArg: unknown, ...args: unknown[]): unknown;
}

/** Replaces a method on one object, returning a function that puts it back if it's still ours. */
export function patch(target: Record<string, unknown>, name: string, make: (original: Method) => unknown): () => void {
	const original = target[name];
	if (typeof original !== "function") return () => {};
	const own = Object.prototype.hasOwnProperty.call(target, name);
	const replacement = make(original as Method);
	target[name] = replacement;
	return () => {
		if (target[name] !== replacement) return;
		if (own) target[name] = original;
		else delete target[name];
	};
}
