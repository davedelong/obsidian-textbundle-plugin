import { ItemView, TFile, TFolder, type App, type TAbstractFile } from "obsidian";

/*
 * Helpers for treating .textbundle folders as single files in the file explorer.
 * They read parts of Obsidian that aren't in its public API (the drag manager and the
 * explorer's focused item), so every access is guarded and falls back to doing nothing.
 */

interface Draggable {
	type: string;
	file?: TAbstractFile;
	files?: TAbstractFile[];
}

interface DragManager {
	draggable: Draggable | null;
	updateHover?: (element: HTMLElement | null, className: string) => void;
	setAction?: (text: string | null) => void;
}

const HOVER_CLASS = "is-being-dragged-over";

export function isBundleFolder(file: TAbstractFile | null): file is TFolder {
	return file instanceof TFolder && !file.isRoot() && file.name.toLowerCase().endsWith(".textbundle");
}

/** The bundle folder row in the file explorer that an event happened on, if any. */
export function bundleRowAt(app: App, target: EventTarget | null): { folder: TFolder; row: HTMLElement } | null {
	// On iPhone the sidebar is a separate web view with its own Element class, so instanceof would
	// wrongly fail here; check for the method instead.
	const element = target as Partial<Element> | null;
	if (typeof element?.closest !== "function") return null;
	const row = element.closest<HTMLElement>(".nav-folder-title");
	if (!row) return null;
	if (!row.closest('.workspace-leaf-content[data-type="file-explorer"]')) return null;
	const path = row.dataset.path;
	if (!path || !path.toLowerCase().endsWith(".textbundle")) return null;
	const folder = app.vault.getAbstractFileByPath(path);
	return isBundleFolder(folder) ? { folder, row } : null;
}

function dragManager(app: App): DragManager | null {
	const manager = (app as unknown as { dragManager?: DragManager }).dragManager;
	return manager && typeof manager === "object" ? manager : null;
}

/**
 * What an Obsidian drag (from the file explorer, a link, or a tab) is carrying.
 * Returns null when the drag didn't start inside Obsidian.
 */
export function draggedVaultItems(app: App): TAbstractFile[] | null {
	const draggable = dragManager(app)?.draggable;
	if (!draggable) return null;
	if (Array.isArray(draggable.files)) return draggable.files;
	if (draggable.file) return [draggable.file];
	return [];
}

export function showDropHover(app: App, row: HTMLElement | null, action: string | null): void {
	const manager = dragManager(app);
	try {
		manager?.updateHover?.(row, row ? HOVER_CLASS : "");
		manager?.setAction?.(action);
	} catch {
		// Only cosmetic; ignore changes in Obsidian's internals.
	}
}

/** The bundle folder selected with the keyboard in the active file explorer, if any. */
export function focusedExplorerBundle(app: App): TFolder | null {
	const view = app.workspace.getActiveViewOfType(ItemView);
	if (!view || view.getViewType() !== "file-explorer") return null;
	const tree = (view as unknown as { tree?: { focusedItem?: { file?: TAbstractFile } | null } }).tree;
	const file = tree?.focusedItem?.file ?? null;
	return isBundleFolder(file) ? file : null;
}

/** Vault files that can go into a bundle's assets: files, not notes or folders. */
export function assetCandidates(items: TAbstractFile[], folder: TFolder): TFile[] | null {
	const files: TFile[] = [];
	for (const item of items) {
		if (!(item instanceof TFile)) return null;
		if (item.extension.toLowerCase() === "md") return null;
		if (item.path.toLowerCase().startsWith(`${folder.path.toLowerCase()}/`)) continue;
		files.push(item);
	}
	return files;
}

/** Reads the vault files Obsidian puts on the clipboard when files are copied or cut in the explorer. */
export function vaultFilesOnClipboard(app: App, data: DataTransfer | null): { files: TAbstractFile[] } | null {
	const raw = data?.getData("obsidian/files");
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as { paths?: unknown };
		if (!Array.isArray(parsed.paths)) return null;
		const files = parsed.paths
			.filter((path): path is string => typeof path === "string")
			.map((path) => app.vault.getAbstractFileByPath(path))
			.filter((file): file is TAbstractFile => file !== null);
		return { files };
	} catch {
		return null;
	}
}

const EXTENSION_CLASS = "textbundle-ext";
const SINGLE_CLASS = "textbundle-single";
const BUNDLE_ROW_SELECTOR = '.nav-folder-title[data-path$=".textbundle" i]';
const PACK_TAG_SELECTOR = '.nav-file-title[data-path$=".textpack" i] .nav-file-tag';
/** Marks the type tags this plugin adds or relabels. Obsidian's .nav-file-tag styles them. */
const TAG_CLASS = "textbundle-tag";
const BUNDLE_TAG = "tb";
const PACK_TAG = "tp";

export interface BundleRowLook {
	/** Show the bundle as one item instead of a folder. */
	single: boolean;
	/** Hide ".textbundle" in its name. */
	hideExtension: boolean;
}

/**
 * Splits "Note.textbundle" into "Note" and a span holding ".textbundle", which CSS hides.
 * The title's text stays the full folder name, so renaming still sees it.
 */
function splitTitle(element: HTMLElement): void {
	const name = element.textContent ?? "";
	const match = /\.textbundle$/i.exec(name);
	if (!match || match.index === 0) return;
	const stem = name.slice(0, match.index);
	const [first, second, extra] = Array.from(element.childNodes);
	const alreadySplit = !extra
		&& first?.nodeType === Node.TEXT_NODE && first.textContent === stem
		&& second === element.querySelector(`:scope > .${EXTENSION_CLASS}`) && second?.textContent === match[0];
	if (alreadySplit) return;
	element.empty();
	element.appendText(stem);
	element.createSpan({ cls: EXTENSION_CLASS, text: match[0] });
}

function joinTitle(element: HTMLElement): void {
	if (element.querySelector(`.${EXTENSION_CLASS}`)) element.setText(element.textContent ?? "");
}

/**
 * Marks each .textbundle row in the file explorers it's given as a single file or a folder,
 * and splits its title, keeping that up to date as Obsidian redraws the rows.
 */
export class BundleRowDecorator {
	private readonly observers = new Map<HTMLElement, MutationObserver>();

	constructor(private readonly lookFor: (path: string) => BundleRowLook) {}

	watch(container: HTMLElement): void {
		if (this.observers.has(container)) return;
		const observer = new MutationObserver(() => this.scan(container));
		observer.observe(container, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
			attributeFilter: ["data-path", "contenteditable"],
		});
		this.observers.set(container, observer);
		this.scan(container);
	}

	/** Applies the current look to every watched explorer, after a setting changes. */
	refresh(): void {
		for (const container of [...this.observers.keys()]) this.scan(container);
	}

	/** Stops watching and puts every row back the way Obsidian drew it. */
	stop(): void {
		for (const [container, observer] of this.observers) {
			observer.disconnect();
			container.querySelectorAll<HTMLElement>(`.${SINGLE_CLASS}`).forEach((row) => row.removeClass(SINGLE_CLASS));
			container.querySelectorAll(`.${EXTENSION_CLASS}`).forEach((span) => {
				const title = span.parentElement;
				if (title && !title.isContentEditable) joinTitle(title);
			});
			container.querySelectorAll(`.nav-folder-title .${TAG_CLASS}`).forEach((tag) => tag.remove());
			container.querySelectorAll<HTMLElement>(`${PACK_TAG_SELECTOR}.${TAG_CLASS}`).forEach((tag) => {
				const path = tag.closest<HTMLElement>(".nav-file-title")?.dataset.path ?? "";
				tag.removeClass(TAG_CLASS);
				tag.setText(path.slice(path.lastIndexOf(".") + 1));
			});
		}
		this.observers.clear();
	}

	private scan(container: HTMLElement): void {
		if (!container.isConnected) {
			this.observers.get(container)?.disconnect();
			this.observers.delete(container);
			return;
		}
		container.querySelectorAll<HTMLElement>(BUNDLE_ROW_SELECTOR).forEach((row) => {
			const path = row.dataset.path;
			if (!path) return;
			const look = this.lookFor(path);
			row.toggleClass(SINGLE_CLASS, look.single);
			setBundleTag(row, look.single);
			const title = row.querySelector<HTMLElement>(".nav-folder-title-content");
			if (!title || title.isContentEditable) return;
			if (look.single && look.hideExtension) splitTitle(title);
			else joinTitle(title);
		});
		// Obsidian labels a .textpack file "TEXTPACK"; shorten it to "TP".
		container.querySelectorAll<HTMLElement>(PACK_TAG_SELECTOR).forEach((tag) => {
			if (tag.textContent !== PACK_TAG) tag.setText(PACK_TAG);
			tag.addClass(TAG_CLASS);
		});
	}
}

/** Gives a bundle shown as a single file a "TB" tag, like the type tag Obsidian gives other files. */
function setBundleTag(row: HTMLElement, show: boolean): void {
	const tag = row.querySelector(`:scope > .${TAG_CLASS}`);
	if (show && !tag) row.createDiv({ cls: ["nav-file-tag", TAG_CLASS], text: BUNDLE_TAG });
	else if (!show && tag) tag.remove();
}
