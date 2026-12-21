import { Modal, Setting, type App } from "obsidian";

export interface ConvertAnswer {
	action: "convert" | "normal";
	/** Use this answer from now on instead of asking. */
	remember: boolean;
}

/**
 * Asks whether to turn a note into a TextBundle so that files being added to it go into the
 * bundle's assets folder. Resolves to null if the dialog is cancelled or closed.
 */
export function askToConvert(app: App, noteName: string, fileNames: string[]): Promise<ConvertAnswer | null> {
	return new Promise((resolve) => new ConvertPromptModal(app, noteName, fileNames, resolve).open());
}

class ConvertPromptModal extends Modal {
	private answer: ConvertAnswer | null = null;
	private remember = false;

	constructor(
		app: App,
		private readonly noteName: string,
		private readonly fileNames: string[],
		private readonly done: (answer: ConvertAnswer | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.titleEl.setText("Convert to TextBundle?");
		const files = this.fileNames.length === 1 ? this.fileNames[0] : `${this.fileNames.length} files`;
		contentEl.createEl("p", {
			text: `Convert "${this.noteName}" to a TextBundle and add ${files} to it? The note's other attachments go into the bundle too.`,
		});
		new Setting(contentEl)
			.setName("Don't ask again")
			.setDesc("You can change this in the plugin's settings.")
			.addToggle((toggle) => toggle.setValue(false).onChange((value) => {
				this.remember = value;
			}));
		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) => button.setButtonText("Add normally").onClick(() => this.finish("normal")))
			.addButton((button) => button.setButtonText("Convert").setCta().onClick(() => this.finish("convert")));
	}

	onClose(): void {
		this.contentEl.empty();
		this.done(this.answer);
	}

	private finish(action: ConvertAnswer["action"]): void {
		this.answer = { action, remember: this.remember };
		this.close();
	}
}
