import { unzipSync, zipSync, type Zippable } from "fflate";
import { MAX_BUNDLE_BYTES, TextBundleError } from "./textbundle";

const STORED = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "mp4", "mov", "pdf", "zip", "textpack"]);

// Sync zip APIs stay on the main thread. fflate's async APIs spawn a Worker,
// which the iOS webview does not allow.
export function packZip(files: Map<string, Uint8Array>): Uint8Array {
	const zippable: Zippable = {};
	for (const [name, data] of files) {
		const ext = name.split(".").pop()?.toLowerCase() ?? "";
		const level = STORED.has(ext) ? 0 : 6;
		zippable[name] = [data, { level }];
	}
	try {
		return zipSync(zippable);
	} catch (error) {
		if (error instanceof TextBundleError) throw error;
		throw new TextBundleError("Couldn't create the TextPack.");
	}
}

export function unpackZip(data: Uint8Array): Map<string, Uint8Array> {
	if (data.byteLength > MAX_BUNDLE_BYTES) {
		throw new TextBundleError("This TextPack is larger than 150 MB, so it was not opened.");
	}
	let claimed = 0;
	let result;
	try {
		result = unzipSync(data, {
			filter(file) {
				claimed += file.originalSize;
				return claimed <= MAX_BUNDLE_BYTES;
			},
		});
	} catch (error) {
		if (error instanceof TextBundleError) throw error;
		throw new TextBundleError("This file is not a valid TextPack.");
	}
	if (claimed > MAX_BUNDLE_BYTES) {
		throw new TextBundleError("This TextPack is larger than 150 MB, so it was not opened.");
	}
	const map = new Map<string, Uint8Array>();
	let total = 0;
	for (const [name, bytes] of Object.entries(result)) {
		total += bytes.byteLength;
		if (total > MAX_BUNDLE_BYTES) {
			throw new TextBundleError("This TextPack is larger than 150 MB, so it was not opened.");
		}
		map.set(name, bytes);
	}
	return map;
}
