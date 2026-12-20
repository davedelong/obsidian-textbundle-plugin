import { toArrayBuffer } from "./paths";

export async function shareBytes(filename: string, bytes: Uint8Array): Promise<"shared" | "downloaded" | "cancelled"> {
	const file = new File([toArrayBuffer(bytes)], filename, { type: "application/zip" });
	if (canShareFile(file)) {
		try {
			await navigator.share({ files: [file], title: filename });
			return "shared";
		} catch (error) {
			if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
		}
	}
	downloadFile(file);
	return "downloaded";
}

function canShareFile(file: File): boolean {
	if (typeof navigator.share !== "function") return false;
	if (typeof navigator.canShare !== "function") return true;
	try {
		return navigator.canShare({ files: [file] });
	} catch {
		return false;
	}
}

function downloadFile(file: File): void {
	const url = URL.createObjectURL(file);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = file.name;
	anchor.className = "textbundle-file-input";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
