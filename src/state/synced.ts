import { open } from "@tauri-apps/plugin-dialog";
import { folderKey } from "../lib/folders";
import { ipc, type FileToAdd } from "../lib/ipc";
import { filesInSynced } from "../lib/library";
import { number, plural } from "../lib/text";
import { toast } from "../design/primitives/Toast";
import { ask, confirm } from "./ask";
import { savePrefs, useFontStore } from "./fontStore";
import { exchangeTags } from "./tags";

/** Above this, it is more likely a whole library than a working set. */
export const MANY = 150;

/** Start with Windows, without a window, and stay when the window is closed. */
export async function setBackground(on: boolean) {
  const { autostart, closeToTray } = useFontStore.getState();
  useFontStore.setState({ autostart: on, closeToTray: on });
  savePrefs();
  try {
    await ipc.setAutostart(on);
  } catch (e) {
    useFontStore.setState({ autostart, closeToTray });
    savePrefs();
    toast.error("Couldn't change how TypeCast starts.", String(e));
  }
}

/** Choose the synced folder, or another one. True if one is set afterwards. */
export async function chooseSynced(explain = false): Promise<boolean> {
  const before = useFontStore.getState().syncStatus.path;
  if (explain) {
    const go = await ask({
      title: "Choose your synced folder first",
      text: "Fonts you turn on are copied into one folder that OneDrive, kDrive or another sync app keeps the same on all your PCs. Pick a folder just for this. On your other PCs, pick the same folder in TypeCast once.",
      choices: [{ id: "go", label: "Choose folder…", look: "primary" }],
    });
    if (!go) return false;
  }
  try {
    let path: string | null = null;
    let count = 0;
    while (!path) {
      const picked = await open({ directory: true, title: "Choose your synced folder" });
      if (typeof picked !== "string") return !!before;
      if (before && folderKey(picked) === folderKey(before)) return true;
      count = await ipc.countFonts(picked);
      if (count > MANY) {
        const all = number(count);
        const answer = await ask({
          title: `Turn on all ${all} fonts in this folder?`,
          text: "Every font in the synced folder is on, on every PC that uses it. If this is your whole font library, choose another folder. An empty one is best.",
          choices: [
            { id: "use", label: `Turn on all ${all}` },
            { id: "other", label: "Choose another folder…", look: "primary" },
          ],
        });
        if (answer === "other") continue;
        if (answer !== "use") return !!before;
      }
      path = picked;
    }
    // Moving to another sync app: the fonts can come along.
    let bring: FileToAdd[] = [];
    if (before) {
      const on = filesInSynced(useFontStore.getState().fonts, before);
      const fonts = plural(on.length, "font file");
      const answer = await ask({
        title: "Change the synced folder?",
        text: !on.length
          ? "The files in the old folder stay where they are."
          : count
            ? `The new folder has ${plural(count, "font file")}. Fonts that are only in the old folder turn off on this PC, unless you copy them over. The old folder stays as it is.`
            : `The new folder has no fonts yet. TypeCast can copy over the ${fonts} that are on now, so they stay on. The old folder stays as it is.`,
        choices: !on.length
          ? [{ id: "change", label: "Change folder", look: "primary" }]
          : count
            ? [
                { id: "bring", label: `Copy ${fonts} over` },
                { id: "change", label: "Change folder", look: "primary" },
              ]
            : [
                { id: "change", label: "Start empty" },
                { id: "bring", label: `Copy ${fonts} over`, look: "primary" },
              ],
      });
      if (!answer) return true;
      if (answer === "bring") bring = on;
    }
    useFontStore.getState().setSync(await ipc.setSyncedFolder(path));
    if (bring.length) {
      const { status, failed } = await ipc.turnOn(bring);
      useFontStore.getState().setSync(status);
      if (failed.length) toast.error(`${plural(failed.length, "file")} couldn't be copied over`, failed.slice(0, 3).join("\n"));
      count = status.entries.length;
    }
    if (!before) await setBackground(true);
    void exchangeTags();
    const detail = before
      ? undefined
      : "TypeCast now starts with Windows and stays next to the clock, so this PC keeps up. You can change that in Settings.";
    toast.success(count ? `${plural(count, "font file")} in your synced folder` : "Synced folder set", detail);
    void useFontStore.getState().rescan();
    return true;
  } catch (e) {
    toast.error("Couldn't use that folder.", String(e));
    return !!useFontStore.getState().syncStatus.path;
  }
}

export async function stopSynced() {
  const stop = await confirm(
    "Stop using the synced folder on this PC?",
    "Its fonts turn off here, and TypeCast no longer starts with Windows. The files stay in the folder, and your other PCs keep their fonts.",
    "Stop",
  );
  if (!stop) return;
  try {
    useFontStore.getState().setSync(await ipc.stopSync());
    // There is nothing left to keep up with.
    if (useFontStore.getState().autostart) await setBackground(false);
    void useFontStore.getState().rescan();
  } catch (e) {
    toast.error("Couldn't stop.", String(e));
  }
}

export async function checkSynced() {
  try {
    useFontStore.getState().setSync(await ipc.syncNow());
    void exchangeTags();
  } catch (e) {
    toast.error("Couldn't check the synced folder.", String(e));
  }
}
