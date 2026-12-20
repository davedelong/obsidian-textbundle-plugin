import { extensionOf, isExternalTarget, joinPath, parentPath, safeDecode } from "./paths";
import type { MarkdownReference } from "./links";
import type { AssetResolution } from "./plan";

export interface FileDesc {
	path: string;
	name: string;
	extension: string;
}

export interface FileIndex {
	getByPath(path: string): FileDesc | null;
	getByLinkpath(linkpath: string, sourcePath: string): FileDesc | null;
}

const NOTE_EXTENSIONS = new Set(["md", "markdown", "mdown"]);

export function resolveReference(
	ref: MarkdownReference,
	sourcePath: string,
	index: FileIndex,
	bundleFolder: string | null,
): AssetResolution {
	const target = safeDecode(ref.target.trim());
	if (!target || isExternalTarget(target) || target.startsWith("#")) return { kind: "skip" };

	if (bundleFolder) {
		const key = bundleAssetKey(target);
		if (key) {
			const inBundle = index.getByPath(joinPath(bundleFolder, "assets", key));
			if (inBundle) return asAsset(inBundle, sourcePath);
		}
	}

	const relative = resolveRelative(sourcePath, target);
	if (relative) {
		const direct = index.getByPath(relative);
		if (direct) return asAsset(direct, sourcePath);
	}

	const linked = index.getByLinkpath(stripLeadingDots(target), sourcePath);
	if (linked) return asAsset(linked, sourcePath);

	const ext = (extensionOf(target) ?? "").toLowerCase();
	if (!ext || NOTE_EXTENSIONS.has(ext)) return { kind: "skip" };
	return { kind: "missing" };
}

export function resolveRelative(sourcePath: string, target: string): string | null {
	const decoded = target.replace(/\\/g, "/");
	if (isExternalTarget(decoded) || decoded.startsWith("#")) return null;
	const base = parentPath(sourcePath).split("/").filter((segment) => segment.length > 0);
	const parts = [...base];
	for (const segment of decoded.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return null;
			parts.pop();
			continue;
		}
		parts.push(segment);
	}
	if (parts.length === 0) return null;
	return parts.join("/");
}

function asAsset(file: FileDesc, sourcePath: string): AssetResolution {
	if (file.path === sourcePath) return { kind: "skip" };
	if (NOTE_EXTENSIONS.has(file.extension.toLowerCase())) return { kind: "skip" };
	return { kind: "asset", id: file.path, filename: file.name };
}

function bundleAssetKey(target: string): string | null {
	const parts = target.replace(/\\/g, "/").replace(/^\.\//, "").split("/").filter((part) => part.length > 0 && part !== ".");
	if (parts.some((part) => part === "..")) return null;
	if ((parts[0] ?? "").toLowerCase() !== "assets" || parts.length < 2) return null;
	return parts.slice(1).join("/");
}

function stripLeadingDots(target: string): string {
	return target.replace(/^\.\//, "");
}
