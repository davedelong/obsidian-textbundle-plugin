import { joinPath, parentPath } from "./paths";

const EXTENSION = ".textbundle";

/**
 * The bundle a link names, if it names one: "Trip notes.textbundle", a path ending in one, or
 * either with a trailing slash. Returns the path without the slash, or null for other links.
 */
export function bundleLinkpath(linkpath: string): string | null {
	const trimmed = linkpath.trim().replace(/\/+$/, "");
	const name = trimmed.slice(trimmed.lastIndexOf("/") + 1);
	if (name.length <= EXTENSION.length || !name.toLowerCase().endsWith(EXTENSION)) return null;
	return trimmed;
}

/**
 * Picks which of the vault's bundles a link means, the way Obsidian matches note links: a
 * relative link ("./", "../") is read from the linking note's folder; otherwise any bundle whose
 * path is, or ends with, the link matches, preferring one in the linking note's folder, then the
 * shortest path.
 */
export function pickBundlePath(linkpath: string, sourcePath: string, bundlePaths: string[]): string | null {
	const target = bundleLinkpath(linkpath);
	if (!target) return null;
	const sourceFolder = parentPath(sourcePath);
	const byLower = new Map(bundlePaths.map((path) => [path.toLowerCase(), path]));
	if (target.startsWith("./") || target.startsWith("../")) {
		return byLower.get(joinPath(sourceFolder, target).toLowerCase()) ?? null;
	}
	const wanted = joinPath(target).toLowerCase();
	const matches = bundlePaths.filter((path) => {
		const lower = path.toLowerCase();
		return lower === wanted || lower.endsWith(`/${wanted}`);
	});
	if (matches.length === 0) return null;
	const nearby = byLower.get(joinPath(sourceFolder, target).toLowerCase());
	if (nearby && matches.includes(nearby)) return nearby;
	return [...matches].sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? null;
}

/**
 * Turns the link Obsidian would write for a bundle's text.md into one for the bundle, by
 * dropping the trailing "text" or "text.md": "Trips/Trip notes.textbundle/text" becomes
 * "Trips/Trip notes.textbundle". Returns null if the link doesn't end that way.
 */
export function bundleLinkFromNoteLink(noteLink: string): string | null {
	const match = /^(.*\.textbundle)\/text(\.md)?$/i.exec(noteLink);
	return match?.[1] ?? null;
}
