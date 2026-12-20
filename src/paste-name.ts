import { extensionOf, sanitizeSegment } from "./paths";

const GENERIC = new Set([
	"",
	"image.png",
	"image.jpeg",
	"image.jpg",
	"image.gif",
	"image.webp",
	"image.heic",
	"blob",
	"pasted.png",
]);

const MIME_EXT: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
	"image/heic": "heic",
	"image/heif": "heif",
	"image/svg+xml": "svg",
	"application/pdf": "pdf",
};

export interface PasteFileInfo {
	name: string;
	type: string;
}

export function pasteStamp(date: Date): string {
	const pad = (value: number): string => String(value).padStart(2, "0");
	return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function assetNameForPaste(file: PasteFileInfo, stamp: string, index: number): string {
	const raw = file.name.trim();
	if (!GENERIC.has(raw.toLowerCase())) return sanitizeSegment(raw);
	const ext = MIME_EXT[file.type.toLowerCase()] ?? extensionOf(raw) ?? "bin";
	const suffix = index === 0 ? "" : `-${index + 1}`;
	return sanitizeSegment(`Pasted image ${stamp}${suffix}.${ext}`);
}
