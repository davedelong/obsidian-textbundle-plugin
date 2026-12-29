import assert from "node:assert/strict";
import { test } from "node:test";
import type { TAbstractFile, TFolder } from "obsidian";
import { patchExplorerSort } from "../src/explorer-sort";

class Folder {
	parent = null;
	vault = null;
	constructor(readonly path: string, readonly children: unknown[] = []) {}
	get name(): string { return this.path; }
}

class File {
	readonly basename: string;
	readonly stat: { mtime: number };
	constructor(readonly path: string, mtime: number) {
		this.basename = path.replace(/\.[^.]+$/, "");
		this.stat = { mtime };
	}
	get name(): string { return this.path; }
}

/** Sorts the way Obsidian 1.16's file explorer does. */
class Explorer {
	sortOrder = "alphabetical";
	sorts = 0;
	constructor(readonly fileItems: Record<string, string>) {}
	requestSort(): void { this.sorts++; }
	getSortedFolderItems(folder: Folder): string[] {
		const children = folder.children.slice() as Array<File | Folder>;
		children.sort((a, b) => {
			if (a instanceof Folder || b instanceof Folder) {
				if (!(b instanceof Folder)) return -1;
				if (!(a instanceof Folder)) return 1;
				return a.name.localeCompare(b.name);
			}
			return this.sortOrder === "alphabetical" ? a.basename.localeCompare(b.basename) : b.stat.mtime - a.stat.mtime;
		});
		return children.map((child) => this.fileItems[child.path]).filter((item): item is string => item !== undefined);
	}
}

test("sorts bundles shown as files among the files", () => {
	const root = new Folder("/", [
		new File("Cherry.md", 1),
		new Folder("Banana.textbundle", [new File("info.json", 9), new File("text.md", 2)]),
		new Folder("Zoo"),
		new Folder("Date.textbundle", [new File("text.md", 5)]),
		new Folder("Empty.textbundle"),
		new File("Apple.md", 3),
	]);
	const rows = Object.fromEntries(root.children.map((child) => [(child as File).path, (child as File).path]));
	const explorer = new Explorer(rows);
	const order = (): string[] => explorer.getSortedFolderItems(root).map((path) => path.replace(/\..*/, ""));
	const asFolders = new Set<string>();
	const before = order();
	assert.deepEqual(before, ["Banana", "Date", "Empty", "Zoo", "Apple", "Cherry"]);

	const restore = patchExplorerSort(explorer, (file: TAbstractFile): file is TFolder =>
		file.path.endsWith(".textbundle") && !asFolders.has(file.path));
	assert.equal(explorer.sorts, 1);
	assert.deepEqual(order(), ["Zoo", "Apple", "Banana", "Cherry", "Date", "Empty"]);
	explorer.sortOrder = "byModifiedTime";
	assert.deepEqual(order(), ["Zoo", "Date", "Apple", "Banana", "Cherry", "Empty"]);

	asFolders.add("Date.textbundle");
	explorer.sortOrder = "alphabetical";
	assert.deepEqual(order(), ["Date", "Zoo", "Apple", "Banana", "Cherry", "Empty"]);

	restore();
	assert.equal(explorer.sorts, 2);
	assert.deepEqual(order(), before);
});
