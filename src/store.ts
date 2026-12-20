import { decodeUtf8, encodeUtf8, joinPath, relativePath, stripBom, toArrayBuffer } from "./paths";
import { bundleFromEntries, chooseTextEntry, createInfo, encodeInfo, TextBundleError, type TextBundle } from "./textbundle";

export interface FileStat {
	type: "file" | "folder";
}

export interface BundleStore {
	list(path: string): Promise<{ files: string[]; folders: string[] }>;
	readBinary(path: string): Promise<ArrayBuffer>;
	write(path: string, data: string): Promise<void>;
	writeBinary(path: string, data: ArrayBuffer): Promise<void>;
	mkdir(path: string): Promise<void>;
	exists(path: string): Promise<boolean>;
	remove(path: string): Promise<void>;
	rmdir(path: string, recursive: boolean): Promise<void>;
	stat(path: string): Promise<FileStat | null>;
}

export async function ensureDir(store: BundleStore, path: string): Promise<void> {
	if (!path) return;
	const stat = await store.stat(path);
	if (stat?.type === "folder") return;
	if (stat?.type === "file") throw new TextBundleError(`${path} is a file, so a folder can't be created there.`);
	await ensureDir(store, parentOf(path));
	if (!(await store.exists(path))) await store.mkdir(path);
}

export async function removeTree(store: BundleStore, path: string): Promise<void> {
	const stat = await store.stat(path);
	if (!stat) return;
	if (stat.type === "file") {
		await store.remove(path);
		return;
	}
	const listing = await store.list(path);
	for (const file of listing.files) await store.remove(file);
	for (const folder of listing.folders) await removeTree(store, folder);
	await store.rmdir(path, false);
}

export async function readBundle(store: BundleStore, folder: string): Promise<TextBundle> {
	const entries = await readTree(store, folder);
	return bundleFromEntries(entries);
}

export async function writeBundle(store: BundleStore, folder: string, bundle: TextBundle): Promise<void> {
	const stat = await store.stat(folder);
	if (stat?.type === "file") throw new TextBundleError(`${folder} is a file, so the TextBundle can't be written there.`);
	await ensureDir(store, folder);
	const assetsPath = joinPath(folder, "assets");
	if (await store.exists(assetsPath)) await removeTree(store, assetsPath);
	await ensureDir(store, assetsPath);
	const listing = await store.list(folder);
	for (const file of listing.files) {
		const name = relativePath(folder, file);
		if (name.includes("/")) continue;
		if (name.toLowerCase().startsWith("text.") && name.toLowerCase() !== "text.md") await store.remove(file);
	}
	await store.write(joinPath(folder, "info.json"), encodeInfo(bundle.info));
	await store.write(joinPath(folder, "text.md"), bundle.text);
	for (const [name, data] of bundle.assets) {
		const path = joinPath(assetsPath, name);
		await ensureDir(store, parentOf(path));
		await store.writeBinary(path, toArrayBuffer(data));
	}
}

export interface PreparedBundle {
	textPath: string;
	renamedFrom: string | null;
}

export async function prepareBundleForEditing(store: BundleStore, folder: string): Promise<PreparedBundle> {
	const stat = await store.stat(folder);
	if (stat?.type !== "folder") throw new TextBundleError("This TextBundle folder couldn't be read.");
	const listing = await store.list(folder);
	const rootFiles = listing.files.map((file) => relativePath(folder, file)).filter((name) => !name.includes("/"));
	const textName = chooseTextEntry(rootFiles);
	let renamedFrom: string | null = null;
	if (textName.toLowerCase() !== "text.md") {
		const bytes = new Uint8Array(await store.readBinary(joinPath(folder, textName)));
		await store.write(joinPath(folder, "text.md"), stripBom(decodeUtf8(bytes)));
		await store.remove(joinPath(folder, textName));
		renamedFrom = textName;
	}
	if (!rootFiles.some((name) => name.toLowerCase() === "info.json")) {
		await store.write(joinPath(folder, "info.json"), encodeInfo(createInfo()));
	}
	await ensureDir(store, joinPath(folder, "assets"));
	return { textPath: joinPath(folder, "text.md"), renamedFrom };
}

async function readTree(store: BundleStore, folder: string): Promise<Map<string, Uint8Array>> {
	const entries = new Map<string, Uint8Array>();
	async function walk(dir: string): Promise<void> {
		const listing = await store.list(dir);
		for (const file of listing.files) {
			const rel = relativePath(folder, file);
			entries.set(rel, new Uint8Array(await store.readBinary(file)));
		}
		for (const child of listing.folders) await walk(child);
	}
	await walk(folder);
	return entries;
}

function parentOf(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash === -1 ? "" : path.slice(0, slash);
}

export function encodeTextFile(text: string): Uint8Array {
	return encodeUtf8(text);
}
