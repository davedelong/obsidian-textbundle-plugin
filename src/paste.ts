import { type App, type Editor, type EditorPosition, type TFile, type TFolder } from "obsidian";
import { formatAssetLink } from "./links";
import { assetNameForPaste, pasteStamp } from "./paste-name";
import { baseName, toArrayBuffer, uniqueName } from "./paths";
import { ensureVaultFolder, joinVault, vaultStore } from "./vault-store";

export function filesFromTransfer(data: DataTransfer | null): File[] {
	if (!data) return [];
	const direct = Array.from(data.files).filter((file) => file.size > 0);
	if (direct.length > 0) return direct;
	const files: File[] = [];
	for (const item of Array.from(data.items)) {
		if (item.kind !== "file") continue;
		const file = item.getAsFile();
		if (file && file.size > 0) files.push(file);
	}
	return files;
}

export async function pasteIntoBundle(app: App, folder: TFolder, editor: Editor, files: File[], at: EditorPosition): Promise<number> {
	const names = await saveFilesToAssets(app, folder, files);
	const links = names.map((name) => formatAssetLink(name, null, true));
	if (links.length > 0) editor.replaceRange(links.join("\n"), at);
	return links.length;
}

/**
 * Where pasted or dropped files go in the editor: the cursor for a paste, and the spot under the
 * pointer for a drop. Reading that spot uses the editor's CodeMirror view, which isn't public API,
 * so the cursor is the fallback.
 */
export function insertionPoint(event: ClipboardEvent | DragEvent, editor: Editor): EditorPosition {
	if ("clientX" in event) {
		const view = (editor as unknown as { cm?: { posAtCoords?: (coords: { x: number; y: number }) => number | null } }).cm;
		try {
			const offset = view?.posAtCoords?.({ x: event.clientX, y: event.clientY });
			if (typeof offset === "number") return editor.offsetToPos(offset);
		} catch {
			// Fall back to the cursor.
		}
	}
	return editor.getCursor();
}

/**
 * Saves files the way Obsidian saves pasted and dropped attachments: in the attachment folder
 * from Obsidian's settings, embedded with its link style. Returns how many were added.
 */
export async function addAsAttachments(app: App, note: TFile, editor: Editor, files: File[], at: EditorPosition): Promise<number> {
	const stamp = pasteStamp(new Date());
	const embeds: string[] = [];
	let index = 0;
	for (const file of files) {
		const name = assetNameForPaste({ name: file.name, type: file.type }, stamp, index++);
		const path = await app.fileManager.getAvailablePathForAttachment(name, note.path);
		const saved = await app.vault.createBinary(path, await file.arrayBuffer());
		embeds.push(`!${app.fileManager.generateMarkdownLink(saved, note.path)}`);
	}
	if (embeds.length > 0) editor.replaceRange(embeds.join("\n"), at);
	return embeds.length;
}

/** Puts embeds for the named assets where the marker is in the note, or at its end if the marker is gone. */
export async function replaceMarkerWithAssets(app: App, note: TFile, marker: string, names: string[]): Promise<void> {
	const embeds = names.map((name) => formatAssetLink(name, null, true)).join("\n");
	await app.vault.process(note, (text) => {
		if (text.includes(marker)) return text.replace(marker, () => embeds);
		if (embeds.length === 0) return text;
		const body = text.replace(/\s+$/, "");
		return body.length > 0 ? `${body}\n\n${embeds}\n` : `${embeds}\n`;
	});
}

/** Writes files from outside the vault into the bundle's assets folder and returns the names used. */
export async function saveFilesToAssets(app: App, folder: TFolder, files: File[]): Promise<string[]> {
	const { assetsFolder, used } = await prepareAssets(app, folder);
	const stamp = pasteStamp(new Date());
	const names: string[] = [];
	let index = 0;
	for (const file of files) {
		const name = uniqueName(assetNameForPaste({ name: file.name, type: file.type }, stamp, index), used);
		const bytes = new Uint8Array(await file.arrayBuffer());
		await app.vault.createBinary(joinVault(assetsFolder, name), toArrayBuffer(bytes));
		names.push(name);
		index++;
	}
	return names;
}

/** Copies vault files into the bundle's assets folder and returns the names used. The originals stay where they are. */
export async function copyVaultFilesToAssets(app: App, folder: TFolder, files: TFile[]): Promise<string[]> {
	const { assetsFolder, used } = await prepareAssets(app, folder);
	const names: string[] = [];
	for (const file of files) {
		const name = uniqueName(file.name, used);
		const target = joinVault(assetsFolder, name);
		await app.vault.copy(file, target);
		names.push(name);
	}
	return names;
}

/** Adds an embed for each asset to the end of the bundle's note. */
export async function embedAssetsInNote(app: App, note: TFile, names: string[]): Promise<void> {
	if (names.length === 0) return;
	const embeds = names.map((name) => formatAssetLink(name, null, true)).join("\n");
	await app.vault.process(note, (text) => {
		const body = text.replace(/\s+$/, "");
		return body.length > 0 ? `${body}\n\n${embeds}\n` : `${embeds}\n`;
	});
}

async function prepareAssets(app: App, folder: TFolder): Promise<{ assetsFolder: string; used: Set<string> }> {
	const assetsFolder = joinVault(folder.path, "assets");
	await ensureVaultFolder(app, assetsFolder);
	const used = new Set<string>();
	const listing = await vaultStore(app).list(assetsFolder);
	for (const existing of listing.files) used.add(baseName(existing).toLowerCase());
	return { assetsFolder, used };
}
