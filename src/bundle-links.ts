import { debounce, TFile, TFolder, type App, type TAbstractFile } from "obsidian";
import { bundleLinkFromNoteLink, bundleLinkpath, pickBundlePath } from "./bundle-linkpath";
import { listBundleFolders } from "./vault-store";

/**
 * Lets notes link to a TextBundle as [[Trip notes.textbundle]] instead of to the text.md inside
 * it. Obsidian only links to files, so this changes four of its functions, none of them meant
 * for plugins to replace:
 *
 * - metadataCache.getLinkpathDest: a link naming a bundle goes to its text.md. Clicking, hover
 *   previews, embeds, backlinks, the graph and rename updates all find link targets through it.
 * - metadataCache.fileToLinktext: links Obsidian writes to a bundle's text.md name the bundle.
 * - fileManager.generateMarkdownLink: Markdown-style links get the bundle's name as their text,
 *   instead of "text".
 * - metadataCache.getLinkSuggestions: the [[ suggestions list a bundle by its name.
 *
 * Each is checked before it's changed, and put back on unload. Without the plugin, these links
 * show as links to a note that doesn't exist.
 */
export function patchBundleLinks(app: App): () => void {
	const cache = app.metadataCache as unknown as Record<string, unknown>;
	const files = app.fileManager as unknown as Record<string, unknown>;
	const restores = [
		patch(cache, "getLinkpathDest", (original) => function (this: unknown, linkpath: string, sourcePath: string): TFile[] {
			const found = original.call(this, linkpath, sourcePath) as TFile[];
			if (found.length > 0 || !bundleLinkpath(linkpath)) return found;
			const note = bundleNoteForLink(app, linkpath, sourcePath);
			return note ? [note] : found;
		}),
		patch(cache, "fileToLinktext", (original) => function (this: unknown, file: TFile, sourcePath: string, omitMdExtension?: boolean): string {
			const noteLink = original.call(this, file, sourcePath, omitMdExtension) as string;
			const folder = bundleOfMainNote(file);
			if (!folder) return noteLink;
			const shortest = (readConfig(app, "newLinkFormat") ?? "shortest") === "shortest";
			const candidates = shortest ? [folder.name, folder.path] : [bundleLinkFromNoteLink(noteLink)];
			for (const candidate of candidates) {
				if (candidate && app.metadataCache.getFirstLinkpathDest(candidate, sourcePath)?.path === file.path) return candidate;
			}
			return noteLink;
		}),
		patch(files, "generateMarkdownLink", (original) => function (this: unknown, file: TFile, sourcePath: string, subpath?: string, alias?: string): string {
			const folder = bundleOfMainNote(file);
			if (folder && alias === undefined && readConfig(app, "useMarkdownLinks") === true) alias = bundleName(folder);
			return original.call(this, file, sourcePath, subpath, alias) as string;
		}),
		patch(cache, "getLinkSuggestions", (original) => function (this: unknown): LinkSuggestion[] {
			const suggestions = original.call(this) as LinkSuggestion[];
			if (!Array.isArray(suggestions)) return suggestions;
			return suggestions.map((entry) => {
				const folder = entry?.file && !entry.alias ? bundleOfMainNote(entry.file) : null;
				if (!folder || !entry.file) return entry;
				// The suggester shows the path and uses the file's basename as a link's text, so
				// give it the bundle's path and a stand-in for text.md named after the bundle.
				const stand: TFile = Object.create(entry.file, { basename: { value: bundleName(folder) } });
				return { ...entry, file: stand, path: folder.path };
			});
		}),
	];
	reresolve(app, (targets) => Object.keys(targets).some((target) => bundleLinkpath(target) !== null), "unresolved");
	return () => {
		for (const restore of restores.reverse()) restore();
		reresolve(app, (targets) => Object.keys(targets).some((target) => isMainNotePath(app, target)), "resolved");
	};
}

/** Re-reads links to bundles when bundles appear or are renamed, since Obsidian doesn't know to. */
export function watchBundleLinks(app: App, register: (ref: ReturnType<App["vault"]["on"]>) => void): void {
	const refresh = debounce(() => {
		reresolve(app, (targets) => Object.keys(targets).some((target) => bundleLinkpath(target) !== null), "unresolved");
	}, 500, true);
	const changed = (file: TAbstractFile): void => {
		if (file instanceof TFolder ? bundleLinkpath(file.path) : file instanceof TFile && bundleOfMainNote(file)) refresh();
	};
	register(app.vault.on("create", changed));
	register(app.vault.on("rename", changed));
}

interface LinkSuggestion {
	file: TFile | null;
	path: string;
	alias?: string;
}

function bundleNoteForLink(app: App, linkpath: string, sourcePath: string): TFile | null {
	const folders = listBundleFolders(app);
	const picked = pickBundlePath(linkpath, sourcePath, folders.map((folder) => folder.path));
	const folder = folders.find((candidate) => candidate.path === picked);
	return folder ? mainNoteOf(folder) : null;
}

function mainNoteOf(folder: TFolder): TFile | null {
	const note = folder.children.find((child) => child instanceof TFile && child.name.toLowerCase() === "text.md");
	return note instanceof TFile ? note : null;
}

/** The bundle whose main note (text.md) this is, if it is one. */
function bundleOfMainNote(file: unknown): TFolder | null {
	if (!(file instanceof TFile) || file.name.toLowerCase() !== "text.md") return null;
	const parent = file.parent;
	return parent && !parent.isRoot() && bundleLinkpath(parent.name) ? parent : null;
}

function isMainNotePath(app: App, path: string): boolean {
	return bundleOfMainNote(app.vault.getAbstractFileByPath(path)) !== null;
}

function bundleName(folder: TFolder): string {
	return folder.name.replace(/\.textbundle$/i, "");
}

function readConfig(app: App, key: string): unknown {
	const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
	try {
		return typeof vault.getConfig === "function" ? vault.getConfig(key) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Has Obsidian re-read the links of notes whose resolved or unresolved links pass the test, so
 * backlinks, the graph and link styling catch up. Uses metadataCache.resolveLinks, which isn't
 * public; without it, they catch up as notes change.
 */
function reresolve(app: App, test: (targets: Record<string, number>) => boolean, which: "resolved" | "unresolved"): void {
	const cache = app.metadataCache as unknown as { resolveLinks?: (path: string) => void };
	if (typeof cache.resolveLinks !== "function") return;
	const links = which === "resolved" ? app.metadataCache.resolvedLinks : app.metadataCache.unresolvedLinks;
	let changed = false;
	for (const [source, targets] of Object.entries(links)) {
		if (!test(targets)) continue;
		try {
			cache.resolveLinks.call(app.metadataCache, source);
		} catch {
			continue;
		}
		const file = app.vault.getAbstractFileByPath(source);
		if (file instanceof TFile) app.metadataCache.trigger("resolve", file);
		changed = true;
	}
	if (changed) app.metadataCache.trigger("resolved");
}

/** A method as found on Obsidian's objects, called with whatever `this` and arguments it's given. */
interface Method {
	call(thisArg: unknown, ...args: unknown[]): unknown;
}

/** Replaces a method on one object, returning a function that puts it back if it's still ours. */
function patch(target: Record<string, unknown>, name: string, make: (original: Method) => unknown): () => void {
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
