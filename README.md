# TypeCast 0.29.1

**Website and download:** https://crotalus65.github.io/TypeCast/

A font manager for Windows, for people with a large font library. TypeCast does four things:

- **Curate and categorize.** Point it at your font folders and tag families, single files or whole folders. It never moves or renames your files on its own.
- **Inspect.** See any font in your own words, as a full paragraph at true size, with all of its styles, characters and OpenType features, or as a printed sheet. The font doesn't have to be on.
- **Keep the same fonts on everywhere.** One switch turns a font on or off on all your PCs, through one folder in OneDrive, kDrive or another sync app.
- **Clean up.** Find what is wrong with the fonts that Windows has installed, such as doubles, leftover entries and damaged files, and fix what you check, with Undo.

## Credit

**TypeCast is a modified version of [ZFontManager](https://github.com/TheHolyOneZ/ZFontManager) by [TheHolyOneZ](https://github.com/TheHolyOneZ) and [its contributors](https://github.com/TheHolyOneZ/ZFontManager/graphs/contributors).** Without their work there would be no TypeCast. This repository is a fork, so their full history is in it.

The original runs on Linux, Windows and macOS, speaks ten languages, and does much more, such as browsing and downloading free fonts and working with Photoshop and Affinity. If you want any of that, [get ZFontManager](https://zsync.eu/zfontmanager/). TypeCast is for Windows only, in English only, and does less on purpose.

TypeCast is not an official release of ZFontManager. It was last changed on December 31, 2026, and doesn't include the changes in ZFontManager 0.21.2 or later. Please report problems with TypeCast [here](https://github.com/Crotalus65/TypeCast/issues), not to the original project.

[Crotalus65](https://github.com/Crotalus65) directs this version. The changes were written by AI assistants: Claude, ChatGPT and Kimi.

TypeCast is free software under the GNU General Public License, version 3, like the original. See [LICENSE](LICENSE) and [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## Download

**[Get the latest release](https://github.com/Crotalus65/TypeCast/releases/latest)** and pick `TypeCast-<version>-Windows-x64-portable.zip`. It is about 8 MB and there is no installer.

1. Extract the whole ZIP to a folder on a local drive that you can write to. Keep `TypeCast.exe`, `WebView2Loader.dll` and `portable.txt` together.
2. Run `TypeCast.exe` and add the folder where you keep your fonts.
3. The program is not code-signed, so Windows may show "Windows protected your PC" the first time. Choose **More info**, then **Run anyway**. The release page lists SHA-256 checksums.

TypeCast needs 64-bit Windows and the Microsoft Edge WebView2 Runtime, which is part of Windows 11 and of up-to-date Windows 10 PCs. [README.txt](README.txt) is the manual, and says how to upgrade from an earlier version.

## Changes in 0.29.1

**Right-clicking in a text box** now offers only the usual editing commands, such as Undo, Cut, Copy, Paste and Select all. Before, the browser engine added its own, such as Emoji and Import passwords. Selected text offers Copy.

## Changes in 0.29.0

**Clean fonts**, above Settings in the sidebar, opens a window that looks at the fonts that Windows has installed and at its two font folders, and lists what is wrong:

- **Safe to fix**, checked in advance: entries for files that are gone, damaged files, a font installed twice and spare copies of installed fonts.
- **You choose**, never checked in advance: two versions of a font, a family installed as TrueType and OpenType or as variable and separate styles, a font installed from a passing place such as Downloads, a font that Windows hasn't loaded and fonts that another program brought. The files are shown side by side, each in its own letters.
- **For your information**: missing fonts of Windows, files that aren't installed, substitutions and old font formats. Nothing there is changed.

Nothing changes until you have seen the list of changes and confirmed it. Files that a fix takes away go to a quarantine, and **Undo last fix** puts entries and files back. Changes to the list for all users need Windows' approval. TypeCast itself keeps running without administrator rights.

Under **Tools** you can check a folder of fonts before installing them, find doubles in a folder, and clear the font caches of Windows, GIMP and Inkscape.

The cleaner leaves alone the fonts that came with Windows, Adobe's fonts, the synced folder and fonts that you have switched off in TypeCast.

## Changes in 0.28.0

**Active** takes the place of **On** in the sidebar, and lists every font that other apps can use on the PC. On left out all fonts in `C:\Windows\Fonts`, also those that another font manager had put there. Your own fonts come first, then those of other programs, then those of Windows. A font that you turn off there leaves the list, so a message offers Undo.

**OS** in red marks the fonts that are part of Windows and can't be turned off. Fonts that another program installed for all users say **Other program** instead. TypeCast can't turn those off either, but you can move them. The filter has a button for each kind, and [README.txt](README.txt) describes how to move fonts over from another font manager.

**Hide**, next to Sample, rolls up the sample of a font that you have to keep but don't want to look at. The name, the tags and the switch stay. It is a tag called Hidden, so it is the same on all your PCs, is part of the backup and can be clicked in the sidebar. A font with only that tag still counts as untagged.

## Changes in 0.27.2

This version only fixes problems. Install it on every PC: a PC with an earlier version can still lose tag changes that it makes itself.

- **Tags no longer get lost between PCs.** If two PCs changed tags before the synced folder had caught up, for example with one of them offline, the changes of one PC could disappear on both. Now both stay. If one PC removed a tag in that time, the tag can come back.
- **A spare copy of your data.** TypeCast keeps the version from before the last change of your tags, notes and settings, and offers it if the file is damaged. Before, TypeCast didn't start.
- **Names in English.** A font that has its names in several languages now shows the English ones, for example Verdana Bold instead of Verdana Negreta. If a family gets another name this way, its tags and its note go along. The first start reads all fonts again, so it takes longer once.
- **Damaged copies are replaced.** A font copy that was cut short, for example by a full disk, is written again, and no longer keeps the font from working on that PC.
- **Deleted fonts stay deleted.** If the synced folder or a font folder is a whole drive, TypeCast skips the Recycle Bin on it.
- **Undo after Turn off** is only offered for fonts that it can bring back. For the others, TypeCast says that they are in the Recycle Bin.
- **SmartScreen is off in TypeCast's window.** The browser engine uses it to check web addresses with Microsoft. TypeCast only shows its own pages, and is meant to stay offline.
- **All characters.** The details list every character of a font. Until now, they stopped at 4,096.
- **Show in File Explorer** works for files and folders with a comma in the name.
- **A faster character filter.** It reads each font file once per session, and not again after every switch or change.
- If your tags can't be loaded, the message stays on the screen.

## Changes in 0.27.1

**Families stand out.** The number of styles is now a button right next to the switch. All of these buttons line up in a column, so a row with one is a family and a row without one is a single font. In the compact list, only families have a number of styles, in bold.

## Changes in 0.27.0

**Sample.** A button on every font, and in the bar for the selected fonts, opens a paragraph in that font without turning it on. Type or paste the text, or take the first words of a text file. The point size is true to size, and the lines are as long as on a letter page with one-inch margins. The arrow keys go to the next font with the same text, size and style. The window has the checkbox and the switch of the font it shows.

**One paragraph for screen and paper.** Proof sheets print the paragraph from the Sample window at the same size and with the same line breaks, and shorten it if it is too long for the page. Until now the paragraph in the print window was a text of its own, at a fixed size, and forgotten when you closed it.

**Missing characters.** The Sample window and the proof sheets draw an empty box for a character that the font lacks. Until now the browser engine took it from another font.

**Fonts of the 1990s** often have the "symbol" encoding. A browser finds the letters in such a font, but not its curly quotes, dashes and other characters from 0x80 to 0x9F. TypeCast now shows those as well. Proof sheets no longer report every letter of the font as missing, the details list its characters, and the character filter finds it.

## Changes in 0.26.0

**One switch.** On means on, on every PC. Turning a font on copies its file to `<synced folder>\<family>\`. Turning it off sends that copy to the Recycle Bin, after a question if this PC knows of no other copy. Activation on one PC, activation until closing and the separate Synced folder screen are gone. Folder views show the real state of every font, and **On** lists what is on, with any file that needs attention.

**One selection.** A click opens a font and never selects it. The checkbox selects. The selection stays when you change folders, and the same bar acts on it everywhere. If it holds fonts that are not in the current list, the bar says which ones and where they are, and every action asks first: *All 5* or *Only the 3 here*. The selection ends once an action has gone through. This replaces ordinary selections, the tagging tray and Compare. The buttons on a font that isn't selected are about that font alone.

**Less of everything else.** Collections and favorites become tags once. Deleted files go to the Windows Recycle Bin. Compare, the Cards and waterfall views, cover images, specimen images, drag-in import and its library folder, sounds, themes, the tour, sidebar editing, the command palette and nine translations are gone, and with them the packages motion, gsap, rodio, zip and the autostart plugin.

**Faster and steadier.** Only new and changed font files are read again. The list stays on screen meanwhile. Start-up uses the results of the last session.

**Several PCs.**

- Tags are shared through the synced folder itself, in `TypeCast-Tags.json`. A sharing folder from an earlier version gets one last exchange.
- Choosing a synced folder makes TypeCast start with Windows, without a window. Only one copy runs per profile.
- TypeCast sets "Always keep on this device" for the synced folder, and requests online-only fonts in it instead of refusing them.
- A half-copied font waits until all of it has arrived.
- Fonts in your own folders that are online-only on a PC are counted instead of skipped in silence, and can be downloaded with one click.
- Changing to another folder, for example from OneDrive to kDrive, offers to copy the fonts over, with the subfolders they are in.

**Variable fonts** are called Variable instead of after their first weight, which often is Thin while the sample shows the regular weight. If a family has separate files as well, its switch uses those, so that apps don't list every style twice.

## Earlier versions

- 0.25: Compare tray, proof sheets for printing, tagging of several fonts at once, folder tags that move along to another drive.
- 0.24: first version called TypeCast. Tags for families, files and folders, and tag sharing.
- 0.23: local edition of ZFontManager. Online catalogs, downloads, browser links, Adobe and Affinity automation and editors removed. Synced folder added.

## Build from source on Windows

Use 64-bit Windows with a stable Rust toolchain, Visual Studio C++ build tools and a Windows SDK, Node.js 24 or newer, pnpm 10.33.0 and the WebView2 Runtime. Build dependencies must be available or cached. Run these commands in the project root.

```powershell
pnpm install --frozen-lockfile
pnpm build
cargo build --locked --release --manifest-path src-tauri/Cargo.toml
```

Copy `src-tauri\target\release\typecast.exe` to a new folder as `TypeCast.exe`. Put `portable.txt` next to it, with README.txt, LICENSE and THIRD-PARTY-NOTICES.txt, and the loader DLL if your toolchain needs it. Keep the `data` folder when you upgrade an existing copy.

The distributed executable was cross-compiled on Linux with Rust 1.97.1, the standard library built from its source, the `x86_64-pc-windows-gnu` target, MinGW-w64 and the release profile (optimization level 2, symbols stripped). Tauri generated the application resources. The GNU build needs WebView2Loader.dll beside the EXE. The included x64 loader comes from webview2-com-sys 0.39.1. A native MSVC build can link its loader statically.

## Checks

```powershell
pnpm test
cargo test --locked --manifest-path tests/sync-core/Cargo.toml
cargo test --locked --manifest-path tests/cleaner-core/Cargo.toml
npm ci --prefix tests/ui
node tests/ui/portable.cjs
cargo test --locked --lib --manifest-path src-tauri/Cargo.toml
```

Build the interface first.

- `pnpm test` covers the logic behind switches, selections, tags, folders, text files and proof sheets.
- `tests/sync-core` runs the reconciliation engine, the profile decoder and the tag exchange against temporary folders and a simulated registry, on Windows or Linux. Set `ZFM_TEST_FONT` to a TrueType file if Arial on Windows or DejaVu Sans on Linux is missing.
- `tests/cleaner-core` runs what the cleaner decides and how it changes and takes back, on made-up lists of fonts and against temporary folders, on Windows or Linux.
- `tests/ui` runs the production interface in a simulated page with a stand-in for Windows: first use, a selection across folders, the sample paragraph, families and single fonts, turning off and deleting, active fonts of other programs and of Windows, hiding, tags from two PCs, new family names, the character filter, an upgrade, changes from another PC and failures. Add part of a scenario's name to run only that one.
- The tests in `src-tauri` need Windows. They work in temporary folders, and with registry values that they remove again. Use a disposable account all the same.

## How it works

| Part | Where |
| --- | --- |
| Which fonts are on, families, what a switch sends | `src/lib/library.ts` |
| The selection, and what is out of sight | `src/lib/selection.ts` |
| Everything the interface knows, lists and filters | `src/state/fontStore.ts` |
| What the buttons do, with their questions | `src/state/actions.ts`, `src/state/synced.ts` |
| Tags, sharing and merging | `src/lib/tagBook.ts`, `src/state/tags.ts` |
| Which fonts are part of Windows | `src-tauri/src/shipped.rs` |
| The sample paragraph, and reading text files | `src/state/sample.ts`, `src/lib/sampleText.ts` |
| Characters that a font lacks | `src/lib/missing.ts` |
| Proof sheets | `src/lib/proofPage.ts`, `src-tauri/src/proof.rs` |
| Damaged fonts and old encodings, made readable in memory | `src-tauri/src/repair.rs` |
| Scanning, and the cache of earlier results | `src-tauri/src/scanner.rs`, `parser.rs`, `watched.rs` |
| Copying into and out of the synced folder | `src-tauri/src/synced_files.rs` |
| Keeping Windows in step with the synced folder | `src-tauri/src/sync_core.rs`, `synced.rs` |
| Registry, start-up entry, Recycle Bin | `src-tauri/src/registry.rs`, `startup.rs`, `bin.rs` |
| The cleaner's window | `src/clean/` |
| What is wrong with the installed fonts | `src-tauri/src/cleaner/analyze.rs`, `rules.rs` |
| Fixing, quarantine and Undo | `src-tauri/src/cleaner/apply.rs`, `commands.rs`, `helper.rs` |

`synced_files.rs` is the only code that writes fonts to the synced folder. It writes a temporary file and renames it, so that neither the sync app nor another PC ever sees half a font. The synchronizer treats the folder as read-only. It keeps one verified copy of each file under `%LOCALAPPDATA%\Microsoft\Windows\Fonts\ZFM-Local`, named after its SHA-256 digest, and registers that copy for the current user. A replacement is registered before the old copy is retired. If the folder is unavailable, the last copies stay on.

`scan_fonts` returns nothing but a revision if nothing changed. A font that is on can exist three times: in your library, in the synced folder and as the copy that Windows uses. `resolve` in `library.ts` turns those into one entry.

`C:\Windows\Fonts` holds the fonts of Windows and those that other programs installed for all users. `shipped.rs` calls a font part of Windows if the account TrustedInstaller owns the file, or if the file has a second name, as everything in the component store (WinSxS) does. If Windows doesn't answer, it counts as part of Windows.

A browser takes the characters that a font lacks from other fonts. So `missing.ts` puts a tiny font behind each one, with an empty box for every character. To find out what is missing, it measures the text twice, once with that font and once with one whose boxes are wider. `tools/missing-font.py` makes both.

The cleaner writes each change to a journal before it makes it, and Undo reads the journal backwards. A file is copied to the quarantine and the copy is compared before the original goes. Changes to `HKEY_LOCAL_MACHINE` and to `C:\Windows\Fonts` are made by a second copy of TypeCast that Windows asks you to approve. It does one job and ends. It only takes entries off the list for all users, sets aside files in `C:\Windows\Fonts` that didn't come with Windows, takes such changes back and clears the font caches. The window sends it names of problems from the last scan, not paths.

File handling is limited to local paths. Links, junctions, network drives and online-only files outside the synced folder are refused before they are opened. The interface can only navigate within itself, and TypeCast opens no network connections.

## Data and compatibility

- `data\state.json` has `"schema": 26`, as in 0.26.0. Before it changes a profile from an earlier version, TypeCast copies it to `data\state.before-0.26.json`. Collections, favorites and fields that TypeCast doesn't know stay in the file. `data\state.previous.json` is the version from before the last change. If you go back to it, the damaged file is kept as `data\state.damaged.json`. New in 0.27.0 are three settings: the sample paragraph, its size and the number of words. A text file itself is never copied.
- `data\scan-cache.json` can be deleted at any time.
- Hidden is an ordinary tag with the fixed id `hidden`. Earlier versions show it as a tag and don't roll anything up.
- `TypeCast-Tags.json` and tag exports are still version 1. New in 0.27.2 is `seen` in `TypeCast-Tags.json`: how many times each PC has written the file, under the PC's name. That shows whether a file includes a PC's own last change. Earlier versions ignore it. Library backups are version 3. All earlier versions can be imported, also from ZFontManager and Character Witness 0.3.
- Tag edits are merged against the last version that both sides agreed on, so removals travel too. If the same field changed on both sides, the local edit wins. A damaged or missing shared file is left alone until someone asks for a new one in Settings.
- Folder names and registry names from ZFontManager stay as they are, so existing fonts keep working.
- The cleaner keeps its records in `%LOCALAPPDATA%\TypeCast\Cleaner`, on each PC, not in the portable folder: what was fixed, the quarantine, the last 20 copies of the font lists as `.reg` files, and the problems you told it not to list again. **Clear cleaned fonts** empties the quarantine.

## What has been checked

The Windows program and its tests were cross-compiled. 70 JavaScript tests, 32 engine tests, 39 cleaner tests, 45 tests of the Windows code and 14 simulated interface scenarios pass. The tests of the Windows code ran under Wine 9.

The 0.29.1 change to the right-click menu works only with the Edge engine on real Windows, so it has not been tried there. Tests cover which entries it keeps.

For 0.29.0, the cleaner was run under Wine against a font list and folders with planted problems: it found them, fixed them and put everything back with Undo, and its window was walked through in Chrome against that code. Under Wine there is no real Windows approval prompt, and the helper ran without one.

For 0.27.1, the complete interface was also run in Chrome against the real Windows code under Wine: upgrades from 0.25.3 and 0.26.0, the Sample window and its switch, two PCs with a simulated sync app between them, changes made while offline, a move to another synced folder, printing, deleting, backup and files that change on disk. In those runs, a plain folder stood in for the Recycle Bin.

For the sample paragraph, the line breaks on the screen and on the page were compared for seven fonts at different sizes, and the list of missing characters was compared with the character tables of 295 fonts.

Still to be checked on a real Windows PC: the cleaner, above all what it reports on a PC in daily use, the approval prompt, and fixing and Undo. Also still to be checked: which fonts are marked OS and which Other program, Show in File Explorer with a comma in the name, the browser engine without SmartScreen, the window and the notification area icon in WebView2, the file picker of the Sample window, the print window and printers, the Recycle Bin, and OneDrive or kDrive with online-only files.
