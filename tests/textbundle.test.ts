import assert from "node:assert/strict";
import { test } from "node:test";
import { assetNameForPaste } from "../src/paste-name";
import { prepareBundleForEditing, readBundle, writeBundle } from "../src/store";
import { bundleFromEntries, createInfo, encodeInfo, parseInfo, TextBundleError } from "../src/textbundle";
import { packZip, unpackZip } from "../src/zip";
import { encodeUtf8 } from "../src/paths";
import { MemoryStore } from "./memory-store";

test("keeps the creator of a bundle another app made", () => {
	const foreign = parseInfo(JSON.stringify({
		version: 2,
		creatorIdentifier: "com.example.writer",
		creatorURL: "file:///Applications/Writer.app",
	}));
	const kept = parseInfo(encodeInfo(createInfo({ previous: foreign })));
	assert.equal(kept.creatorIdentifier, "com.example.writer");
	assert.equal(kept.creatorURL, "file:///Applications/Writer.app");

	const urlOnly = parseInfo(JSON.stringify({ version: 1, creatorURL: "file:///Applications/Writer.app" }));
	const keptURL = parseInfo(encodeInfo(createInfo({ previous: urlOnly })));
	assert.equal(keptURL.creatorURL, "file:///Applications/Writer.app");
	assert.equal(keptURL.creatorIdentifier, undefined);
});

test("claims bundles with no creator, and ones this plugin made earlier", () => {
	const fresh = parseInfo(encodeInfo(createInfo()));
	assert.equal(fresh.creatorIdentifier, "com.davedelong.obsidian.textbundle");
	assert.equal(fresh.creatorURL, "https://obsidian.md");

	const anonymous = parseInfo(encodeInfo(createInfo({ previous: parseInfo(JSON.stringify({ version: 2 })) })));
	assert.equal(anonymous.creatorIdentifier, "com.davedelong.obsidian.textbundle");

	const earlier = parseInfo(JSON.stringify({ version: 2, creatorIdentifier: "md.obsidian.textbundle", creatorURL: "https://obsidian.md" }));
	const updated = parseInfo(encodeInfo(createInfo({ previous: earlier })));
	assert.equal(updated.creatorIdentifier, "com.davedelong.obsidian.textbundle");
});

test("replaces the identifier earlier versions wrote", () => {
	const old = parseInfo(JSON.stringify({ version: 2, "md.obsidian.textbundle": { version: 1 } }));
	const encoded = parseInfo(encodeInfo(createInfo({ previous: old })));
	assert.equal("md.obsidian.textbundle" in encoded.extra, false);
	assert.deepEqual(encoded.extra["com.davedelong.obsidian.textbundle"], { version: 1 });
});

test("parses a bundle, keeps foreign metadata, and round-trips through a folder", async () => {
	const info = parseInfo(
		JSON.stringify({
			version: 2,
			type: "net.daringfireball.markdown",
			transient: false,
			"com.example.writer": { version: 3, theme: "quiet" },
		}),
	);
	assert.equal(info.extra["com.example.writer"] && (info.extra["com.example.writer"] as { theme: string }).theme, "quiet");
	const next = createInfo({ sourceURL: "obsidian://open?vault=Vault&file=Note.md", previous: info });
	const encoded = parseInfo(encodeInfo(next));
	assert.equal((encoded.extra["com.example.writer"] as { theme: string }).theme, "quiet");
	assert.equal(encoded.creatorIdentifier, "com.davedelong.obsidian.textbundle");
	assert.deepEqual(encoded.extra["com.davedelong.obsidian.textbundle"], { version: 1 });

	const store = new MemoryStore();
	const bundle = {
		info: next,
		text: "Hello ![A](assets/a.png)\n",
		textExtension: "md",
		assets: new Map([["a.png", encodeUtf8("png")]]),
	};
	await writeBundle(store, "Notes/Hello.textbundle", bundle);
	const read = await readBundle(store, "Notes/Hello.textbundle");
	assert.equal(read.text, bundle.text);
	assert.equal(read.info.type, "net.daringfireball.markdown");
	assert.deepEqual(read.assets.get("a.png"), encodeUtf8("png"));
	assert.equal(store.files.has("Notes/Hello.textbundle/text.md"), true);
	assert.equal(store.files.has("Notes/Hello.textbundle/assets/a.png"), true);
});

test("accepts a zipped bundle nested in one folder and text.markdown", async () => {
	const entries = new Map<string, Uint8Array>([
		["My Note.textbundle/info.json", encodeUtf8(encodeInfo(createInfo()))],
		["My Note.textbundle/text.markdown", encodeUtf8("# Title\n")],
		["My Note.textbundle/assets/pic.png", encodeUtf8("img")],
		["My Note.textbundle/__MACOSX/junk", encodeUtf8("nope")],
	]);
	const packed = await packZip(entries);
	const bundle = bundleFromEntries(await unpackZip(packed));
	assert.equal(bundle.text, "# Title\n");
	assert.equal(bundle.textExtension, "markdown");
	assert.equal(bundle.assets.get("pic.png") !== undefined, true);
	assert.equal([...bundle.assets.keys()].some((name) => name.includes("MACOSX")), false);
});

test("rejects unsafe paths, rtf, and bundles without metadata", () => {
	assert.throws(
		() => bundleFromEntries(new Map([["../info.json", encodeUtf8("{}")]])),
		(error: unknown) => error instanceof TextBundleError,
	);
	assert.throws(
		() =>
			bundleFromEntries(
				new Map([
					["info.json", encodeUtf8(encodeInfo(createInfo()))],
					["text.rtf", encodeUtf8("rtf")],
				]),
			),
		(error: unknown) => error instanceof TextBundleError && /RTF/.test(error.message),
	);
	assert.throws(
		() => bundleFromEntries(new Map([["text.md", encodeUtf8("hi")]])),
		(error: unknown) => error instanceof TextBundleError && /info.json/.test(error.message),
	);
});

test("prepare renames text.markdown so Obsidian can edit the bundle", async () => {
	const store = new MemoryStore();
	await store.write("Demo.textbundle/info.json", encodeInfo(createInfo()));
	await store.write("Demo.textbundle/text.markdown", "Body\n");
	const prepared = await prepareBundleForEditing(store, "Demo.textbundle");
	assert.equal(prepared.textPath, "Demo.textbundle/text.md");
	assert.equal(prepared.renamedFrom, "text.markdown");
	assert.equal(store.files.has("Demo.textbundle/text.markdown"), false);
	const text = new TextDecoder().decode(store.files.get("Demo.textbundle/text.md"));
	assert.equal(text, "Body\n");
	assert.equal(store.dirs.has("Demo.textbundle/assets"), true);
});

test("paste names keep real file names and timestamp generic screenshots", () => {
	assert.equal(assetNameForPaste({ name: "Sketch.png", type: "image/png" }, "20261026093000", 0), "Sketch.png");
	assert.equal(assetNameForPaste({ name: "image.png", type: "image/png" }, "20261026093000", 0), "Pasted image 20261026093000.png");
	assert.equal(assetNameForPaste({ name: "", type: "image/jpeg" }, "20261026093000", 1), "Pasted image 20261026093000-2.jpg");
});
