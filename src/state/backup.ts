import { open, save } from "@tauri-apps/plugin-dialog";
import { ipc } from "../lib/ipc";
import { importTags, labelNames, mergeTags, tagGroups } from "../lib/tagBook";
import { plural, readJson } from "../lib/text";
import { toast } from "../design/primitives/Toast";
import { useFontStore } from "./fontStore";
import { adaptTags, editTags, settledBook } from "./tags";

const files = [{ name: "JSON", extensions: ["json"] }];
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

export async function exportBackup() {
  try {
    const path = await save({
      title: "Save a backup of your tags and notes",
      defaultPath: "typecast-library.json",
      filters: files,
    });
    if (!path) return;
    const tagBook = await settledBook();
    const { notes } = useFontStore.getState();
    // "tags" repeats the family tags by name, for older versions.
    const content = {
      app: "TypeCast",
      version: 3,
      exportedAt: new Date().toISOString(),
      tagBook,
      tags: labelNames(tagBook),
      notes,
    };
    await ipc.writeTextFile(path, JSON.stringify(content, null, 2));
    toast.success("Backup saved", path);
  } catch (e) {
    toast.error("Couldn't save the backup.", String(e));
  }
}

/** Reads backups of every version. Nothing you have now is replaced. */
export async function importBackup() {
  try {
    const path = await open({ title: "Choose a backup", multiple: false, filters: files });
    if (typeof path !== "string") return;
    const data = readJson(await ipc.readTextFile(path));
    if (!record(data) || (data.app !== "TypeCast" && data.app !== "ZFontManager"))
      throw Error("This isn't a TypeCast backup.");
    const { syncStatus, notes, setNote } = useFontStore.getState();
    const tags = data.tagBook || data.tags ? importTags(data, syncStatus.path) : null;
    const groups: [string, string[]][] = record(data.collections)
      ? Object.entries(data.collections).map(([name, list]) => [
          name,
          Array.isArray(list) ? list.map(String) : [],
        ])
      : [];
    if (Array.isArray(data.favorites) && data.favorites.length)
      groups.push(["Favorites", data.favorites.map(String)]);
    const incoming = tags && (await adaptTags(tags));
    if (!(await editTags((book) => tagGroups(incoming ? mergeTags(book, incoming) : book, groups)))) return;
    let added = 0;
    for (const [family, note] of Object.entries(record(data.notes) ? data.notes : {}))
      if (typeof note === "string" && note.trim() && !notes[family]) {
        await setNote(family, note);
        added++;
      }
    toast.success(
      "Backup added to your library",
      `${plural((tags?.labels.length ?? 0) + groups.length, "tag")} and ${plural(added, "note")}.`,
    );
  } catch (e) {
    toast.error("Couldn't read that backup.", e instanceof Error ? e.message : String(e));
  }
}
