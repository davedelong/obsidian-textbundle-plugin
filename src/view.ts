import { FileView, TFile, type WorkspaceLeaf } from "obsidian";

export const VIEW_TYPE_TEXTPACK = "textbundle-pack";

export class TextPackView extends FileView {
	constructor(
		leaf: WorkspaceLeaf,
		private readonly actions: {
			unpack: (file: TFile) => Promise<void>;
			importAsNote: (file: TFile) => Promise<void>;
		},
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_TEXTPACK;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "TextPack";
	}

	async onOpen(): Promise<void> {
		this.render();
	}

	async onLoadFile(file: TFile): Promise<void> {
		await super.onLoadFile(file);
		this.render();
	}

	async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.render();
	}

	private render(): void {
		const container = this.contentEl;
		container.empty();
		container.addClass("textbundle-import-view");
		const file = this.file;
		container.createEl("h2", { text: file?.basename ?? "TextPack" });
		container.createEl("p", {
			text: "Unpack this TextPack into a TextBundle you can edit, or import it as a Markdown note.",
		});
		const row = container.createDiv({ cls: "textbundle-actions" });
		const unpack = row.createEl("button", { cls: "mod-cta", text: "Unpack and edit" });
		const importNote = row.createEl("button", { text: "Import as note" });
		if (!file) return;
		unpack.addEventListener("click", () => {
			void this.actions.unpack(file);
		});
		importNote.addEventListener("click", () => {
			void this.actions.importAsNote(file);
		});
	}
}
