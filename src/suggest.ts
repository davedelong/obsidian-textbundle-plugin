import { SuggestModal, type App } from "obsidian";

export interface VaultChoice {
	label: string;
	path: string;
}

export class ChoiceModal extends SuggestModal<VaultChoice> {
	constructor(
		app: App,
		private readonly choices: VaultChoice[],
		placeholder: string,
		private readonly onPick: (choice: VaultChoice) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getSuggestions(query: string): VaultChoice[] {
		const q = query.trim().toLowerCase();
		if (!q) return this.choices;
		return this.choices.filter((choice) => choice.label.toLowerCase().includes(q) || choice.path.toLowerCase().includes(q));
	}

	renderSuggestion(choice: VaultChoice, el: HTMLElement): void {
		el.createDiv({ text: choice.label });
		el.createDiv({ cls: "textbundle-suggest-path", text: choice.path });
	}

	onChooseSuggestion(choice: VaultChoice): void {
		this.onPick(choice);
	}
}
