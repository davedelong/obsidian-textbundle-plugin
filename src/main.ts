import { type EditorPosition, Keymap, MarkdownView, Menu, MenuItem, Notice, Platform, Plugin, TFile, TFolder, type Editor, type MarkdownFileInfo, type PaneType, type TAbstractFile } from "obsidian";
import { assetCandidates, BundleRowDecorator, bundleRowAt, isBundleFolder, draggedVaultItems, focusedExplorerBundle, showDropHover, vaultFilesOnClipboard } from "./explorer";
import { addAsAttachments, copyVaultFilesToAssets, embedAssetsInNote, filesFromTransfer, insertionPoint, pasteIntoBundle, replaceMarkerWithAssets, saveFilesToAssets } from "./paste";
import { askToConvert } from "./convert-prompt";
import { patchBundleLinks, watchBundleLinks } from "./bundle-links";
import { patchExplorerSort, resortExplorer } from "./explorer-sort";
import { bundleFromPickedFiles, pickFiles } from "./picker";
import { DEFAULT_SETTINGS, TextBundleSettingTab, type TextBundleSettings } from "./settings";
import { shareBytes } from "./share";
import { ChoiceModal, type VaultChoice } from "./suggest";
import {
	activeFolder,
	convertNoteToBundle,
	exportNote,
	importBundleAsNote,
	importTextBundleFolder,
	importTextPackFile,
	openBundleFolder,
	packTextBundle,
	textPackForShare,
	unpackTextPack,
	type ImportResult,
} from "./transfer";
import { bundleFolderOf, isBundleNote, listBundleFolders, listTextPacks } from "./vault-store";
import { guardTitleSave, patchDisplayText, patchFileNames, refreshBundleTitles } from "./titles";
import { TextPackView, VIEW_TYPE_TEXTPACK } from "./view";

export default class TextBundlePlugin extends Plugin {
	settings: TextBundleSettings = DEFAULT_SETTINGS;
	private restoreDisplayText: (() => void) | null = null;
	private restoreFileNames: (() => void) | null = null;
	private restoreBundleLinks: (() => void) | null = null;
	private readonly listeningExplorers = new WeakSet<HTMLElement>();
	/** The file explorers whose sorting is changed, with how to undo each. */
	private readonly sortedExplorers = new Map<object, () => void>();
	private readonly rows = new BundleRowDecorator((path) => ({
		single: this.showsAsFile(path),
		hideExtension: this.settings.hideBundleExtensions,
	}));

	async onload(): Promise<void> {
		await this.loadSettings();
		this.registerView(VIEW_TYPE_TEXTPACK, (leaf) => new TextPackView(leaf, {
			unpack: (file) => this.run(() => this.unpackAndOpen(file)),
			importAsNote: (file) => this.run(() => this.importPack(file)),
		}));
		this.registerExtensions(["textpack"], VIEW_TYPE_TEXTPACK);
		this.addSettingTab(new TextBundleSettingTab(this));
		this.addCommands();
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file, source) => this.addFileMenu(menu, file, source)));
		this.registerEvent(this.app.workspace.on("editor-paste", (event, editor, info) => this.onIncomingFiles(event, editor, info)));
		this.registerEvent(this.app.workspace.on("editor-drop", (event, editor, info) => this.onIncomingFiles(event, editor, info)));
		this.applyBundleDisplay();
		this.registerDomEvent(document, "paste", (event) => this.onExplorerPaste(event), { capture: true });
		this.restoreDisplayText = patchDisplayText();
		this.restoreFileNames = patchFileNames();
		this.restoreBundleLinks = patchBundleLinks(this.app);
		watchBundleLinks(this.app, (ref) => this.registerEvent(ref));
		this.registerDomEvent(document, "blur", (event) => guardTitleSave(this.app, event.target), { capture: true });
		this.registerDomEvent(document, "keydown", (event) => {
			if (event.key === "Enter" && !event.isComposing) guardTitleSave(this.app, event.target);
		}, { capture: true });
		this.registerEvent(this.app.workspace.on("file-open", () => {
			this.highlightActiveBundle();
			refreshBundleTitles(this.app);
		}));
		this.registerEvent(this.app.workspace.on("layout-change", () => {
			this.highlightActiveBundle();
			refreshBundleTitles(this.app);
			this.watchExplorers();
		}));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			if (file instanceof TFolder) void this.moveOverrides(oldPath, file.path);
			if (file instanceof TFile) this.onNoteRenamed(file, oldPath);
			// Obsidian resets titles to the file's name after a rename; show bundle names again.
			window.setTimeout(() => refreshBundleTitles(this.app), 0);
		}));
		this.registerEvent(this.app.vault.on("delete", (file) => {
			if (file instanceof TFolder) void this.moveOverrides(file.path, null);
		}));
		this.app.workspace.onLayoutReady(() => {
			this.applyBundleDisplay();
			refreshBundleTitles(this.app);
		});
	}

	onunload(): void {
		this.app.workspace.detachLeavesOfType(VIEW_TYPE_TEXTPACK);
		this.rows.stop();
		clearBundleHighlight(this.explorerContainers());
		for (const restore of this.sortedExplorers.values()) restore();
		this.sortedExplorers.clear();
		this.restoreDisplayText?.();
		this.restoreFileNames?.();
		this.restoreBundleLinks?.();
		refreshBundleTitles(this.app, false);
	}

	/** Shows .textbundle folders as single files or folders in the file explorer, following settings. */
	applyBundleDisplay(): void {
		this.watchExplorers();
		this.rows.refresh();
		for (const view of this.sortedExplorers.keys()) resortExplorer(view);
		this.highlightActiveBundle();
	}

	/** Whether a bundle shows as a single file: its own choice if it has one, else the setting. */
	showsAsFile(path: string): boolean {
		return this.settings.bundleOverrides[path] ?? this.settings.bundlesAsFiles;
	}

	private async setShowsAsFile(folder: TFolder, single: boolean): Promise<void> {
		if (single === this.settings.bundlesAsFiles) delete this.settings.bundleOverrides[folder.path];
		else this.settings.bundleOverrides[folder.path] = single;
		await this.saveSettings();
		this.applyBundleDisplay();
	}

	/** Keeps per-bundle choices with their bundles when a folder is renamed, moved or deleted. */
	private async moveOverrides(oldPath: string, newPath: string | null): Promise<void> {
		const overrides = this.settings.bundleOverrides;
		let changed = false;
		for (const path of Object.keys(overrides)) {
			if (path !== oldPath && !path.startsWith(`${oldPath}/`)) continue;
			const value = overrides[path];
			delete overrides[path];
			if (newPath !== null && value !== undefined) overrides[newPath + path.slice(oldPath.length)] = value;
			changed = true;
		}
		if (!changed) return;
		this.rows.refresh();
		await this.saveSettings();
	}

	/**
	 * A bundle's note must stay text.md, and the file explorer shows the bundle's name, so
	 * renaming the note (from its title or tab) renames the bundle instead.
	 */
	private onNoteRenamed(file: TFile, oldPath: string): void {
		const folder = file.parent;
		if (!folder || !isBundleFolder(folder) || file.extension.toLowerCase() !== "md") return;
		if (oldPath !== `${folder.path}/text.md`) return;
		if (file.name.toLowerCase() === "text.md") return;
		const newName = file.basename.trim();
		// Rename after Obsidian has finished this rename and updated links for it.
		window.setTimeout(() => {
			void this.run(async () => {
				await this.app.fileManager.renameFile(file, `${folder.path}/text.md`);
				if (!newName) return;
				const parent = folder.parent && !folder.parent.isRoot() ? `${folder.parent.path}/` : "";
				const target = `${parent}${newName}.textbundle`;
				if (target === folder.path) return;
				if (this.app.vault.getAbstractFileByPath(target)) {
					new Notice(`Couldn't rename the TextBundle: ${target} already exists.`);
					return;
				}
				await this.app.fileManager.renameFile(folder, target);
				refreshBundleTitles(this.app);
			});
		}, 0);
	}

	/**
	 * Listens on each file explorer rather than on the document: on iPhone, Obsidian moves the
	 * sidebar into its own web view, whose events never reach the main document. Listeners on the
	 * explorer move with it.
	 */
	private watchExplorers(): void {
		this.sortExplorers();
		for (const container of this.explorerContainers()) {
			this.rows.watch(container);
			if (this.listeningExplorers.has(container)) continue;
			this.listeningExplorers.add(container);
			this.registerDomEvent(container, "click", (event) => this.onExplorerClick(event), { capture: true });
			for (const type of ["dragenter", "dragover", "drop"] as const) {
				this.registerDomEvent(container, type, (event) => this.onExplorerDrag(event), { capture: true });
			}
		}
	}

	/** Sorts bundles shown as files among the files, in every open file explorer. */
	private sortExplorers(): void {
		const views = new Set<object>(this.app.workspace.getLeavesOfType("file-explorer").map((leaf) => leaf.view));
		for (const view of [...this.sortedExplorers.keys()]) {
			if (!views.has(view)) this.sortedExplorers.delete(view);
		}
		for (const view of views) {
			if (this.sortedExplorers.has(view)) continue;
			this.sortedExplorers.set(view, patchExplorerSort(view, (file): file is TFolder =>
				isBundleFolder(file) && this.showsAsFile(file.path)));
		}
	}

	private explorerContainers(): HTMLElement[] {
		return this.app.workspace.getLeavesOfType("file-explorer").map((leaf) => leaf.view.containerEl);
	}

	private onExplorerClick(event: MouseEvent): void {
		if (event.button !== 0) return;
		const hit = bundleRowAt(this.app, event.target);
		if (!hit || !this.showsAsFile(hit.folder.path)) return;
		// Leave clicks alone while the folder name is being edited.
		if (hit.row.querySelector('[contenteditable="true"]')) return;
		const { folder } = hit;
		event.preventDefault();
		event.stopImmediatePropagation();
		const newLeaf = Keymap.isModEvent(event);
		void this.run(async () => {
			await this.openBundle(folder, newLeaf);
			if (Platform.isMobile) this.app.workspace.leftSplit.collapse();
		});
	}

	/**
	 * Drops onto a bundle's row go into its assets folder. Preventing the default here also
	 * stops Obsidian's own folder drop, which would put files at the top of the bundle.
	 */
	private onExplorerDrag(event: DragEvent): void {
		const hit = bundleRowAt(this.app, event.target);
		if (!hit || !this.showsAsFile(hit.folder.path)) return;
		event.preventDefault();
		const { folder, row } = hit;
		const transfer = event.dataTransfer;
		const dragged = draggedVaultItems(this.app);
		const vaultFiles = dragged ? assetCandidates(dragged, folder) : null;
		const fromOutside = !dragged && !!transfer && Array.from(transfer.types).includes("Files");
		const accepted = fromOutside || (vaultFiles !== null && vaultFiles.length > 0);
		if (transfer) transfer.dropEffect = accepted ? "copy" : "none";

		if (event.type !== "drop") {
			if (accepted) showDropHover(this.app, row, `Add to ${folder.name} assets`);
			else showDropHover(this.app, null, dragged ? "Only attachments can go in a TextBundle" : null);
			return;
		}
		showDropHover(this.app, null, null);
		if (!accepted) return;
		// Read the dropped files now: the browser empties the transfer once this event ends.
		const files = fromOutside ? filesFromTransfer(transfer) : [];
		void this.run(async () => {
			const names = vaultFiles && !fromOutside
				? await copyVaultFilesToAssets(this.app, folder, vaultFiles)
				: await saveFilesToAssets(this.app, folder, files);
			await this.finishAddingAssets(folder, names);
		});
	}

	/** Pasting while a bundle is selected in the file explorer puts the files in its assets folder. */
	private onExplorerPaste(event: ClipboardEvent): void {
		if (event.defaultPrevented) return;
		const focused = document.activeElement;
		if (focused instanceof HTMLElement && (focused.isContentEditable || focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)) return;
		const folder = focusedExplorerBundle(this.app);
		if (!folder || !this.showsAsFile(folder.path)) return;
		const copied = vaultFilesOnClipboard(this.app, event.clipboardData);
		if (copied) {
			event.preventDefault();
			const vaultFiles = assetCandidates(copied.files, folder);
			if (!vaultFiles) {
				new Notice("Only attachments can go in a TextBundle, not notes or folders.");
				return;
			}
			void this.run(async () => this.finishAddingAssets(folder, await copyVaultFilesToAssets(this.app, folder, vaultFiles)));
			return;
		}
		const files = filesFromTransfer(event.clipboardData);
		if (files.length === 0) return;
		event.preventDefault();
		void this.run(async () => this.finishAddingAssets(folder, await saveFilesToAssets(this.app, folder, files)));
	}

	/** Embeds newly added assets at the end of the bundle's note and reports what was added. */
	private async finishAddingAssets(folder: TFolder, names: string[]): Promise<void> {
		if (names.length === 0) return;
		const opened = await openBundleFolder(this.app, folder);
		if (opened.renamedFrom) new Notice(`Renamed ${opened.renamedFrom} to text.md so Obsidian can edit it.`);
		await embedAssetsInNote(this.app, opened.file, names);
		const what = names.length === 1 ? names[0] : `${names.length} files`;
		new Notice(`Added ${what} to ${folder.name}.`);
	}

	private highlightActiveBundle(): void {
		const explorers = this.explorerContainers();
		clearBundleHighlight(explorers);
		const active = this.app.workspace.getActiveFile();
		if (!active || !isBundleNote(active) || !active.parent) return;
		const bundlePath = active.parent.path;
		for (const explorer of explorers) {
			explorer.querySelectorAll<HTMLElement>(".nav-folder-title[data-path]").forEach((element) => {
				if (element.dataset.path === bundlePath) element.addClass(ACTIVE_BUNDLE_CLASS);
			});
		}
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
		this.settings.bundleOverrides = { ...this.settings.bundleOverrides };
		if (!["ask", "always", "never"].includes(this.settings.convertOnAddFiles)) this.settings.convertOnAddFiles = "ask";
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private addCommands(): void {
		this.addCommand({
			id: "export-textbundle",
			name: "Export note as TextBundle",
			icon: "folder",
			checkCallback: (checking) => {
				const file = activeMarkdown(this.app);
				if (!file) return false;
				if (!checking) void this.run(() => this.exportActive(file, "textbundle"));
				return true;
			},
		});
		this.addCommand({
			id: "export-textpack",
			name: "Export note as TextPack",
			icon: "package",
			checkCallback: (checking) => {
				const file = activeMarkdown(this.app);
				if (!file) return false;
				if (!checking) void this.run(() => this.exportActive(file, "textpack"));
				return true;
			},
		});
		this.addCommand({
			id: "convert-to-textbundle",
			name: "Convert note to TextBundle",
			icon: "package-plus",
			checkCallback: (checking) => {
				const file = activeMarkdown(this.app);
				if (!file || isBundleNote(file)) return false;
				if (!checking) void this.run(() => this.convertNote(file));
				return true;
			},
		});
		this.addCommand({
			id: "share-textpack",
			name: "Share note as TextPack",
			icon: "share",
			checkCallback: (checking) => {
				const file = activeMarkdown(this.app);
				if (!file) return false;
				if (!checking) void this.run(() => this.shareActive(file));
				return true;
			},
		});
		this.addCommand({
			id: "open-textbundle",
			name: "Open TextBundle",
			icon: "folder-open",
			callback: () => {
				const folder = currentBundle(this.app);
				if (folder) {
					void this.run(() => this.openBundle(folder));
					return;
				}
				this.chooseFolders("Open a TextBundle", (chosen) => {
					void this.run(() => this.openBundle(chosen));
				});
			},
		});
		this.addCommand({
			id: "pack-textbundle",
			name: "Pack TextBundle",
			icon: "package",
			callback: () => {
				const folder = currentBundle(this.app);
				if (folder) {
					void this.run(() => this.packFolder(folder));
					return;
				}
				this.chooseFolders("Pack a TextBundle", (chosen) => {
					void this.run(() => this.packFolder(chosen));
				});
			},
		});
		this.addCommand({
			id: "unpack-textpack",
			name: "Unpack TextPack",
			icon: "package-open",
			callback: () => {
				const active = this.app.workspace.getActiveFile();
				if (active && active.extension.toLowerCase() === "textpack") {
					void this.run(() => this.unpackAndOpen(active));
					return;
				}
				this.choosePacks("Unpack a TextPack", (file) => {
					void this.run(() => this.unpackAndOpen(file));
				});
			},
		});
		this.addCommand({
			id: "import-as-note",
			name: "Import bundle as note",
			icon: "import",
			callback: () => this.importFromVault(),
		});
		this.addCommand({
			id: "import-textpack-file",
			name: "Import TextPack from file",
			icon: "file-input",
			callback: () => {
				void this.run(() => this.importPicked(false));
			},
		});
		this.addCommand({
			id: "import-textbundle-folder",
			name: "Import TextBundle folder",
			icon: "folder-input",
			callback: () => {
				void this.run(() => this.importPicked(true));
			},
		});
	}

	private addFileMenu(menu: Menu, file: TAbstractFile, source: string): void {
		if (file instanceof TFile && file.extension.toLowerCase() === "textpack") {
			this.addSubmenu(menu, (sub) => {
				sub.addItem((item) => item.setTitle("Unpack and edit").setIcon("package-open").onClick(() => {
					void this.run(() => this.unpackAndOpen(file));
				}));
				sub.addItem((item) => item.setTitle("Import as note").setIcon("import").onClick(() => {
					void this.run(() => this.importPack(file));
				}));
			});
		}
		if (file instanceof TFolder && isBundleFolder(file)) {
			const single = this.showsAsFile(file.path);
			if (single && source === "file-explorer-context-menu") this.makeFileLikeMenu(menu, file);
			menu.addItem((item) => item
				.setTitle(single ? "Show as folder" : "Show as single file")
				.setIcon(single ? "folder-open" : "file-text")
				.onClick(() => {
					void this.run(() => this.setShowsAsFile(file, !single));
				}));
			this.addSubmenu(menu, (sub) => {
				sub.addItem((item) => item.setTitle("Open TextBundle").setIcon("folder-open").onClick(() => {
					void this.run(() => this.openBundle(file));
				}));
				sub.addItem((item) => item.setTitle("Pack as TextPack").setIcon("package").onClick(() => {
					void this.run(() => this.packFolder(file));
				}));
				sub.addItem((item) => item.setTitle("Import as note").setIcon("import").onClick(() => {
					void this.run(() => this.importFolder(file));
				}));
			});
		}
		if (file instanceof TFile && file.extension.toLowerCase() === "md") {
			if (!isBundleNote(file)) {
				menu.addItem((item) => item.setTitle("Convert to TextBundle").setIcon("package-plus").onClick(() => {
					void this.run(() => this.convertNote(file));
				}));
			}
			this.addSubmenu(menu, (sub) => {
				sub.addItem((item) => item.setTitle("Export as TextBundle").setIcon("folder").onClick(() => {
					void this.run(() => this.exportActive(file, "textbundle"));
				}));
				sub.addItem((item) => item.setTitle("Export as TextPack").setIcon("package").onClick(() => {
					void this.run(() => this.exportActive(file, "textpack"));
				}));
				sub.addItem((item) => item.setTitle("Share as TextPack").setIcon("share").onClick(() => {
					void this.run(() => this.shareActive(file));
				}));
			});
		}
	}

	/**
	 * A bundle shown as a single file gets a file's menu: the items that create things inside a
	 * folder (New note, New folder, New canvas, New base and any plugin's additions to that
	 * section) are dropped, and the open items a note has are added. Items are dropped just
	 * before the menu appears, so ones that plugins add after this one are caught too.
	 */
	private makeFileLikeMenu(menu: Menu, folder: TFolder): void {
		menu.addItem((item) => item.setSection("open").setTitle("Open in new tab").setIcon("file-plus").onClick(() => {
			void this.run(() => this.openBundle(folder, "tab"));
		}));
		if (Platform.isDesktop) {
			menu.addItem((item) => item.setSection("open").setTitle("Open to the right").setIcon("separator-vertical").onClick(() => {
				void this.run(() => this.openBundle(folder, "split"));
			}));
		}
		const inner = menu as unknown as {
			items?: Array<{ section?: string }>;
			showAtPosition?: (...args: unknown[]) => unknown;
		};
		const show = inner.showAtPosition;
		if (!Array.isArray(inner.items) || typeof show !== "function") return;
		inner.showAtPosition = function (this: typeof inner, ...args: unknown[]) {
			if (Array.isArray(this.items)) {
				this.items = this.items.filter((item) => !item.section?.startsWith("action-primary"));
			}
			return show.apply(this, args);
		};
	}

	/**
	 * Adds a "TextBundle" item whose submenu holds the given items. Submenus aren't in Obsidian's
	 * public API, so if they're ever missing the items go straight into the menu instead.
	 */
	private addSubmenu(menu: Menu, build: (submenu: Menu) => void): void {
		const setSubmenu = (MenuItem.prototype as unknown as { setSubmenu?: () => Menu }).setSubmenu;
		if (typeof setSubmenu !== "function") {
			build(menu);
			return;
		}
		menu.addItem((item) => {
			item.setTitle("TextBundle").setIcon("package");
			build(setSubmenu.call(item));
		});
	}

	/**
	 * Files pasted or dropped into a bundle's note go into its assets folder. Into another note,
	 * they can turn it into a bundle first, following the "When adding files to a regular note"
	 * setting; with "Never convert", Obsidian handles them as usual.
	 */
	private onIncomingFiles(event: ClipboardEvent | DragEvent, editor: Editor, info: MarkdownView | MarkdownFileInfo): void {
		if (event.defaultPrevented) return;
		const host = info.file;
		if (!(host instanceof TFile) || host.extension.toLowerCase() !== "md") return;
		const inBundle = isBundleNote(host);
		if (!inBundle && this.settings.convertOnAddFiles === "never") return;
		const transfer = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
		const files = filesFromTransfer(transfer);
		if (files.length === 0) return;
		event.preventDefault();
		event.stopPropagation();
		const at = insertionPoint(event, editor);
		void this.run(async () => {
			if (!inBundle) {
				await this.addFilesToRegularNote(host, editor, info, files, at);
				return;
			}
			if (!host.parent) return;
			const count = await pasteIntoBundle(this.app, host.parent, editor, files, at);
			this.noticeSaved(count);
		});
	}

	private async addFilesToRegularNote(note: TFile, editor: Editor, info: MarkdownView | MarkdownFileInfo, files: File[], at: EditorPosition): Promise<void> {
		let action: "convert" | "normal" = "convert";
		if (this.settings.convertOnAddFiles === "ask") {
			const answer = await askToConvert(this.app, note.basename, files.map((file) => file.name || "the file"));
			if (!answer) return;
			action = answer.action;
			if (answer.remember) {
				this.settings.convertOnAddFiles = action === "convert" ? "always" : "never";
				await this.saveSettings();
			}
		}
		if (action === "normal") {
			await addAsAttachments(this.app, note, editor, files, at);
			return;
		}
		// Mark the spot, since converting rewrites the note's links and shifts positions in it.
		const marker = `%%textbundle-insert-${Date.now().toString(36)}%%`;
		editor.replaceRange(marker, at);
		if (info instanceof MarkdownView) await info.save();
		const name = note.basename;
		let result: Awaited<ReturnType<typeof convertNoteToBundle>>;
		try {
			result = await convertNoteToBundle(this.app, note);
		} catch (error) {
			const text = editor.getValue();
			const index = text.indexOf(marker);
			if (index >= 0) editor.replaceRange("", editor.offsetToPos(index), editor.offsetToPos(index + marker.length));
			throw error;
		}
		const folder = note.parent;
		let names: string[] = [];
		try {
			if (folder) names = await saveFilesToAssets(this.app, folder, files);
		} finally {
			// Swap the marker for the embeds, or just remove it if saving the files failed.
			await replaceMarkerWithAssets(this.app, note, marker, names);
		}
		new Notice(`Converted ${name} to ${result.path} and added ${names.length === 1 ? names[0] : `${names.length} files`}.`);
		this.noticeMissing(result.missing);
		this.applyBundleDisplay();
	}

	private noticeSaved(count: number): void {
		if (count === 1) new Notice("Saved the file into the bundle's assets folder.");
		else if (count > 1) new Notice(`Saved ${count} files into the bundle's assets folder.`);
	}

	private async exportActive(file: TFile, format: "textbundle" | "textpack"): Promise<void> {
		const result = await exportNote(this.app, this.settings, file, format);
		new Notice(`Saved ${result.path}.`);
		this.noticeMissing(result.missing);
	}

	private async convertNote(file: TFile): Promise<void> {
		const name = file.basename;
		const result = await convertNoteToBundle(this.app, file);
		const parts: string[] = [];
		if (result.moved > 0) parts.push(`moved ${result.moved} ${result.moved === 1 ? "attachment" : "attachments"} in`);
		if (result.copied > 0) parts.push(`copied ${result.copied} that other notes also use`);
		new Notice(`Converted ${name} to ${result.path}${parts.length > 0 ? `, and ${parts.join(" and ")}` : ""}.`);
		this.noticeMissing(result.missing);
		this.applyBundleDisplay();
	}

	private async shareActive(file: TFile): Promise<void> {
		const packed = await textPackForShare(this.app, file);
		const shared = await shareBytes(packed.filename, packed.bytes);
		if (shared === "cancelled") return;
		new Notice(shared === "shared" ? `Shared ${packed.filename}.` : `Downloaded ${packed.filename}.`);
		this.noticeMissing(packed.missing);
	}

	private async openBundle(folder: TFolder, newLeaf: PaneType | boolean = false): Promise<void> {
		const opened = await openBundleFolder(this.app, folder);
		if (opened.renamedFrom) new Notice(`Renamed ${opened.renamedFrom} to text.md so Obsidian can edit it.`);
		await this.openLeaf(opened.file, newLeaf);
	}

	private async packFolder(folder: TFolder): Promise<void> {
		const packed = await packTextBundle(this.app, folder);
		if (packed.renamedFrom) new Notice(`Renamed ${packed.renamedFrom} to text.md so Obsidian can edit it.`);
		new Notice(`Saved ${packed.path}.`);
		this.noticeMissing(packed.missing);
	}

	private async unpackAndOpen(file: TFile): Promise<void> {
		const opened = await unpackTextPack(this.app, file);
		if (opened.renamedFrom) new Notice(`Renamed ${opened.renamedFrom} to text.md so Obsidian can edit it.`);
		new Notice(`Unpacked ${file.basename}.`);
		await this.openLeaf(opened.file);
	}

	private async importPack(file: TFile): Promise<void> {
		await this.finishImport(await importTextPackFile(this.app, this.settings, file, activeFolder(this.app)));
	}

	private async importFolder(folder: TFolder): Promise<void> {
		await this.finishImport(await importTextBundleFolder(this.app, this.settings, folder, activeFolder(this.app)));
	}

	private async importPicked(directory: boolean): Promise<void> {
		const files = await pickFiles({
			directory,
			accept: directory ? undefined : ".textpack,.zip,application/zip",
		});
		if (files.length === 0) return;
		const picked = await bundleFromPickedFiles(files, directory);
		await this.finishImport(await importBundleAsNote(this.app, this.settings, picked.bundle, activeFolder(this.app), picked.name));
	}

	private importFromVault(): void {
		const active = this.app.workspace.getActiveFile();
		if (active instanceof TFile && active.extension.toLowerCase() === "textpack") {
			void this.run(() => this.importPack(active));
			return;
		}
		const folder = currentBundle(this.app);
		if (folder && active && isBundleNote(active)) {
			void this.run(() => this.importFolder(folder));
			return;
		}
		const choices: VaultChoice[] = [
			...listBundleFolders(this.app).map((item) => ({ label: item.name, path: item.path })),
			...listTextPacks(this.app).map((item) => ({ label: item.name, path: item.path })),
		];
		if (choices.length === 0) {
			new Notice("There are no TextBundle or TextPack files in this vault.");
			return;
		}
		new ChoiceModal(this.app, choices, "Import a TextBundle or TextPack", (choice) => {
			void this.run(async () => {
				const target = this.app.vault.getAbstractFileByPath(choice.path);
				if (target instanceof TFolder) await this.importFolder(target);
				else if (target instanceof TFile) await this.importPack(target);
			});
		}).open();
	}

	private async finishImport(result: ImportResult): Promise<void> {
		new Notice(`Imported ${result.file.basename}.`);
		this.noticeMissing(result.missing);
		if (this.settings.openAfterImport) await this.openLeaf(result.file);
	}

	private chooseFolders(placeholder: string, onPick: (folder: TFolder) => void): void {
		const choices = listBundleFolders(this.app).map((folder) => ({ label: folder.name, path: folder.path }));
		if (choices.length === 0) {
			new Notice("There are no TextBundle folders in this vault.");
			return;
		}
		new ChoiceModal(this.app, choices, placeholder, (choice) => {
			const folder = this.app.vault.getAbstractFileByPath(choice.path);
			if (folder instanceof TFolder) onPick(folder);
		}).open();
	}

	private choosePacks(placeholder: string, onPick: (file: TFile) => void): void {
		const choices = listTextPacks(this.app).map((file) => ({ label: file.name, path: file.path }));
		if (choices.length === 0) {
			new Notice("There are no TextPack files in this vault.");
			return;
		}
		new ChoiceModal(this.app, choices, placeholder, (choice) => {
			const file = this.app.vault.getAbstractFileByPath(choice.path);
			if (file instanceof TFile) onPick(file);
		}).open();
	}

	private async openLeaf(file: TFile, newLeaf: PaneType | boolean = false): Promise<void> {
		await this.app.workspace.getLeaf(newLeaf).openFile(file, { active: true });
	}

	private noticeMissing(missing: number | string[]): void {
		const count = typeof missing === "number" ? missing : new Set(missing).size;
		if (count === 0) return;
		const noun = count === 1 ? "attachment was" : "attachments were";
		new Notice(`${count} ${noun} missing, so those links were left unchanged.`);
	}

	private async run(op: () => Promise<void>): Promise<void> {
		try {
			await op();
		} catch (error) {
			console.error(error);
			const message = error instanceof Error && error.message ? error.message : "Something went wrong.";
			new Notice(message);
		}
	}
}

const ACTIVE_BUNDLE_CLASS = "textbundle-is-active";

function clearBundleHighlight(explorers: HTMLElement[]): void {
	for (const explorer of explorers) {
		explorer.querySelectorAll(`.${ACTIVE_BUNDLE_CLASS}`).forEach((element) => element.removeClass(ACTIVE_BUNDLE_CLASS));
	}
}

function activeMarkdown(app: TextBundlePlugin["app"]): TFile | null {
	const view = app.workspace.getActiveViewOfType(MarkdownView);
	const file = view?.file ?? app.workspace.getActiveFile();
	if (file instanceof TFile && file.extension.toLowerCase() === "md") return file;
	return null;
}

function currentBundle(app: TextBundlePlugin["app"]): TFolder | null {
	const active = app.workspace.getActiveFile();
	if (active && isBundleNote(active) && active.parent) return active.parent;
	return bundleFolderOf(active);
}
