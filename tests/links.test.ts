import assert from "node:assert/strict";
import { test } from "node:test";
import { assetKey, formatAssetLink, listReferences } from "../src/links";
import { buildExportedMarkdown, rewriteAssetReferences } from "../src/plan";
import type { FileIndex } from "../src/resolve";
import { resolveReference } from "../src/resolve";

test("reads markdown, wikilink, and html asset references", () => {
	const markdown = [
		"![Diagram](assets/diagram.png)",
		"![](<assets/my file.png>)",
		"![[shot.png|300]]",
		"[Spec](assets/spec.pdf)",
		'<img src="assets/pic.png" alt="Pic">',
	].join("\n");
	const refs = listReferences(markdown);
	assert.deepEqual(
		refs.map((ref) => ({ kind: ref.kind, embed: ref.embed, target: ref.target, alias: ref.alias })),
		[
			{ kind: "markdown", embed: true, target: "assets/diagram.png", alias: "Diagram" },
			{ kind: "markdown", embed: true, target: "assets/my file.png", alias: null },
			{ kind: "wikilink", embed: true, target: "shot.png", alias: "300" },
			{ kind: "markdown", embed: false, target: "assets/spec.pdf", alias: "Spec" },
			{ kind: "html", embed: true, target: "assets/pic.png", alias: "Pic" },
		],
	);
});

test("ignores fenced code, inline code, comments, frontmatter, and escapes", () => {
	const markdown = [
		"---",
		"cover: assets/hidden.png",
		"---",
		"",
		"Use `![](assets/code.png)` inline.",
		"",
		"```md",
		"![](assets/fenced.png)",
		"```",
		"",
		"<!-- ![](assets/comment.png) -->",
		"",
		"\\![[assets/escaped.png]]",
		"",
		"![](https://example.com/a.png)",
	].join("\n");
	const refs = listReferences(markdown);
	assert.equal(refs.length, 1);
	assert.equal(refs[0]?.target, "https://example.com/a.png");
});

test("decodes asset keys and formats links that round-trip", () => {
	assert.equal(assetKey("./assets/my%20file.png"), "my file.png");
	assert.equal(assetKey("Assets/nested/a.png"), "nested/a.png");
	assert.equal(assetKey("../assets/a.png"), null);
	assert.equal(assetKey("https://example.com/assets/a.png"), null);
	const link = formatAssetLink("my file.png", "A]b", true);
	assert.equal(link, "![A\\]b](assets/my%20file.png)");
	assert.equal(assetKey("assets/my%20file.png"), "my file.png");
});

test("export rewrites resolved files once and leaves notes alone", () => {
	const index = indexOf([
		{ path: "img/diagram.png", name: "diagram.png", extension: "png" },
		{ path: "Other.md", name: "Other.md", extension: "md" },
	]);
	const source = ["![[diagram.png|Diagram]]", "![[diagram.png]]", "![[Other]]", "![[missing.pdf]]"].join("\n");
	const planned = buildExportedMarkdown(source, (ref) => resolveReference(ref, "Note.md", index, null));
	assert.equal(planned.missing, 1);
	assert.deepEqual(planned.assets, [{ id: "img/diagram.png", filename: "diagram.png" }]);
	assert.equal(planned.markdown.split("\n")[0], "![Diagram](assets/diagram.png)");
	assert.equal(planned.markdown.split("\n")[1], "![](assets/diagram.png)");
	assert.equal(planned.markdown.split("\n")[2], "![[Other]]");
	assert.match(planned.markdown, /missing\.pdf/);
});

test("import rewrites assets and reports missing ones", () => {
	const source = "See ![A](assets/a.png) and ![B](assets/missing.png).";
	const result = rewriteAssetReferences(source, (key) => (key === "a.png" ? "![[a.png]]" : null));
	assert.equal(result.markdown, "See ![[a.png]] and ![B](assets/missing.png).");
	assert.deepEqual(result.missing, ["missing.png"]);
});

test("two attachments with the same name get distinct asset names", () => {
	const index = indexOf([
		{ path: "one/a.png", name: "a.png", extension: "png" },
		{ path: "two/a.png", name: "a.png", extension: "png" },
	]);
	const planned = buildExportedMarkdown("![](one/a.png)\n![](two/a.png)\n", (ref) => resolveReference(ref, "Note.md", index, null));
	assert.deepEqual(
		planned.assets.map((asset) => asset.filename),
		["a.png", "a 2.png"],
	);
});

function indexOf(files: { path: string; name: string; extension: string }[]): FileIndex {
	const byPath = new Map(files.map((file) => [file.path.toLowerCase(), file]));
	return {
		getByPath(path) {
			return byPath.get(path.toLowerCase()) ?? null;
		},
		getByLinkpath(linkpath) {
			const lower = linkpath.toLowerCase();
			return (
				files.find((file) => file.name.toLowerCase() === lower || file.path.toLowerCase() === lower || file.name.toLowerCase() === `${lower}.md`) ??
				null
			);
		},
	};
}

test("matches links to TextBundles", async () => {
	const { bundleLinkFromNoteLink, bundleLinkpath, pickBundlePath } = await import("../src/bundle-linkpath");
	assert.equal(bundleLinkpath("Trip notes.textbundle"), "Trip notes.textbundle");
	assert.equal(bundleLinkpath("Trips/Trip notes.TextBundle/"), "Trips/Trip notes.TextBundle");
	assert.equal(bundleLinkpath(".textbundle"), null);
	assert.equal(bundleLinkpath("Trip notes"), null);
	const bundles = ["Trips/Trip notes.textbundle", "Archive/Trip notes.textbundle", "Solo.textbundle"];
	assert.equal(pickBundlePath("Solo.textbundle", "Notes/a.md", bundles), "Solo.textbundle");
	assert.equal(pickBundlePath("trip notes.textbundle", "Archive/a.md", bundles), "Archive/Trip notes.textbundle");
	assert.equal(pickBundlePath("Trip notes.textbundle", "Notes/a.md", bundles), "Trips/Trip notes.textbundle");
	assert.equal(pickBundlePath("Trips/Trip notes.textbundle", "Notes/a.md", bundles), "Trips/Trip notes.textbundle");
	assert.equal(pickBundlePath("../Trips/Trip notes.textbundle", "Notes/a.md", bundles), "Trips/Trip notes.textbundle");
	assert.equal(pickBundlePath("Missing.textbundle", "a.md", bundles), null);
	assert.equal(bundleLinkFromNoteLink("Trips/Trip notes.textbundle/text"), "Trips/Trip notes.textbundle");
	assert.equal(bundleLinkFromNoteLink("../Trip notes.textbundle/text.md"), "../Trip notes.textbundle");
	assert.equal(bundleLinkFromNoteLink("text"), null);
});
