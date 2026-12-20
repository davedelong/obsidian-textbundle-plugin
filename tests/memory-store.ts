import { encodeUtf8, toArrayBuffer } from "../src/paths";
import type { BundleStore, FileStat } from "../src/store";

export class MemoryStore implements BundleStore {
	files = new Map<string, Uint8Array>();
	dirs = new Set<string>([""]);

	async list(path: string): Promise<{ files: string[]; folders: string[] }> {
		const prefix = path ? `${path}/` : "";
		const files: string[] = [];
		const folders = new Set<string>();
		for (const key of this.files.keys()) {
			if (path && key !== path && !key.startsWith(prefix)) continue;
			if (!path && key.startsWith("/")) continue;
			const rest = path ? key.slice(prefix.length) : key;
			if (!rest || rest === key && path && key === path) continue;
			const slash = rest.indexOf("/");
			if (slash === -1) files.push(path ? `${prefix}${rest}` : rest);
			else folders.add(path ? `${prefix}${rest.slice(0, slash)}` : rest.slice(0, slash));
		}
		for (const dir of this.dirs) {
			if (!dir || dir === path) continue;
			if (path && !dir.startsWith(prefix)) continue;
			const rest = path ? dir.slice(prefix.length) : dir;
			if (!rest || rest.includes("/")) continue;
			folders.add(dir);
		}
		return { files, folders: [...folders] };
	}

	async readBinary(path: string): Promise<ArrayBuffer> {
		const bytes = this.files.get(path);
		if (!bytes) throw new Error(`Missing file ${path}`);
		return toArrayBuffer(bytes);
	}

	async write(path: string, data: string): Promise<void> {
		await this.writeBinary(path, toArrayBuffer(encodeUtf8(data)));
	}

	async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
		await this.ensureParents(path);
		this.files.set(path, new Uint8Array(data.slice(0)));
	}

	async mkdir(path: string): Promise<void> {
		if (!path) return;
		await this.ensureParents(path);
		this.dirs.add(path);
	}

	async exists(path: string): Promise<boolean> {
		return this.files.has(path) || this.dirs.has(path);
	}

	async remove(path: string): Promise<void> {
		this.files.delete(path);
	}

	async rmdir(path: string, _recursive: boolean): Promise<void> {
		this.dirs.delete(path);
	}

	async stat(path: string): Promise<FileStat | null> {
		if (this.files.has(path)) return { type: "file" };
		if (this.dirs.has(path) || [...this.files.keys()].some((key) => key.startsWith(`${path}/`))) return { type: "folder" };
		return null;
	}

	private async ensureParents(path: string): Promise<void> {
		const parts = path.split("/");
		parts.pop();
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			this.dirs.add(current);
		}
	}
}
