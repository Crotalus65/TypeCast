// What the switches, the selection bar and the menus do.
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  computeFamilies,
  copyGroups,
  filesToPutBack,
  filesToTurnOff,
  filesToTurnOn,
  isDeletable,
  onlyInSynced,
  sourcePath,
  type Face,
} from "../lib/library";
import { ipc, type Change, type FileToAdd } from "../lib/ipc";
import { split, whereabouts } from "../lib/selection";
import { bytes, listed, named, number, plural } from "../lib/text";
import { toast } from "../design/primitives/Toast";
import { ask, confirm } from "./ask";
import { useFontStore, viewOf } from "./fontStore";
import { print, printView } from "./proofs";
import { chooseSynced, MANY } from "./synced";
import { tagFamilies } from "./tagDialog";

const store = useFontStore.getState;
const namesOf = (faces: Face[]) => [...new Set(faces.map((f) => f.family))];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const more = (failed: string[]) =>
  failed.slice(0, 3).join("\n") + (failed.length > 3 ? `\nand ${number(failed.length - 3)} more` : "");

/** Run one change to the synced folder with the families' switches on hold. */
async function change(names: string[], run: () => Promise<Change>): Promise<Change | null> {
  const hold = (on: boolean) => {
    const busy = new Set(store().busy);
    for (const name of names) if (on) busy.add(name); else busy.delete(name);
    useFontStore.setState({ busy });
  };
  hold(true);
  try {
    const done = await run();
    store().setSync(done.status);
    if (done.failed.length)
      toast.error(`${plural(done.failed.length, "file")} couldn't be changed`, more(done.failed));
    await store().rescan();
    return done;
  } catch (e) {
    toast.error("That didn't work.", message(e));
    await store().rescan();
    return null;
  } finally {
    hold(false);
  }
}
const familyFolder = (relative: string) => relative.split(/[\\/]/)[0];

/** Quiet leaves it to the switch itself to show that it worked. */
export async function turnOn(faces: Face[], quiet = false): Promise<boolean> {
  const files = filesToTurnOn(faces);
  if (!files.length) {
    toast.info("Nothing to turn on", "These fonts are on already, or are web fonts that Windows can't use.");
    return false;
  }
  const names = [...new Set(files.map((f) => f.family))];
  if (names.length > MANY) {
    const paths = new Set(files.map((f) => f.path));
    const size = faces.reduce((sum, f) => (paths.delete(f.previewPath ?? f.path) ? sum + f.fileSize : sum), 0);
    const sure = await confirm(
      `Turn on ${plural(names.length, "font")}?`,
      `${plural(files.length, "file")} (${bytes(size)}) will be copied into your synced folder, and turned on on every PC that uses it. Most apps get slow with this many fonts.`,
      "Turn on",
    );
    if (!sure) return false;
  }
  if (!store().syncStatus.path && !(await chooseSynced(true))) return false;
  const wasHere = [...new Set(faces.filter((f) => f.on === "here").map((f) => f.path))];
  const done = await change(names, () => ipc.turnOn(files));
  if (!done) return false;
  if (!quiet && done.failed.length < files.length)
    toast.success(
      `Turned on ${named(names)}`,
      "On your other PCs too, as soon as the folder has synced.",
      done.changed.length ? { label: "Undo", run: () => void undoOn(names, done.changed, wasHere) } : undefined,
    );
  return true;
}
async function undoOn(names: string[], added: string[], wasHere: string[]) {
  const files = added.map((relative) => ({ relative, family: familyFolder(relative) }));
  await change(names, () => ipc.turnOff(files, []));
  if (wasHere.length) await undoOff(names, [], wasHere);
}

export async function turnOff(faces: Face[], quiet = false): Promise<boolean> {
  const { fonts, here } = filesToTurnOff(faces);
  if (!fonts.length && !here.length) {
    toast.info("Nothing to turn off", "None of these fonts are on.");
    return false;
  }
  // The copy in the synced folder goes to the Recycle Bin. If this PC knows
  // of no other copy, that would be the last one in reach.
  const last = namesOf(onlyInSynced(faces));
  if (last.length) {
    const sure = await confirm(
      `Turn off ${named(last)}?`,
      `${listed(last)} ${last.length === 1 ? "is" : "are"} in the synced folder and nowhere else that TypeCast can see on this PC. The files go to the Recycle Bin.`,
      "Turn off",
    );
    if (!sure) return false;
  }
  const names = namesOf(faces);
  const restore = filesToPutBack(faces);
  const done = await change(names, () => ipc.turnOff(fonts, here));
  if (!done) return false;
  if (!quiet) {
    // Undo copies from your own files. Without one, only the Recycle Bin has it.
    const gone = last.length ? ` ${listed(last)} can only come back from the Recycle Bin.` : "";
    toast.success(
      `Turned off ${named(names)}`,
      (fonts.length ? "On all your PCs." : "On this PC.") + gone,
      restore.length || here.length
        ? { label: "Undo", run: () => void undoOff(names, restore, here) }
        : undefined,
    );
  }
  return true;
}
async function undoOff(names: string[], files: FileToAdd[], here: string[]) {
  if (here.length) await ipc.setFontsActive(here, true).catch((e) => toast.error("Couldn't undo.", message(e)));
  if (files.length) await change(names, () => ipc.turnOn(files));
  else await store().rescan();
}

export function flip(faces: Face[], on: boolean) {
  // In Active, a font leaves the list with its switch. So offer a way back.
  const leaves = store().nav.kind === "on";
  void (on ? turnOn(faces, true) : turnOff(faces, !leaves));
}

/** Two files claim to be the same font. Keep one of them on. */
export async function useInstead(face: Face, others: Face[]) {
  const on = others.filter((f) => f.on === "all" || f.on === "here");
  if (on.length && !(await turnOff(on, true))) return;
  if (face.on !== "all") await turnOn([face], true);
}

/** Files go to the Windows Recycle Bin, after a look at which ones. */
export async function deleteFiles(faces: Face[]): Promise<boolean> {
  const files = new Map(faces.filter(isDeletable).map((f) => [f.path, f]));
  if (!files.size) {
    toast.info("Nothing to delete", "Fonts in the Windows folder, and copies in the synced folder, stay.");
    return false;
  }
  const doomed = faces.filter((f) => files.has(f.path));
  const names = namesOf(doomed);
  // A font stays on if you keep an identical file somewhere else.
  const kept = new Set(
    store()
      .fonts.filter((f) => isDeletable(f) && !files.has(f.path))
      .map((f) => f.contentHash),
  );
  const ending = doomed.filter((f) => f.on === "here" || (f.on === "all" && !kept.has(f.contentHash)));
  const on = namesOf(ending);
  const sure = await confirm(
    `Delete ${named(names)}?`,
    `${plural(files.size, "file")} will go to the Windows Recycle Bin.` +
      (on.length ? ` ${listed(on)} ${on.length === 1 ? "is" : "are"} on, and will be turned off too.` : ""),
    "Delete",
    "danger",
    [...files.keys()],
  );
  if (!sure) return false;
  const off = filesToTurnOff(ending);
  if ((off.fonts.length || off.here.length) && !(await change(names, () => ipc.turnOff(off.fonts, off.here))))
    return false;
  try {
    const results = await ipc.deleteFonts([...files.keys()]);
    const failed = results.filter((r) => r.error).map((r) => `${r.path}: ${r.error}`);
    if (failed.length) toast.error(`${plural(failed.length, "file")} couldn't be deleted`, more(failed));
    const gone = results.length - failed.length;
    if (gone) toast.success(`${plural(gone, "file")} moved to the Recycle Bin`);
  } catch (e) {
    toast.error("Couldn't delete these fonts.", message(e));
  }
  await store().rescan();
  return true;
}

/** Single files from an older version that never had their folder added. */
export async function forget(faces: Face[]) {
  try {
    await ipc.forgetFonts([...new Set(faces.map((f) => f.path))]);
    await store().rescan();
  } catch (e) {
    toast.error("Couldn't change the list.", message(e));
  }
}

/** Sync apps keep files online until something asks for them. */
export async function download(paths: string[]) {
  const files = plural(paths.length, "font file");
  const sure = await confirm(
    `Download ${files}?`,
    "Your sync app downloads them and keeps them on this PC. They show up here one by one, as they arrive.",
    "Download",
  );
  if (!sure) return;
  try {
    const asked = await ipc.downloadFonts(paths);
    if (!asked) throw Error("Your sync app didn't take the request. Try “Always keep on this device” in File Explorer.");
    toast.success(`Asked your sync app for ${plural(asked, "font file")}`);
  } catch (e) {
    toast.error("Couldn't download these fonts.", message(e));
  }
}

export async function copyFiles(faces: Face[], name = ""): Promise<boolean> {
  const families = [...computeFamilies(faces).values()];
  const title = `Copy ${named(families.map((f) => f.name))} to a folder`;
  const dir = await open({ directory: true, title });
  if (typeof dir !== "string") return false;
  try {
    const report = await ipc.copyFonts(dir, name, copyGroups(families));
    if (report.failed.length)
      toast.error(`${plural(report.failed.length, "file")} couldn't be copied`, more(report.failed));
    if (report.files)
      toast.success(`Copied ${plural(report.files, "file")}`, report.folder, {
        label: "Show folder",
        run: () => reveal(report.folder),
      });
    return true;
  } catch (e) {
    toast.error("Couldn't copy these fonts.", message(e));
    return false;
  }
}

export async function exportList(faces: Face[], title = "Selected fonts") {
  const path = await save({
    defaultPath: `${title.replace(/[^\p{L}\p{N}]+/gu, "-")}.md`,
    title: "Save a list of these fonts",
    filters: [{ name: "Text", extensions: ["md", "txt"] }],
  });
  if (!path) return;
  const families = [...computeFamilies(faces).values()].sort((a, b) => a.name.localeCompare(b.name));
  const lines = families.flatMap((f) => [
    `## ${f.name}`,
    "",
    `- Styles: ${f.styles.map((s) => s.style).join(", ")}`,
    `- Format: ${f.formats.join(", ").toUpperCase()}${f.isVariable ? " (variable)" : ""}`,
    ...(f.foundry ? [`- Foundry: ${f.foundry}`] : []),
    "",
  ]);
  try {
    await ipc.writeTextFile(path, [`# ${title}`, "", ...lines].join("\n"));
    toast.success("List saved", path);
  } catch (e) {
    toast.error("Couldn't save the list.", message(e));
  }
}

export function reveal(path: string) {
  ipc.reveal(path).catch((e) => toast.error("Couldn't open File Explorer.", message(e)));
}
export function revealFace(face: Face) {
  reveal(sourcePath(face));
}
export function copyText(text: string, what: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${what} copied`))
    .catch((e) => toast.error("Couldn't copy.", message(e)));
}

// ---- Acting on the selection

/**
 * The ticked fonts. If some of them are out of view, say which and ask before
 * going on: they may be left over from another folder.
 */
async function chosen(verb: string): Promise<Face[] | null> {
  const s = store();
  const { here, away, hereNames, awayNames } = split(s.selection, viewOf(s).byName);
  const total = hereNames.length + awayNames.length;
  if (!awayNames.length) return here;
  const each = awayNames.length === 1 ? "isn't" : "aren't";
  const answer = await ask({
    title: total === 1 ? `${verb} ${awayNames[0]}?` : `${verb} all ${number(total)} fonts?`,
    text:
      total === awayNames.length
        ? `${whereabouts(awayNames, away)}, ${each} in the list you're looking at.`
        : `${plural(awayNames.length, "of them", "of them")} ${each} in the list you're looking at: ${whereabouts(awayNames, away)}.`,
    choices: hereNames.length
      ? [
          { id: "all", label: `All ${number(total)}` },
          { id: "here", label: `Only the ${number(hereNames.length)} here`, look: "primary" },
        ]
      : [{ id: "all", label: verb, look: "primary" }],
  });
  return answer === "all" ? [...here, ...away] : answer === "here" ? here : null;
}
/** The selection has done its job once an action has gone through. */
async function onSelection(verb: string, act: (faces: Face[]) => Promise<boolean>) {
  const faces = await chosen(verb);
  if (faces && (await act(faces))) store().clearSelection();
}

export const selected = {
  turnOn: () => onSelection("Turn on", turnOn),
  turnOff: () => onSelection("Turn off", turnOff),
  delete: () => onSelection("Delete", deleteFiles),
  copy: () => onSelection("Copy", copyFiles),
  // The tag window clears the selection itself, when a tag has been set.
  tag: async () => {
    const faces = await chosen("Tag");
    if (faces) tagFamilies(faces, true);
  },
  // Printing changes nothing, so the fonts stay ticked for the next step.
  print: async () => {
    const faces = await chosen("Print");
    if (faces) print("Selected fonts", faces);
  },
  list: async () => {
    const faces = await chosen("List");
    if (faces) await exportList(faces);
  },
  clear: () => {
    const { selection } = store();
    const names = [...selection.keys()];
    if (!names.length) return;
    store().clearSelection();
    toast.info(`Deselected ${named(names)}`, undefined, {
      label: "Undo",
      run: () => useFontStore.setState({ selection }),
    });
  },
};
export function printCurrent() {
  if (store().selection.size) void selected.print();
  else printView();
}
