import type { TAbstractFile, TFile, TFolder } from "obsidian";
import { patch } from "./patch";

/** The parts of the file explorer's view used here. None are in Obsidian's public API. */
interface ExplorerView {
	requestSort?: () => void;
}

/**
 * Makes one file explorer sort bundles shown as single files among the files, rather than with
 * the folders at the top. Its getSortedFolderItems sorts a folder's children, folders first, then
 * looks up each one's row by path. So it's given a file-like stand-in for each such bundle, and
 * Obsidian's own sorting puts it in the right place for whichever sort order is chosen.
 */
export function patchExplorerSort(view: object, showsAsFile: (file: TAbstractFile) => file is TFolder): () => void {
	const restore = patch(view as Record<string, unknown>, "getSortedFolderItems", (original) => function (this: unknown, folder: TFolder): unknown {
		if (!folder.children.some(showsAsFile)) return original.call(this, folder);
		const children = folder.children.map((child) => showsAsFile(child) ? standInFor(child) : child);
		return original.call(this, Object.create(folder, { children: { value: children } }));
	});
	resortExplorer(view);
	return () => {
		restore();
		resortExplorer(view);
	};
}

/** Sorts a file explorer again, after what counts as a file changes. */
export function resortExplorer(view: object): void {
	const explorer = view as ExplorerView;
	if (typeof explorer.requestSort === "function") explorer.requestSort();
}

/** A file with the bundle's path and name, and the dates of the note inside it. */
function standInFor(folder: TFolder): TFile {
	const files = folder.children.filter((child): child is TFile => "stat" in child);
	const note = files.find((file) => file.name.toLowerCase() === "text.md")
		?? files.find((file) => file.name.toLowerCase().startsWith("text."));
	const dot = folder.name.lastIndexOf(".");
	// Defined rather than assigned, so a read-only property on Obsidian's class can't throw here.
	return Object.create(note ? Object.getPrototypeOf(note) as object : null, {
		vault: { value: folder.vault },
		parent: { value: folder.parent },
		path: { value: folder.path },
		name: { value: folder.name },
		basename: { value: folder.name.slice(0, dot) },
		extension: { value: folder.name.slice(dot + 1) },
		stat: { value: note?.stat ?? { ctime: 0, mtime: 0, size: 0 } },
	}) as TFile;
}
