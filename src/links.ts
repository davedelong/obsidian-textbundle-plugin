import { isDisplaySize, isExternalTarget, safeDecode } from "./paths";

export interface MarkdownReference {
	start: number;
	end: number;
	embed: boolean;
	target: string;
	alias: string | null;
	/** Wikilink or markdown subpath, including the leading `#`. */
	subpath: string | null;
	kind: "wikilink" | "markdown" | "html";
}

interface Range {
	start: number;
	end: number;
}

export function listReferences(markdown: string): MarkdownReference[] {
	const skipped = skippedRanges(markdown);
	const refs: MarkdownReference[] = [];
	const sorted = [...skipped].sort((a, b) => a.start - b.start);
	let index = 0;
	let rangeIndex = 0;
	while (index < markdown.length) {
		while (rangeIndex < sorted.length && sorted[rangeIndex]!.end <= index) rangeIndex++;
		const range = sorted[rangeIndex];
		if (range && index >= range.start && index < range.end) {
			index = range.end;
			continue;
		}
		const limit = range && range.start > index ? range.start : markdown.length;
		if (markdown.startsWith("![[", index) && isEscaped(markdown, index)) {
			const close = markdown.indexOf("]]", index);
			if (close !== -1 && close + 2 <= limit) {
				index = close + 2;
				continue;
			}
		}
		const ref = parseReference(markdown, index, limit);
		if (ref) {
			refs.push(ref);
			index = ref.end;
			continue;
		}
		index++;
	}
	return refs;
}

export function replaceSpans(markdown: string, spans: { start: number; end: number; text: string }[]): string {
	const ordered = [...spans].sort((a, b) => b.start - a.start);
	let out = markdown;
	for (const span of ordered) {
		out = out.slice(0, span.start) + span.text + out.slice(span.end);
	}
	return out;
}

/** Asset path relative to `assets/` when `target` points inside a TextBundle assets folder. */
export function assetKey(target: string): string | null {
	const decoded = safeDecode(target.trim()).replace(/\\/g, "/").replace(/^\.\//, "");
	const parts = decoded.split("/").filter((part) => part.length > 0 && part !== ".");
	if (parts.some((part) => part === "..")) return null;
	if ((parts[0] ?? "").toLowerCase() !== "assets" || parts.length < 2) return null;
	return parts.slice(1).join("/");
}

export function formatAssetLink(filename: string, alias: string | null, embed: boolean): string {
	const path = `assets/${filename.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;
	const alt = alias && !isDisplaySize(alias) ? escapeMarkdownText(alias) : "";
	if (embed) return `![${alt}](${path})`;
	const label = alt.length > 0 ? alt : escapeMarkdownText(filename.split("/").pop() ?? filename);
	return `[${label}](${path})`;
}

function parseReference(markdown: string, index: number, limit: number): MarkdownReference | null {
	if (markdown.startsWith("![[", index) || markdown.startsWith("[[", index)) {
		return parseWikilink(markdown, index, limit);
	}
	if (markdown.startsWith("![", index) || markdown[index] === "[") {
		return parseMarkdownLink(markdown, index, limit);
	}
	if (markdown.slice(index, index + 4).toLowerCase() === "<img") {
		return parseHtmlImage(markdown, index, limit);
	}
	return null;
}

function parseWikilink(markdown: string, index: number, limit: number): MarkdownReference | null {
	const embed = markdown.startsWith("![[", index);
	if (isEscaped(markdown, index)) return null;
	const open = embed ? index + 3 : index + 2;
	const close = markdown.indexOf("]]", open);
	if (close === -1 || close + 2 > limit) return null;
	const inner = markdown.slice(open, close);
	if (inner.includes("\n")) return null;
	const split = splitWikilink(inner);
	if (!split.target) return null;
	return {
		start: index,
		end: close + 2,
		embed,
		target: split.target,
		alias: split.alias,
		subpath: split.subpath,
		kind: "wikilink",
	};
}

function splitWikilink(inner: string): { target: string; alias: string | null; subpath: string | null } {
	const aliasAt = indexUnescaped(inner, "|");
	const link = aliasAt === -1 ? inner : inner.slice(0, aliasAt);
	const aliasRaw = aliasAt === -1 ? "" : inner.slice(aliasAt + 1).trim();
	const hash = indexUnescaped(link, "#");
	const target = (hash === -1 ? link : link.slice(0, hash)).trim();
	const subpath = hash === -1 ? null : link.slice(hash);
	return { target, alias: aliasRaw.length > 0 ? aliasRaw : null, subpath };
}

function parseMarkdownLink(markdown: string, index: number, limit: number): MarkdownReference | null {
	let embed = false;
	if (markdown[index] === "!") {
		if (isEscaped(markdown, index) || markdown[index + 1] !== "[") return null;
		embed = true;
	} else if (markdown[index] !== "[" || isEscaped(markdown, index)) {
		return null;
	}
	const label = parseLabel(markdown, embed ? index + 1 : index, limit);
	if (!label || label.end >= limit || markdown[label.end] !== "(") return null;
	const dest = parseDestination(markdown, label.end, limit);
	if (!dest || dest.dest.length === 0) return null;
	const split = splitDestination(dest.dest);
	if (!split.target) return null;
	return {
		start: index,
		end: dest.end,
		embed,
		target: split.target,
		alias: label.label.trim() || null,
		subpath: split.subpath,
		kind: "markdown",
	};
}

function splitDestination(dest: string): { target: string; subpath: string | null } {
	if (isExternalTarget(dest)) return { target: dest, subpath: null };
	const hash = indexUnescaped(dest, "#");
	if (hash <= 0) return { target: dest, subpath: null };
	return { target: dest.slice(0, hash), subpath: dest.slice(hash) };
}

function parseLabel(markdown: string, index: number, limit: number): { label: string; end: number } | null {
	if (markdown[index] !== "[") return null;
	let depth = 1;
	let label = "";
	let cursor = index + 1;
	while (cursor < limit && cursor < markdown.length) {
		const char = markdown[cursor];
		if (char === undefined) return null;
		if (char === "\\") {
			const next = markdown[cursor + 1];
			if (next !== undefined) label += next;
			cursor += 2;
			continue;
		}
		if (char === "[") depth++;
		if (char === "]") {
			depth--;
			if (depth === 0) return { label, end: cursor + 1 };
		}
		if (char === "\n" || depth > 3) return null;
		label += char;
		cursor++;
	}
	return null;
}

function parseDestination(markdown: string, index: number, limit: number): { dest: string; end: number } | null {
	if (markdown[index] !== "(") return null;
	let cursor = index + 1;
	while (cursor < limit && (markdown[cursor] === " " || markdown[cursor] === "\n")) cursor++;
	let dest = "";
	if (markdown[cursor] === "<") {
		cursor++;
		const start = cursor;
		while (cursor < limit && markdown[cursor] !== ">" && markdown[cursor] !== "\n") cursor++;
		if (markdown[cursor] !== ">") return null;
		dest = markdown.slice(start, cursor);
		cursor++;
	} else {
		const start = cursor;
		let depth = 0;
		while (cursor < limit) {
			const char = markdown[cursor];
			if (char === undefined) return null;
			if (char === "\\") {
				cursor += 2;
				continue;
			}
			if (char === "(") depth++;
			if (char === ")" && depth === 0) break;
			if ((char === " " || char === "\n") && depth === 0) break;
			if (char === ")") depth--;
			cursor++;
		}
		dest = markdown.slice(start, cursor).replace(/\\(.)/g, "$1");
	}
	while (cursor < limit && markdown[cursor] !== ")" && markdown[cursor] !== "\n") cursor++;
	if (markdown[cursor] !== ")") return null;
	return { dest: dest.trim(), end: cursor + 1 };
}

function parseHtmlImage(markdown: string, index: number, limit: number): MarkdownReference | null {
	if (markdown.slice(index, index + 4).toLowerCase() !== "<img") return null;
	const next = markdown[index + 4];
	if (next !== " " && next !== "\n" && next !== "\t" && next !== "/" && next !== ">") return null;
	const close = markdown.indexOf(">", index);
	if (close === -1 || close >= limit) return null;
	const tag = markdown.slice(index, close + 1);
	const src = readAttribute(tag, "src");
	if (!src) return null;
	const split = splitDestination(src);
	if (!split.target) return null;
	return {
		start: index,
		end: close + 1,
		embed: true,
		target: split.target,
		alias: readAttribute(tag, "alt"),
		subpath: split.subpath,
		kind: "html",
	};
}

function readAttribute(tag: string, name: string): string | null {
	const lower = tag.toLowerCase();
	const key = name.toLowerCase();
	let search = 0;
	while (search < lower.length) {
		const found = lower.indexOf(key, search);
		if (found === -1) return null;
		const before = found === 0 ? " " : (lower[found - 1] ?? " ");
		if (!/\s/.test(before) && before !== "<") {
			search = found + key.length;
			continue;
		}
		let cursor = found + key.length;
		while (cursor < tag.length && /\s/.test(tag[cursor] ?? "")) cursor++;
		if (tag[cursor] !== "=") {
			search = found + key.length;
			continue;
		}
		cursor++;
		while (cursor < tag.length && /\s/.test(tag[cursor] ?? "")) cursor++;
		const quote = tag[cursor];
		if (quote === '"' || quote === "'") {
			const end = tag.indexOf(quote, cursor + 1);
			if (end === -1) return null;
			return tag.slice(cursor + 1, end);
		}
		const start = cursor;
		while (cursor < tag.length && !/\s/.test(tag[cursor] ?? "") && tag[cursor] !== ">") cursor++;
		const value = tag.slice(start, cursor);
		return value.length > 0 ? value : null;
	}
	return null;
}

function skippedRanges(markdown: string): Range[] {
	const ranges: Range[] = [];
	const frontmatter = frontmatterEnd(markdown);
	if (frontmatter > 0) ranges.push({ start: 0, end: frontmatter });
	addFences(markdown, frontmatter, ranges);
	addCommentsAndInlineCode(markdown, ranges);
	return ranges;
}

function frontmatterEnd(markdown: string): number {
	let contentStart = 0;
	if (markdown.startsWith("---\r\n")) contentStart = 5;
	else if (markdown.startsWith("---\n")) contentStart = 4;
	else return 0;
	let lineStart = contentStart;
	while (lineStart <= markdown.length) {
		const next = markdown.indexOf("\n", lineStart);
		const lineEnd = next === -1 ? markdown.length : next;
		const line = markdown.slice(lineStart, lineEnd).replace(/\r$/, "");
		if (line === "---") return next === -1 ? markdown.length : next + 1;
		if (next === -1) break;
		lineStart = next + 1;
	}
	return 0;
}

function addFences(markdown: string, from: number, ranges: Range[]): void {
	let index = from;
	while (index < markdown.length) {
		const lineStart = index;
		const newline = markdown.indexOf("\n", index);
		const lineEnd = newline === -1 ? markdown.length : newline;
		const line = markdown.slice(lineStart, lineEnd).replace(/\r$/, "");
		const fence = fenceMarker(line);
		if (!fence) {
			index = lineEnd < markdown.length ? lineEnd + 1 : markdown.length;
			continue;
		}
		let cursor = lineEnd < markdown.length ? lineEnd + 1 : markdown.length;
		let closeEnd = -1;
		while (cursor < markdown.length) {
			const closeLineStart = cursor;
			const closeNewline = markdown.indexOf("\n", cursor);
			const closeLineEnd = closeNewline === -1 ? markdown.length : closeNewline;
			const closeLine = markdown.slice(closeLineStart, closeLineEnd).replace(/\r$/, "");
			if (isClosingFence(closeLine, fence)) {
				closeEnd = closeLineEnd < markdown.length ? closeLineEnd + 1 : markdown.length;
				break;
			}
			if (closeNewline === -1) break;
			cursor = closeNewline + 1;
		}
		if (closeEnd === -1) {
			ranges.push({ start: lineStart, end: markdown.length });
			return;
		}
		ranges.push({ start: lineStart, end: closeEnd });
		index = closeEnd;
	}
}

function fenceMarker(line: string): { char: string; length: number } | null {
	let indent = 0;
	while (indent < line.length && indent < 3 && line[indent] === " ") indent++;
	const marker = line[indent];
	if (marker !== "`" && marker !== "~") return null;
	let length = 0;
	while (line[indent + length] === marker) length++;
	if (length < 3) return null;
	if (marker === "`" && line.slice(indent + length).includes("`")) return null;
	return { char: marker, length };
}

function isClosingFence(line: string, fence: { char: string; length: number }): boolean {
	const trimmed = line.trim();
	if (!trimmed.startsWith(fence.char)) return false;
	let length = 0;
	while (trimmed[length] === fence.char) length++;
	if (length < fence.length) return false;
	return trimmed.slice(length).trim().length === 0;
}

function addCommentsAndInlineCode(markdown: string, ranges: Range[]): void {
	const blocked = [...ranges].sort((a, b) => a.start - b.start);
	let index = 0;
	let block = 0;
	while (index < markdown.length) {
		while (block < blocked.length && blocked[block]!.end <= index) block++;
		const current = blocked[block];
		if (current && index >= current.start && index < current.end) {
			index = current.end;
			continue;
		}
		const limit = current && current.start > index ? current.start : markdown.length;
		if (markdown.startsWith("<!--", index)) {
			const endRel = markdown.indexOf("-->", index + 4);
			const end = endRel === -1 || endRel + 3 > limit ? limit : endRel + 3;
			ranges.push({ start: index, end });
			index = end;
			continue;
		}
		if (markdown[index] === "`") {
			const end = closeInlineCode(markdown, index, limit);
			if (end !== null) {
				ranges.push({ start: index, end });
				index = end;
				continue;
			}
		}
		index++;
	}
}

function closeInlineCode(markdown: string, index: number, limit: number): number | null {
	let length = 0;
	while (index + length < limit && markdown[index + length] === "`") length++;
	if (length === 0) return null;
	const token = "`".repeat(length);
	let cursor = index + length;
	while (cursor < limit) {
		const found = markdown.indexOf(token, cursor);
		if (found === -1 || found + length > limit) return null;
		if (markdown[found + length] === "`") {
			cursor = found + length;
			continue;
		}
		return found + length;
	}
	return null;
}

function indexUnescaped(value: string, char: string): number {
	for (let index = 0; index < value.length; index++) {
		if (value[index] === "\\") {
			index++;
			continue;
		}
		if (value[index] === char) return index;
	}
	return -1;
}

function isEscaped(value: string, index: number): boolean {
	let count = 0;
	for (let cursor = index - 1; cursor >= 0 && value[cursor] === "\\"; cursor--) count++;
	return count % 2 === 1;
}

function escapeMarkdownText(text: string): string {
	return text.replace(/[\\[\]]/g, "\\$&");
}
