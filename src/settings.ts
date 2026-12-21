import { PluginSettingTab, Setting } from "obsidian";
import type TextBundlePlugin from "./main";

export interface TextBundleSettings {
	exportLocation: "alongside" | "folder";
	exportFolder: string;
	importIntoSubfolder: boolean;
	openAfterImport: boolean;
	bundlesAsFiles: boolean;
	hideBundleExtensions: boolean;
	/** Bundles that differ from "Show TextBundles as files", by path: true shows one as a file, false as a folder. */
	bundleOverrides: Record<string, boolean>;
	/** What to do when files are pasted or dropped into a note that isn't in a TextBundle. */
	convertOnAddFiles: ConvertOnAddFiles;
}

export type ConvertOnAddFiles = "ask" | "always" | "never";

export const DEFAULT_SETTINGS: TextBundleSettings = {
	exportLocation: "alongside",
	exportFolder: "TextBundles",
	importIntoSubfolder: true,
	openAfterImport: true,
	bundlesAsFiles: true,
	hideBundleExtensions: true,
	bundleOverrides: {},
	convertOnAddFiles: "ask",
};

export class TextBundleSettingTab extends PluginSettingTab {
	constructor(private readonly plugin: TextBundlePlugin) {
		super(plugin.app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Export location")
			.setDesc("Where to save a TextBundle folder or TextPack file.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("alongside", "Next to the note")
					.addOption("folder", "In a folder")
					.setValue(this.plugin.settings.exportLocation)
					.onChange(async (value) => {
						this.plugin.settings.exportLocation = value === "folder" ? "folder" : "alongside";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Export folder")
			.setDesc("Used when export location is a folder. The path is inside the vault.")
			.addText((text) =>
				text
					.setPlaceholder("TextBundles")
					.setValue(this.plugin.settings.exportFolder)
					.onChange(async (value) => {
						this.plugin.settings.exportFolder = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Import attachments into a subfolder")
			.setDesc("Put files from an imported bundle in a folder named after the note.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.importIntoSubfolder).onChange(async (value) => {
					this.plugin.settings.importIntoSubfolder = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Open notes after import")
			.setDesc("Open the Markdown note created from a TextBundle or TextPack.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.openAfterImport).onChange(async (value) => {
					this.plugin.settings.openAfterImport = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Show TextBundles as files")
			.setDesc("In the file explorer, hide what's inside a .textbundle folder and open its note when you click it. Right-click a bundle to change just that one.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.bundlesAsFiles).onChange(async (value) => {
					this.plugin.settings.bundlesAsFiles = value;
					await this.plugin.saveSettings();
					this.plugin.applyBundleDisplay();
				}),
			);

		new Setting(containerEl)
			.setName("Hide TextBundle extensions")
			.setDesc("In the file explorer, show \"Note\" instead of \"Note.textbundle\" for bundles shown as single files. They're marked TB either way, and TextPacks TP.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.hideBundleExtensions).onChange(async (value) => {
					this.plugin.settings.hideBundleExtensions = value;
					await this.plugin.saveSettings();
					this.plugin.applyBundleDisplay();
				}),
			);

		new Setting(containerEl)
			.setName("When adding files to a regular note")
			.setDesc("Pasting or dropping files from outside the vault into a note that isn't in a TextBundle can turn the note into one, with the files in its assets folder.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("ask", "Ask")
					.addOption("always", "Always convert")
					.addOption("never", "Never convert")
					.setValue(this.plugin.settings.convertOnAddFiles)
					.onChange(async (value) => {
						this.plugin.settings.convertOnAddFiles = value === "always" || value === "never" ? value : "ask";
						await this.plugin.saveSettings();
					}),
			);
	}
}
