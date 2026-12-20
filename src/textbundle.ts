import { decodeUtf8, encodeUtf8, extensionOf, stripBom } from "./paths";

export const CREATOR_IDENTIFIER = "com.davedelong.obsidian.textbundle";
/** The identifier earlier versions of this plugin wrote; replaced when a bundle is rewritten. */
const LEGACY_CREATOR_IDENTIFIER = "md.obsidian.textbundle";
export const CREATOR_URL = "https://obsidian.md";
export const MARKDOWN_UTI = "net.daringfireball.markdown";
export const RTF_UTI = "public.rtf";
export const MAX_BUNDLE_BYTES = 150 * 1024 * 1024;

const TEXT_RANK = ["md", "markdown", "mdown", "txt", "text", "fountain"];
const KNOWN_INFO_KEYS = new Set([
	"version",
	"type",
	"transient",
	"creatorURL",
	"creatorIdentifier",
	"sourceURL",
]);

export class TextBundleError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TextBundleError";
	}
}

export interface BundleInfo {
	version: number;
	type: string;
	transient: boolean;
	creatorURL?: string;
	creatorIdentifier?: string;
	sourceURL?: string;
	extra: Record<string, unknown>;
}

export interface TextBundle {
	info: BundleInfo;
	text: string;
	textExtension: string;
	/** Paths relative to `assets/`, using forward slashes. */
	assets: Map<string, Uint8Array>;
}

export function createInfo(options: { sourceURL?: string; previous?: BundleInfo } = {}): BundleInfo {
	const extra: Record<string, unknown> = { ...(options.previous?.extra ?? {}) };
	delete extra[LEGACY_CREATOR_IDENTIFIER];
	extra[CREATOR_IDENTIFIER] = { version: 1 };
	const info: BundleInfo = {
		version: 2,
		type: MARKDOWN_UTI,
		transient: false,
		...creatorOf(options.previous),
		extra,
	};
	if (options.sourceURL) info.sourceURL = options.sourceURL;
	return info;
}

/**
 * The spec's creator fields name the app that originally made the bundle, so a bundle another
 * app made keeps them when this plugin rewrites it. New bundles, and ones this plugin made
 * under its earlier identifier, get this plugin's.
 */
function creatorOf(previous: BundleInfo | undefined): Pick<BundleInfo, "creatorURL" | "creatorIdentifier"> {
	const identifier = previous?.creatorIdentifier;
	const foreign = (identifier !== undefined && identifier !== LEGACY_CREATOR_IDENTIFIER && identifier !== CREATOR_IDENTIFIER)
		|| (identifier === undefined && previous?.creatorURL !== undefined && previous.creatorURL !== CREATOR_URL);
	if (!previous || !foreign) return { creatorURL: CREATOR_URL, creatorIdentifier: CREATOR_IDENTIFIER };
	const kept: Pick<BundleInfo, "creatorURL" | "creatorIdentifier"> = {};
	if (previous.creatorURL !== undefined) kept.creatorURL = previous.creatorURL;
	if (identifier !== undefined) kept.creatorIdentifier = identifier;
	return kept;
}

export function encodeInfo(info: BundleInfo): string {
	const body: Record<string, unknown> = { ...info.extra };
	body.version = info.version;
	body.type = info.type;
	body.transient = info.transient;
	if (info.creatorURL) body.creatorURL = info.creatorURL;
	if (info.creatorIdentifier) body.creatorIdentifier = info.creatorIdentifier;
	if (info.sourceURL) body.sourceURL = info.sourceURL;
	return `${JSON.stringify(body, null, 2)}\n`;
}

export function parseInfo(raw: string): BundleInfo {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripBom(raw));
	} catch {
		throw new TextBundleError("This bundle's info.json is not valid JSON.");
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new TextBundleError("This bundle's info.json is not an object.");
	}
	const record = parsed as Record<string, unknown>;
	const version = record.version;
	if (version !== undefined && (typeof version !== "number" || !Number.isFinite(version))) {
		throw new TextBundleError("This bundle's info.json has an invalid version.");
	}
	const type = typeof record.type === "string" && record.type.length > 0 ? record.type : MARKDOWN_UTI;
	if (type === RTF_UTI) {
		throw new TextBundleError("This bundle contains RTF text, which can't be edited as Markdown.");
	}
	const extra: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(record)) {
		if (!KNOWN_INFO_KEYS.has(key)) extra[key] = value;
	}
	const info: BundleInfo = {
		version: typeof version === "number" ? version : 1,
		type,
		transient: record.transient === true,
		extra,
	};
	if (typeof record.creatorURL === "string") info.creatorURL = record.creatorURL;
	if (typeof record.creatorIdentifier === "string") info.creatorIdentifier = record.creatorIdentifier;
	if (typeof record.sourceURL === "string") info.sourceURL = record.sourceURL;
	return info;
}

export function bundleFromEntries(entries: Map<string, Uint8Array>): TextBundle {
	const normalized = normalizeEntries(entries);
	let total = 0;
	for (const bytes of normalized.values()) {
		total += bytes.byteLength;
		if (total > MAX_BUNDLE_BYTES) {
			throw new TextBundleError("This bundle is larger than 150 MB, so it was not opened.");
		}
	}
	const rootFiles: string[] = [];
	for (const name of normalized.keys()) {
		if (!name.includes("/")) rootFiles.push(name);
	}
	const infoName = rootFiles.find((name) => name.toLowerCase() === "info.json");
	if (!infoName) throw new TextBundleError("This bundle has no info.json file.");
	const infoBytes = normalized.get(infoName);
	if (!infoBytes) throw new TextBundleError("This bundle has no info.json file.");
	const info = parseInfo(decodeUtf8(infoBytes));
	const textName = chooseTextEntry(rootFiles);
	const textBytes = normalized.get(textName);
	if (!textBytes) throw new TextBundleError("This bundle has no text file.");
	const textExtension = (extensionOf(textName) ?? "md").toLowerCase();
	return {
		info,
		text: stripBom(decodeUtf8(textBytes)),
		textExtension,
		assets: collectAssets(normalized),
	};
}

export function bundleToEntries(bundle: TextBundle): Map<string, Uint8Array> {
	const entries = new Map<string, Uint8Array>();
	entries.set("info.json", encodeUtf8(encodeInfo(bundle.info)));
	entries.set("text.md", encodeUtf8(bundle.text));
	for (const [name, data] of bundle.assets) {
		assertSafeAssetName(name);
		entries.set(`assets/${name}`, data);
	}
	return entries;
}

export function chooseTextEntry(rootFiles: string[]): string {
	const candidates = rootFiles.filter((name) => {
		const base = name.toLowerCase();
		return base.startsWith("text.") && !base.endsWith(".ds_store");
	});
	if (candidates.length === 0) throw new TextBundleError("This bundle has no text file.");
	const rank = (name: string): number => {
		const ext = (extensionOf(name) ?? "").toLowerCase();
		const index = TEXT_RANK.indexOf(ext);
		return index === -1 ? TEXT_RANK.length : index;
	};
	candidates.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
	const chosen = candidates[0];
	if (!chosen) throw new TextBundleError("This bundle has no text file.");
	const ext = (extensionOf(chosen) ?? "").toLowerCase();
	if (ext === "rtf") {
		throw new TextBundleError("This bundle contains RTF text, which can't be edited as Markdown.");
	}
	return chosen;
}

function collectAssets(entries: Map<string, Uint8Array>): Map<string, Uint8Array> {
	const assets = new Map<string, Uint8Array>();
	for (const [name, data] of entries) {
		const parts = name.split("/");
		const head = parts[0];
		if (!head || parts.length < 2) continue;
		if (head.toLowerCase() !== "assets") continue;
		const key = parts.slice(1).join("/");
		if (!key || parts.some((part) => part === "..")) continue;
		assets.set(key, data);
	}
	if (assets.size > 0) return assets;
	for (const [name, data] of entries) {
		if (name.includes("/")) continue;
		if (isBundleMeta(name)) continue;
		assets.set(name, data);
	}
	return assets;
}

function isBundleMeta(name: string): boolean {
	const lower = name.toLowerCase();
	return lower === "info.json" || lower.startsWith("text.") || lower === ".ds_store";
}

function assertSafeAssetName(name: string): void {
	if (name.length === 0 || name.startsWith("/") || name.split("/").some((part) => part === "" || part === "." || part === "..")) {
		throw new TextBundleError("The bundle contains an unsafe attachment path.");
	}
}

function normalizeEntries(entries: Map<string, Uint8Array>): Map<string, Uint8Array> {
	const cleaned = new Map<string, Uint8Array>();
	for (const [raw, data] of entries) {
		const rel = raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
		if (!rel || rel.endsWith("/")) continue;
		const parts = rel.split("/");
		if (parts.some((part) => part === "" || part === "." || part === "..")) {
			throw new TextBundleError("The bundle contains an unsafe path.");
		}
		if (parts[0] === "__MACOSX") continue;
		const leaf = parts[parts.length - 1];
		if (leaf === ".DS_Store" || leaf === ".ds_store") continue;
		cleaned.set(parts.join("/"), data);
	}
	return stripSingleRoot(cleaned);
}

function stripSingleRoot(entries: Map<string, Uint8Array>): Map<string, Uint8Array> {
	const keys = [...entries.keys()];
	if (keys.some((key) => key.toLowerCase() === "info.json")) return entries;
	const roots = new Set<string>();
	for (const key of keys) {
		const root = key.split("/")[0];
		if (root) roots.add(root);
	}
	if (roots.size !== 1) return entries;
	const root = [...roots][0];
	if (!root) return entries;
	const prefix = `${root}/`;
	const hasNestedInfo = keys.some((key) => key.toLowerCase() === `${prefix.toLowerCase()}info.json`);
	if (!hasNestedInfo) return entries;
	const stripped = new Map<string, Uint8Array>();
	for (const [key, value] of entries) {
		if (key.startsWith(prefix)) stripped.set(key.slice(prefix.length), value);
	}
	return stripped;
}
