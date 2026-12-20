import { normalizePath, TFile, TFolder, type App, type DataAdapter, type TAbstractFile } from "obsidian";
import { joinPath, parentPath, toArrayBuffer, withNumericSuffix } from "./paths";
import type { BundleStore } from "./store";
import { TextBundleError } from "./textbundle";

export function vaultStore(app: App): BundleStore {
	const adapter: DataAdapter = app.vault.adapter;
	const path = (value: string): string => (value ? normalizePath(value) : "");
	return {
		list: (folder) => adapter.list(path(folder)),
		readBinary: async (file) => {
			const found = findVaultFile(app, file);
			if (found) return app.vault.readBinary(found);
			return adapter.readBinary(path(file));
		},
		write: async (file, data) => {
			const normalized = path(file);
			const found = findVaultFile(app, normalized);
			if (found) {
				await app.vault.modify(found, data);
				return;
			}
			await ensureVaultFolder(app, parentPath(normalized));
			await app.vault.create(normalized, data);
		},
		writeBinary: async (file, data) => {
			await writeVaultBinary(app, file, new Uint8Array(data));
		},
		mkdir: (folder) => ensureVaultFolder(app, folder),
		exists: async (file) => {
			const normalized = path(file);
			if (app.vault.getAbstractFileByPath(normalized)) return true;
			return adapter.exists(normalized);
		},
		remove: async (file) => {
			const normalized = path(file);
			const found = app.vault.getAbstractFileByPath(normalized);
			if (found) await app.vault.delete(found, true);
			else await adapter.remove(normalized);
		},
		rmdir: async (folder, recursive) => {
			const normalized = path(folder);
			const found = app.vault.getAbstractFileByPath(normalized);
			if (found) await app.vault.delete(found, true);
			else await adapter.rmdir(normalized, recursive);
		},
		stat: async (file) => {
			const normalized = path(file);
			const found = app.vault.getAbstractFileByPath(normalized);
			if (found instanceof TFile) return { type: "file" };
			if (found instanceof TFolder) return { type: "folder" };
			const stat = await adapter.stat(normalized);
			if (!stat) return null;
			return { type: stat.type };
		},
	};
}

export function bundleFolderOf(file: TAbstractFile | null): TFolder | null {
	let current: TAbstractFile | null = file;
	while (current) {
		if (current instanceof TFolder && !current.isRoot() && current.name.toLowerCase().endsWith(".textbundle")) {
			return current;
		}
		current = current.parent;
	}
	return null;
}

export function isBundleNote(file: TFile): boolean {
	const parent = file.parent;
	return !!parent && !parent.isRoot() && parent.name.toLowerCase().endsWith(".textbundle") && file.extension.toLowerCase() === "md";
}

export function findVaultFile(app: App, path: string): TFile | null {
	const normalized = normalizePath(path);
	const direct = app.vault.getAbstractFileByPath(normalized);
	if (direct instanceof TFile) return direct;
	const lower = normalized.toLowerCase();
	return app.vault.getFiles().find((file) => file.path.toLowerCase() === lower) ?? null;
}

export function usedVaultPaths(app: App): Set<string> {
	const used = new Set<string>();
	for (const file of app.vault.getAllLoadedFiles()) used.add(file.path.toLowerCase());
	return used;
}

export function takePath(used: Set<string>, desired: string): string {
	let candidate = normalizePath(desired);
	let n = 2;
	while (used.has(candidate.toLowerCase())) {
		candidate = normalizePath(withNumericSuffix(desired, n));
		n++;
	}
	used.add(candidate.toLowerCase());
	return candidate;
}

export async function ensureVaultFolder(app: App, path: string): Promise<void> {
	const normalized = normalizePath(path);
	if (!normalized) return;
	const existing = app.vault.getAbstractFileByPath(normalized);
	if (existing instanceof TFolder) return;
	if (existing) throw new TextBundleError(`${normalized} is a file, so a folder can't be created there.`);
	const parent = parentPath(normalized);
	if (parent) await ensureVaultFolder(app, parent);
	if (app.vault.getAbstractFileByPath(normalized) instanceof TFolder) return;
	try {
		await app.vault.createFolder(normalized);
	} catch (error) {
		if (app.vault.getAbstractFileByPath(normalized) instanceof TFolder) return;
		throw error;
	}
}

export async function writeVaultBinary(app: App, path: string, bytes: Uint8Array): Promise<TFile> {
	const normalized = normalizePath(path);
	const buffer = toArrayBuffer(bytes);
	const existing = findVaultFile(app, normalized);
	if (existing) {
		await app.vault.modifyBinary(existing, buffer);
		return existing;
	}
	const occupied = app.vault.getAbstractFileByPath(normalized);
	if (occupied) throw new TextBundleError(`${normalized} is a folder.`);
	await ensureVaultFolder(app, parentPath(normalized));
	return app.vault.createBinary(normalized, buffer);
}

export async function readVaultBinary(app: App, path: string): Promise<Uint8Array> {
	const file = findVaultFile(app, path);
	if (!file) throw new TextBundleError(`Missing attachment: ${path}`);
	return new Uint8Array(await app.vault.readBinary(file));
}

export function listBundleFolders(app: App): TFolder[] {
	const folders: TFolder[] = [];
	const stack: TAbstractFile[] = [...app.vault.getRoot().children];
	while (stack.length > 0) {
		const current = stack.pop();
		if (!(current instanceof TFolder)) continue;
		if (current.name.toLowerCase().endsWith(".textbundle")) folders.push(current);
		for (const child of current.children) stack.push(child);
	}
	folders.sort((a, b) => a.path.localeCompare(b.path));
	return folders;
}

export function listTextPacks(app: App): TFile[] {
	return app.vault
		.getFiles()
		.filter((file) => file.extension.toLowerCase() === "textpack")
		.sort((a, b) => a.path.localeCompare(b.path));
}

export function folderPath(folder: TFolder | null): string {
	if (!folder || folder.isRoot()) return "";
	return folder.path;
}

export function joinVault(...parts: string[]): string {
	return normalizePath(joinPath(...parts));
}
