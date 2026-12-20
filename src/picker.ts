import { bundleFromEntries, TextBundleError, type TextBundle } from "./textbundle";
import { unpackZip } from "./zip";

export function pickFiles(options: { directory?: boolean; accept?: string }): Promise<File[]> {
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.className = "textbundle-file-input";
		if (options.accept) input.accept = options.accept;
		if (options.directory) {
			input.multiple = true;
			input.setAttribute("webkitdirectory", "");
			input.setAttribute("directory", "");
		}
		let settled = false;
		let blurred = false;
		const finish = (files: File[]): void => {
			if (settled) return;
			settled = true;
			input.remove();
			resolve(files);
		};
		input.addEventListener("change", () => {
			finish(input.files ? Array.from(input.files) : []);
		});
		input.addEventListener("cancel", () => finish([]));
		window.addEventListener("blur", () => {
			blurred = true;
		}, { once: true });
		window.addEventListener("focus", () => {
			if (!blurred) return;
			window.setTimeout(() => {
				if (!input.files || input.files.length === 0) finish([]);
			}, 1000);
		}, { once: true });
		document.body.appendChild(input);
		input.click();
	});
}

export async function bundleFromPickedFiles(files: File[], directory: boolean): Promise<{ bundle: TextBundle; name: string }> {
	if (files.length === 0) throw new TextBundleError("No file was selected.");
	const named = files[0];
	if (!named) throw new TextBundleError("No file was selected.");
	const singleZip = files.length === 1 && isPackName(named.name);
	const hasFolder = files.some((file) => file.webkitRelativePath.includes("/"));
	if (directory && !hasFolder && !singleZip) {
		throw new TextBundleError(
			"That selection isn't a TextBundle folder. On iPhone and iPad, copy the .textbundle folder into the vault, then use Open TextBundle. A .textpack file can be imported directly.",
		);
	}
	if (singleZip || isPackName(named.name) && !hasFolder) {
		const bytes = new Uint8Array(await named.arrayBuffer());
		return { bundle: bundleFromEntries(await unpackZip(bytes)), name: displayName(named.name) };
	}
	const entries = new Map<string, Uint8Array>();
	for (const file of files) {
		const relative = file.webkitRelativePath || file.name;
		entries.set(relative, new Uint8Array(await file.arrayBuffer()));
	}
	const root = (named.webkitRelativePath || named.name).split("/")[0] ?? named.name;
	return { bundle: bundleFromEntries(entries), name: displayName(root) };
}

function isPackName(name: string): boolean {
	const lower = name.toLowerCase();
	return lower.endsWith(".textpack") || lower.endsWith(".zip");
}

function displayName(name: string): string {
	const leaf = name.split("/").pop() ?? name;
	const withoutExt = leaf.replace(/\.textbundle$/i, "").replace(/\.textpack$/i, "").replace(/\.zip$/i, "");
	return withoutExt.trim() || "Imported";
}
