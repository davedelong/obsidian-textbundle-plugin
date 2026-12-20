export function joinPath(...parts: string[]): string {
	const segments: string[] = [];
	for (const part of parts) {
		for (const segment of part.split("/")) {
			if (segment === "" || segment === ".") continue;
			if (segment === "..") {
				segments.pop();
				continue;
			}
			segments.push(segment);
		}
	}
	return segments.join("/");
}

export function parentPath(path: string): string {
	const slash = path.lastIndexOf("/");
	if (slash === -1) return "";
	return path.slice(0, slash);
}

export function baseName(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash === -1 ? path : path.slice(slash + 1);
}

export function stemName(filename: string): string {
	const base = baseName(filename);
	const dot = base.lastIndexOf(".");
	if (dot <= 0) return base;
	return base.slice(0, dot);
}

export function extensionOf(filename: string): string | null {
	const base = baseName(filename);
	const dot = base.lastIndexOf(".");
	if (dot <= 0 || dot === base.length - 1) return null;
	return base.slice(dot + 1);
}

export function sanitizeSegment(name: string): string {
	const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
	return cleaned.length > 0 ? cleaned : "file";
}

export function safeRelative(path: string): string {
	const segments = path.split("/").filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");
	return segments.map((segment) => sanitizeSegment(segment)).join("/");
}

/** Case-insensitive unique file name. `used` stores lowercase names and is updated. */
export function uniqueName(name: string, used: Set<string>): string {
	const cleaned = sanitizeSegment(name);
	if (!used.has(cleaned.toLowerCase())) {
		used.add(cleaned.toLowerCase());
		return cleaned;
	}
	const ext = extensionOf(cleaned);
	const stem = ext ? cleaned.slice(0, cleaned.length - ext.length - 1) : cleaned;
	const suffix = ext ? `.${ext}` : "";
	let n = 2;
	let candidate = `${stem} ${n}${suffix}`;
	while (used.has(candidate.toLowerCase())) {
		n++;
		candidate = `${stem} ${n}${suffix}`;
	}
	used.add(candidate.toLowerCase());
	return candidate;
}

export function withNumericSuffix(path: string, n: number): string {
	const slash = path.lastIndexOf("/");
	const dir = slash === -1 ? "" : path.slice(0, slash);
	const file = slash === -1 ? path : path.slice(slash + 1);
	const ext = extensionOf(file);
	const stem = ext ? file.slice(0, file.length - ext.length - 1) : file;
	const suffix = ext ? `.${ext}` : "";
	const next = `${stem} ${n}${suffix}`;
	return dir ? `${dir}/${next}` : next;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function encodeUtf8(text: string): Uint8Array {
	return new TextEncoder().encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
	return new TextDecoder("utf-8").decode(bytes);
}

export function stripBom(text: string): string {
	if (text.charCodeAt(0) === 0xfeff) return text.slice(1);
	return text;
}

export function safeDecode(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

export function relativePath(parent: string, full: string): string {
	if (!parent) return full;
	const prefix = parent.endsWith("/") ? parent : `${parent}/`;
	if (!full.startsWith(prefix)) {
		throw new Error(`Path ${full} is outside ${parent}.`);
	}
	return full.slice(prefix.length);
}

export function isExternalTarget(target: string): boolean {
	if (target.startsWith("//")) return true;
	return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target);
}

export function isDisplaySize(alias: string): boolean {
	return /^\d+(x\d+)?$/.test(alias.trim());
}

export function obsidianSourceURL(vaultName: string, filePath: string): string {
	return `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(filePath)}`;
}
