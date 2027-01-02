# TextBundle

Read and write [TextBundle](https://textbundle.org/spec/) and TextPack files in Obsidian on desktop and iOS.

A TextBundle is a folder (`Note.textbundle`) with `text.md`, `info.json`, and an `assets` folder. A TextPack is that same folder stored as a `.textpack` zip. The plugin uses Obsidian's vault API and a pure-JavaScript zip library, so it does not need Node.js or Electron and can run in the iOS app.

## Editing

Copy a `.textbundle` folder into the vault, then run **Open TextBundle**. The note inside is a normal Markdown file, so edits save back into the bundle on every device, including iPhone and iPad. Pasting or dropping images into that note stores them in `assets/` and inserts a TextBundle link where you pasted or dropped them.

A `.textpack` opens with two actions: **Unpack and edit** turns it into a TextBundle folder, and **Import as note** copies the text and attachments out into a normal note. **Pack TextBundle** writes a `.textpack` next to the folder. **Share note as TextPack** sends that zip through the system share sheet, which on iOS can hand it to Files, Mail, or another app.

**Convert to TextBundle**, in a note's right-click menu or the command palette, turns the note into a TextBundle in the same folder. The note moves into the bundle as `text.md`, so links to it from other notes are updated, and the images and files it embeds go into `assets/`. An attachment that no other note or canvas uses is moved into the bundle (the original goes to the trash Obsidian is set to use); one that something else also uses is copied, so the original stays for it.

Pasting or dropping files from outside the vault into a regular note asks whether to convert it first. **Convert** turns the note into a TextBundle as above and puts the new files in `assets/`, embedded where you pasted or dropped them. **Add normally** saves them the way Obsidian does, in your attachment folder. Tick **Don't ask again** to keep that choice, or set **When adding files to a regular note** in plugin settings to **Ask**, **Always convert** or **Never convert**; with Never convert, Obsidian handles the files itself.

**Export note as TextBundle** and **Export note as TextPack** package the active note and its embedded files. Linked notes stay as links. The export is saved next to the note, or into the folder set in plugin settings.

In the file explorer, a `.textbundle` folder shows as a single item: its contents are hidden, it sorts among the files instead of with the folders (by its note's dates when sorting by time), and clicking it opens the note inside (Cmd/Ctrl-click opens a new tab). Dropping files onto a bundle puts them in its `assets/` folder and embeds them at the end of its note: the files are copied in, and the originals stay where they are. Pasting while a bundle is selected in the file explorer does the same. Notes and folders can't be dropped into a bundle. Turn this off with **Show TextBundles as files** in plugin settings, or right-click one bundle and choose **Show as folder** or **Show as single file** to change just that one. Like other non-note files, a bundle shown as a single file is tagged with its type, **TB**, and a `.textpack` file is tagged **TP** instead of TEXTPACK. **Hide TextBundle extensions** shows a bundle shown as a single file, `Note.textbundle`, as `Note`; the full name comes back while you rename. Search, the quick switcher, and the graph still list the note inside as `text`.

The editor shows a bundle's name, not `text`, as the note's title, in its tab, and in the view header. Renaming the note from any of those renames the bundle instead: the note stays `text.md`, as the TextBundle format requires, and the bundle takes the new name. Bases list a bundle by its name too, in **file name** and **file base name**; its **folder** is still the bundle, since that's where the note is.

Links go to the bundle, not the note inside it: `[[Trip notes.textbundle]]` opens, previews, and embeds the bundle's note, and shows up in backlinks and the graph. The `[[` suggestions list a bundle by its name, links Obsidian writes for you (when you pick a suggestion, drag a note in, or rename a bundle) use that form, and Markdown-style links get the bundle's name as their text. A path such as `[[Trips/Trip notes.textbundle]]` picks between bundles with the same name. Older links to `Trip notes.textbundle/text` keep working. These links rely on the plugin: without it, Obsidian shows them as links to a note that doesn't exist.

In the right-click menu, the open, pack, import, export, and share actions are grouped under a **TextBundle** submenu. **Convert to TextBundle** and **Show as folder** / **Show as single file** stay in the main menu. A bundle shown as a single file gets a note's menu rather than a folder's: **New note**, **New folder**, and the other items that create something inside a folder are left out, and **Open in new tab** and **Open to the right** are added.

## Installing

Once TextBundle is listed in Obsidian's community plugins, install it from **Settings → Community plugins → Browse** on desktop, iPhone, or iPad.

To install it by hand, download `main.js`, `manifest.json`, and `styles.css` from a release and copy them into the vault at `.obsidian/plugins/textbundle/`. An iCloud vault can be filled in from a Mac. Then turn off Restricted mode and enable TextBundle. TextBundle needs Obsidian 1.6.6 or later.

## iOS

TextPack files can be chosen with **Import TextPack from file**. A TextBundle is a folder, and the iOS file picker cannot select one, so copy the `.textbundle` folder into the vault with the Files app, then use **Open TextBundle** or **Import bundle as note**.


## Build

```bash
npm install
npm test
npm run build
```

For desktop development, symlink this directory into a vault as `.obsidian/plugins/textbundle`, run `npm run dev`, and reload Obsidian.

## Releasing

1. Run `npm version patch` (or `minor` or `major`). This updates `package.json`, `manifest.json`, and `versions.json`, commits, and creates a tag such as `0.1.1`.
2. Push the commit and the tag: `git push && git push --tags`.
3. The release workflow builds, tests, and creates a draft release with `main.js`, `manifest.json`, and `styles.css` attached. Open the draft on GitHub and publish it.

The repository's **Settings → Actions → General → Workflow permissions** must be set to **Read and write permissions** for the workflow to create releases.

## Limits

RTF bundles are declined. Reference-style Markdown images are left unchanged. Export places newly collected attachments in `assets/` using their file names. Linked notes are not copied into the bundle. Bundle links are made to work by changing how Obsidian finds and writes links, which isn't part of its plugin API; a future Obsidian update could stop them resolving until the plugin is updated.
