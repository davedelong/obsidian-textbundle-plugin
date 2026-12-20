import { MarkdownView, normalizePath, TFile, TFolder, type App } from "obsidian";
import { listReferences, type MarkdownReference } from "./links";
import { buildExportedMarkdown, keptAssetBasenames, rewriteAssetReferences } from "./plan";
import { isDisplaySize, obsidianSourceURL, parentPath, safeRelative, toArrayBuffer } from "./paths";
import { resolveReference, type FileDesc, type FileIndex } from "./resolve";
import type { TextBundleSettings } from "./settings";
import { prepareBundleForEditing, readBundle, writeBundle, type BundleStore } from "./store";
import { bundleFromEntries, bundleToEntries, createInfo, TextBundleError, type BundleInfo, type TextBundle } from "./textbundle";
import {
	ensureVaultFolder,
	findVaultFile,
	folderPath,
	isBundleNote,
	joinVault,
	readVaultBinary,
	takePath,
	usedVaultPaths,
	vaultStore,
	writeVaultBinary,
} from "./vault-store";
import { packZip, unpackZip } from "./zip";

export interface ExportResult {
	path: string;
	missing: number;
	renamedFrom: string | null;
}

export interface ImportResult {
	file: TFile;
	missing: string[];
}

export interface OpenResult {
	file: TFile;
	renamedFrom: string | null;
}

export async function exportNote(app: App, settings: TextBundleSettings, file: TFile, format: "textbundle" | "textpack"): Promise<ExportResult> {
	const location = bundleBaseName(file);
	const directory = settings.exportLocation === "folder" ? cleanExportFolder(settings.exportFolder) : location.living ? parentPath(location.living) : folderPath(file.parent);
	const store = vaultStore(app);
	if (format === "textbundle") return exportTextBundle(app, store, file, directory, location.base, location.living);
	return exportTextPack(app, store, file, directory, location.base, location.living);
}

export async function textPackForShare(app: App, file: TFile): Promise<{ filename: string; bytes: Uint8Array; missing: number }> {
	const location = bundleBaseName(file);
	const existing = location.living ? await readIfBundle(vaultStore(app), location.living) : null;
	const composed = await composeBundle(app, file, location.living, existing, existing?.info ?? null);
	return {
		filename: `${location.base}.textpack`,
		bytes: await packZip(bundleToEntries(composed.bundle)),
		missing: composed.missing,
	};
}

export async function importBundleAsNote(app: App, settings: TextBundleSettings, bundle: TextBundle, directory: string, baseName: string): Promise<ImportResult> {
	const used = usedVaultPaths(app);
	const notePath = takePath(used, joinVault(directory, `${baseName.trim() || "Imported"}.md`));
	const assetRoot = settings.importIntoSubfolder ? joinVault(parentPath(notePath), stemOf(notePath)) : parentPath(notePath);
	const written = new Map<string, TFile>();
	for (const [key, data] of bundle.assets) {
		const safe = safeRelative(key);
		if (!safe) continue;
		const assetPath = takePath(used, joinVault(assetRoot, safe));
		await ensureVaultFolder(app, parentPath(assetPath));
		written.set(key.toLowerCase(), await app.vault.createBinary(assetPath, toArrayBuffer(data)));
	}
	const rewritten = rewriteAssetReferences(bundle.text, (key, ref) => {
		const asset = written.get(key.toLowerCase());
		if (!asset) return null;
		return markdownLink(app, asset, notePath, ref);
	});
	return { file: await app.vault.create(notePath, rewritten.markdown), missing: rewritten.missing };
}

export async function importTextPackFile(app: App, settings: TextBundleSettings, file: TFile, directory: string): Promise<ImportResult> {
	const bundle = bundleFromEntries(await unpackZip(new Uint8Array(await app.vault.readBinary(file))));
	return importBundleAsNote(app, settings, bundle, directory, file.basename);
}

export async function importTextBundleFolder(app: App, settings: TextBundleSettings, folder: TFolder, directory: string): Promise<ImportResult> {
	const bundle = await readBundle(vaultStore(app), folder.path);
	const name = folder.name.replace(/\.textbundle$/i, "").trim() || "Imported";
	return importBundleAsNote(app, settings, bundle, directory, name);
}

export async function unpackTextPack(app: App, file: TFile): Promise<OpenResult> {
	const bundle = bundleFromEntries(await unpackZip(new Uint8Array(await app.vault.readBinary(file))));
	const folderPathName = takePath(usedVaultPaths(app), joinVault(folderPath(file.parent), `${file.basename}.textbundle`));
	await writeBundle(vaultStore(app), folderPathName, bundle);
	const folder = app.vault.getAbstractFileByPath(folderPathName);
	if (!(folder instanceof TFolder)) throw new TextBundleError("The TextBundle folder couldn't be created.");
	return openBundleFolder(app, folder);
}

export async function openBundleFolder(app: App, folder: TFolder): Promise<OpenResult> {
	const prepared = await prepareBundleForEditing(vaultStore(app), folder.path);
	const file = findVaultFile(app, prepared.textPath);
	if (!file) throw new TextBundleError("This TextBundle has no text.md file.");
	return { file, renamedFrom: prepared.renamedFrom };
}

export async function packTextBundle(app: App, folder: TFolder): Promise<ExportResult> {
	const store = vaultStore(app);
	const prepared = await prepareBundleForEditing(store, folder.path);
	const note = findVaultFile(app, prepared.textPath);
	if (!note) throw new TextBundleError("This TextBundle has no text.md file.");
	const existing = await readBundle(store, folder.path);
	const composed = await composeBundle(app, note, folder.path, existing, existing.info);
	await writeBundle(store, folder.path, composed.bundle);
	const base = folder.name.replace(/\.textbundle$/i, "").trim() || "Untitled";
	const written = await writeVaultBinary(app, joinVault(parentPath(folder.path), `${base}.textpack`), await packZip(bundleToEntries(composed.bundle)));
	return { path: written.path, missing: composed.missing, renamedFrom: prepared.renamedFrom };
}

export interface ConvertResult {
	path: string;
	missing: number;
	/** Attachments only this note used, moved into the bundle. */
	moved: number;
	/** Attachments other notes also use, copied into the bundle. */
	copied: number;
}

/**
 * Turns a note into a TextBundle in the same folder. The note moves into the bundle as text.md,
 * so links to it from other notes are updated. Files it embeds go into assets/: moved if no other
 * note or canvas uses them, copied otherwise.
 */
export async function convertNoteToBundle(app: App, file: TFile): Promise<ConvertResult> {
	if (isBundleNote(file)) throw new TextBundleError("This note is already in a TextBundle.");
	const before = app.workspace.getActiveViewOfType(MarkdownView);
	if (before?.file?.path === file.path) await before.save();
	// Read who links to what before the note moves, while the link index still uses its old path.
	const usedElsewhere = await pathsUsedByOthers(app, file.path);
	const base = file.basename.trim() || "Untitled";
	const bundlePath = takePath(usedVaultPaths(app), joinVault(folderPath(file.parent), `${base}.textbundle`));
	await ensureVaultFolder(app, bundlePath);
	await app.fileManager.renameFile(file, joinVault(bundlePath, "text.md"));
	const composed = await composeBundle(app, file, bundlePath, null, null);
	await writeBundle(vaultStore(app), bundlePath, composed.bundle);
	// The bundle now holds a copy of every attachment; remove the originals nothing else uses.
	let moved = 0;
	const sources = [...new Set(composed.sources)];
	for (const source of sources) {
		if (usedElsewhere.has(source.toLowerCase())) continue;
		const original = findVaultFile(app, source);
		if (!original) continue;
		await app.fileManager.trashFile(original);
		moved++;
	}
	return { path: bundlePath, missing: composed.missing, moved, copied: sources.length - moved };
}

/** Lower-cased paths of files linked or embedded by any note or canvas other than the given one. */
async function pathsUsedByOthers(app: App, notePath: string): Promise<Set<string>> {
	const used = new Set<string>();
	for (const [source, targets] of Object.entries(app.metadataCache.resolvedLinks)) {
		if (source === notePath) continue;
		for (const target of Object.keys(targets)) used.add(target.toLowerCase());
	}
	// Canvas files aren't in the link index, so read the files they show directly.
	for (const canvas of app.vault.getFiles().filter((item) => item.extension.toLowerCase() === "canvas")) {
		try {
			const data = JSON.parse(await app.vault.cachedRead(canvas)) as { nodes?: { type?: unknown; file?: unknown }[] };
			for (const node of data.nodes ?? []) {
				if (node.type === "file" && typeof node.file === "string") used.add(node.file.toLowerCase());
			}
		} catch {
			// Not valid canvas JSON; nothing to read.
		}
	}
	return used;
}

export function activeFolder(app: App): string {
	return folderPath(app.workspace.getActiveFile()?.parent ?? null);
}

async function exportTextBundle(app: App, store: BundleStore, file: TFile, directory: string, base: string, living: string | null): Promise<ExportResult> {
	const target = joinVault(directory, `${base}.textbundle`);
	const source = living ? await readIfBundle(store, living) : null;
	const inPlace = living !== null && normalizePath(living).toLowerCase() === target.toLowerCase();
	const targetInfo = inPlace ? null : await readIfBundle(store, target);
	const composed = await composeBundle(app, file, living, source, targetInfo?.info ?? source?.info ?? null);
	await writeBundle(store, target, composed.bundle);
	return { path: target, missing: composed.missing, renamedFrom: null };
}

async function exportTextPack(app: App, store: BundleStore, file: TFile, directory: string, base: string, living: string | null): Promise<ExportResult> {
	const target = joinVault(directory, `${base}.textpack`);
	const source = living ? await readIfBundle(store, living) : null;
	let metadata: BundleInfo | null = source?.info ?? null;
	const existing = findVaultFile(app, target);
	if (existing) {
		try {
			metadata = bundleFromEntries(await unpackZip(new Uint8Array(await app.vault.readBinary(existing)))).info;
		} catch {
			metadata = source?.info ?? null;
		}
	}
	const composed = await composeBundle(app, file, living, source, metadata);
	const written = await writeVaultBinary(app, target, await packZip(bundleToEntries(composed.bundle)));
	return { path: written.path, missing: composed.missing, renamedFrom: null };
}

async function composeBundle(app: App, file: TFile, bundleFolder: string | null, existing: TextBundle | null, metadataFrom: BundleInfo | null): Promise<{ bundle: TextBundle; missing: number; sources: string[] }> {
	const text = await readSavedNote(app, file);
	const index = createVaultIndex(app);
	const folder = bundleFolder ? normalizePath(bundleFolder) : null;
	const resolve = (ref: MarkdownReference) => resolveReference(ref, file.path, index, folder);
	const referenced = new Set<string>();
	for (const ref of listReferences(text)) {
		const resolution = resolve(ref);
		if (resolution.kind === "asset" && resolution.id) referenced.add(resolution.id.toLowerCase());
	}
	const reserved = existing && folder ? keptAssetBasenames(existing.assets.keys(), [...referenced], folder) : [];
	const planned = buildExportedMarkdown(text, resolve, reserved);
	const assets = new Map<string, Uint8Array>();
	if (existing && folder) {
		const prefix = `${folder}/assets/`.toLowerCase();
		for (const [name, data] of existing.assets) {
			if (!referenced.has(`${prefix}${name.toLowerCase()}`)) assets.set(name, data);
		}
	}
	for (const asset of planned.assets) assets.set(asset.filename, await readVaultBinary(app, asset.id));
	return {
		bundle: {
			info: createInfo({
				sourceURL: obsidianSourceURL(app.vault.getName(), file.path),
				previous: metadataFrom ?? undefined,
			}),
			text: planned.markdown,
			textExtension: "md",
			assets,
		},
		missing: planned.missing,
		sources: planned.assets.map((asset) => asset.id),
	};
}

function markdownLink(app: App, file: TFile, sourcePath: string, ref: MarkdownReference): string {
	const alias = ref.alias && !isDisplaySize(ref.alias) ? ref.alias : undefined;
	const link = app.fileManager.generateMarkdownLink(file, sourcePath, ref.subpath || undefined, alias);
	if (ref.embed && !link.startsWith("!")) return `!${link}`;
	return link;
}

function createVaultIndex(app: App): FileIndex {
	const byLower = new Map<string, FileDesc>();
	for (const file of app.vault.getFiles()) {
		byLower.set(file.path.toLowerCase(), { path: file.path, name: file.name, extension: file.extension });
	}
	return {
		getByPath(filePath) {
			return byLower.get(normalizePath(filePath).toLowerCase()) ?? byLower.get(filePath.toLowerCase()) ?? null;
		},
		getByLinkpath(linkpath, sourcePath) {
			const dest = app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
			if (!dest) return null;
			return { path: dest.path, name: dest.name, extension: dest.extension };
		},
	};
}

async function readSavedNote(app: App, file: TFile): Promise<string> {
	const view = app.workspace.getActiveViewOfType(MarkdownView);
	if (view?.file?.path === file.path) await view.save();
	return app.vault.read(file);
}

async function readIfBundle(store: BundleStore, folder: string): Promise<TextBundle | null> {
	try {
		const stat = await store.stat(folder);
		if (stat?.type !== "folder") return null;
		return await readBundle(store, folder);
	} catch (error) {
		if (error instanceof TextBundleError) return null;
		throw error;
	}
}

function bundleBaseName(file: TFile): { base: string; living: string | null } {
	if (isBundleNote(file) && file.name.toLowerCase() === "text.md" && file.parent) {
		const base = file.parent.name.replace(/\.textbundle$/i, "").trim() || "Untitled";
		return { base, living: file.parent.path };
	}
	return { base: file.basename.trim() || "Untitled", living: null };
}

function cleanExportFolder(value: string): string {
	const trimmed = value.trim().replace(/\\/g, "/");
	if (!trimmed) return "";
	if (trimmed.split("/").some((part) => part === "..")) throw new TextBundleError("The export folder can't contain ..");
	return normalizePath(trimmed);
}

function stemOf(path: string): string {
	const base = path.split("/").pop() ?? path;
	const dot = base.lastIndexOf(".");
	if (dot <= 0) return base;
	return base.slice(0, dot);
}
