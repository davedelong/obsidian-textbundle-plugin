import { assetKey, formatAssetLink, listReferences, type MarkdownReference, replaceSpans } from "./links";
import { baseName, sanitizeSegment, uniqueName } from "./paths";

export interface AssetResolution {
	kind: "asset" | "skip" | "missing";
	id?: string;
	filename?: string;
}

export interface PlannedAsset {
	id: string;
	filename: string;
}

export function buildExportedMarkdown(
	markdown: string,
	resolve: (ref: MarkdownReference) => AssetResolution,
	reservedBasenames: Iterable<string> = [],
): { markdown: string; assets: PlannedAsset[]; missing: number } {
	const used = new Set<string>();
	for (const name of reservedBasenames) used.add(name.toLowerCase());
	const idToName = new Map<string, string>();
	const assets: PlannedAsset[] = [];
	const spans: { start: number; end: number; text: string }[] = [];
	let missing = 0;
	for (const ref of listReferences(markdown)) {
		const resolution = resolve(ref);
		if (resolution.kind === "missing") {
			missing++;
			continue;
		}
		if (resolution.kind !== "asset" || !resolution.id || !resolution.filename) continue;
		let filename = idToName.get(resolution.id);
		if (!filename) {
			filename = allocateFilename(resolution.filename, used);
			idToName.set(resolution.id, filename);
			assets.push({ id: resolution.id, filename });
		}
		spans.push({
			start: ref.start,
			end: ref.end,
			text: formatAssetLink(filename, ref.alias, ref.embed),
		});
	}
	return { markdown: replaceSpans(markdown, spans), assets, missing };
}

export function rewriteAssetReferences(
	markdown: string,
	replace: (key: string, ref: MarkdownReference) => string | null,
): { markdown: string; missing: string[] } {
	const spans: { start: number; end: number; text: string }[] = [];
	const missing: string[] = [];
	for (const ref of listReferences(markdown)) {
		const key = assetKey(ref.target);
		if (!key) continue;
		const text = replace(key, ref);
		if (text === null) {
			missing.push(key);
			continue;
		}
		spans.push({ start: ref.start, end: ref.end, text });
	}
	return { markdown: replaceSpans(markdown, spans), missing };
}

function allocateFilename(preferred: string, used: Set<string>): string {
	const flat = baseName(preferred);
	return uniqueName(sanitizeSegment(flat), used);
}

export function keptAssetBasenames(
	existing: Iterable<string>,
	referencedFullPaths: Iterable<string>,
	bundleFolder: string,
): string[] {
	const referenced = new Set<string>();
	for (const path of referencedFullPaths) referenced.add(path.toLowerCase());
	const prefix = `${bundleFolder}/assets/`.toLowerCase();
	const kept: string[] = [];
	for (const name of existing) {
		const full = `${prefix}${name.toLowerCase()}`;
		if (referenced.has(full)) continue;
		kept.push(baseName(name));
	}
	return kept;
}

export function pathUnderAssets(bundleFolder: string, filePath: string): string | null {
	const root = `${bundleFolder}/assets/`;
	if (filePath.toLowerCase().startsWith(root.toLowerCase())) return filePath.slice(root.length);
	return null;
}
