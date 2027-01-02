import { FileValue, MarkdownView, TFile, type App, type TAbstractFile } from "obsidian";
import { patch } from "./patch";
import { isBundleNote } from "./vault-store";

/*
 * A bundle's note is always text.md, so Obsidian would title it "text". These helpers show the
 * bundle's name instead in the tab, the view header and the inline title. The tab and header go
 * through MarkdownView.getDisplayText, which is public; the title elements are Obsidian internals,
 * so every access is guarded.
 */

/** The name to show for a bundle's note, such as "Trip notes" for Trip notes.textbundle/text.md. */
export function bundleTitle(file: TAbstractFile | null | undefined): string | null {
	if (!(file instanceof TFile) || !isBundleNote(file) || file.name.toLowerCase() !== "text.md" || !file.parent) return null;
	const name = file.parent.name.replace(/\.textbundle$/i, "").trim();
	return name || null;
}

interface TitledView {
	file: TFile | null;
	inlineTitleEl?: HTMLElement;
	titleEl?: HTMLElement;
	leaf: { updateHeader?: () => void };
}

/** Makes MarkdownView titles use the bundle's name. Returns a function that undoes it. */
export function patchDisplayText(): () => void {
	const proto = MarkdownView.prototype;
	const original = proto.getDisplayText;
	const patched = function (this: MarkdownView): string {
		return bundleTitle(this.file) ?? original.call(this);
	};
	proto.getDisplayText = patched;
	return () => {
		if (proto.getDisplayText === patched) proto.getDisplayText = original;
	};
}

/**
 * Names a bundle's note after its bundle where Obsidian lists files: bases, and smaller places
 * such as bookmarks and drag labels. They use TFile.getShortName, which isn't public. A base's
 * "file base name" property reads the file directly, so it's sent to "file name", which for a
 * note is the same thing. FileValue only exists in Obsidian 1.10 and later.
 */
export function patchFileNames(): () => void {
	const restoreShortName = patch(TFile.prototype as unknown as Record<string, unknown>, "getShortName", (original) => function (this: TFile): unknown {
		return bundleTitle(this) ?? original.call(this);
	});
	const values = typeof FileValue === "function" ? FileValue.prototype as unknown as Record<string, unknown> : {};
	const restoreBaseName = patch(values, "objectAccess", (original) => function (this: { file?: TFile }, key: string): unknown {
		const named = String(key).toLowerCase() === "basename" && bundleTitle(this.file) !== null;
		return original.call(this, named ? "name" : key);
	});
	return () => {
		restoreBaseName();
		restoreShortName();
	};
}

function titledViews(app: App): TitledView[] {
	return app.workspace.getLeavesOfType("markdown")
		.map((leaf) => leaf.view)
		.filter((view): view is MarkdownView => view instanceof MarkdownView)
		.map((view) => view as unknown as TitledView);
}

/**
 * Obsidian sets the inline title and header to the file's name after a rename, bypassing
 * getDisplayText, so put the bundle's name back. Titles being edited are left alone.
 */
export function refreshBundleTitles(app: App, useBundleNames = true): void {
	for (const view of titledViews(app)) {
		const title = useBundleNames ? bundleTitle(view.file) : null;
		const shown = title ?? view.file?.basename;
		if (!shown) continue;
		for (const element of [view.inlineTitleEl, view.titleEl]) {
			if (element && element.ownerDocument.activeElement !== element && element.getText() !== shown) element.setText(shown);
		}
		try {
			view.leaf.updateHeader?.();
		} catch {
			// Only cosmetic.
		}
	}
}

/**
 * Before Obsidian saves an edited title of a bundle's note: if the title still shows the bundle's
 * name, swap in "text" so Obsidian sees no change and doesn't rename the note. A new name is left
 * for Obsidian to save; the plugin then renames the bundle to match.
 */
export function guardTitleSave(app: App, target: EventTarget | null): void {
	if (!(target instanceof HTMLElement)) return;
	for (const view of titledViews(app)) {
		if (target !== view.inlineTitleEl && target !== view.titleEl) continue;
		const title = bundleTitle(view.file);
		if (!title || !view.file) return;
		if (target.getText().trim() === title) target.setText(view.file.basename);
		// Show the bundle's name again once Obsidian has handled the save or cancel.
		window.setTimeout(() => refreshBundleTitles(app), 0);
		return;
	}
}
