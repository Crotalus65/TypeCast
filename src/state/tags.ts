import { open, save } from "@tauri-apps/plugin-dialog";
import { folderMoves, moveFolderTags, type FolderMove } from "../lib/folderTransfer";
import { folderKey } from "../lib/folders";
import { ipc } from "../lib/ipc";
import type { Family } from "../lib/library";
import {
  decodeWorkspace,
  exportTags,
  filtering,
  folderDisplay,
  followRenames,
  freshId,
  hide,
  ids,
  importTags,
  joinShared,
  labelNames,
  mergeTags,
  readShared,
  sameBook,
  sameShare,
  sharedText,
  tagGroups,
  type Book,
  type Shared,
  type Workspace,
} from "../lib/tagBook";
import { plural, readJson } from "../lib/text";
import { toast } from "../design/primitives/Toast";
import { confirm } from "./ask";
import { savePrefs, tagsOf, useFontStore } from "./fontStore";

const NOT_READY = "TypeCast couldn't load your tags.";
const NOT_SAVED = "Couldn't save your tags.";

// One change at a time, from the first read to the last write. A slow disk
// must not put an older list over a newer one.
let queue = Promise.resolve();
function inTurn(operation: () => Promise<void>) {
  const run = queue.then(operation);
  queue = run.catch(() => {});
  return run;
}
function show(workspace: Workspace) {
  const { tagFilter } = useFontStore.getState();
  const known = new Set(workspace.book.labels.map((l) => l.id));
  const ids = tagFilter.ids.filter((id) => known.has(id));
  useFontStore.setState({ tagWorkspace: workspace, tagReady: true });
  if (filtering(tagFilter) && ids.length !== tagFilter.ids.length)
    useFontStore.setState({ tagFilter: { ids, mode: ids.length ? tagFilter.mode : "any" } });
}
async function keep(workspace: Workspace) {
  await ipc.saveTagWorkspace(workspace, labelNames(workspace.book));
  show(workspace);
}
export async function loadTags() {
  try {
    const saved = await ipc.tagWorkspace();
    const workspace = decodeWorkspace(saved, saved == null ? await ipc.getTags() : {});
    if (saved == null && workspace.book.labels.length) await keep(workspace);
    else show(workspace);
  } catch (e) {
    useFontStore.setState({ tagError: String(e) });
    toast.error(NOT_READY, String(e));
  }
}
export async function editTags(edit: (book: Book) => Book): Promise<boolean> {
  try {
    await inTurn(async () => {
      const { tagWorkspace, tagReady } = useFontStore.getState();
      if (!tagReady) throw Error(NOT_READY);
      const book = edit(tagWorkspace.book);
      if (book !== tagWorkspace.book) await keep({ ...tagWorkspace, book });
    });
    void exchangeTags();
    return true;
  } catch (e) {
    toast.error(NOT_SAVED, String(e));
    return false;
  }
}

/** The Hide button is a tag, so it travels to your other PCs and into the backup. */
export async function hideFamily({ name, faces }: Family, on: boolean) {
  if (!(await editTags((book) => hide(book, [name], on))) || on) return;
  // The tag can also be on a folder or on single files. The button doesn't touch those.
  const { isHidden, byFace, hidden, byId } = tagsOf(useFontStore.getState());
  if (!isHidden(faces)) return;
  const root = useFontStore.getState().syncStatus.path;
  const folder = faces.map((f) => byFace.get(f)?.folders.get(hidden)).find(Boolean);
  const tag = byId.get(hidden)?.name;
  toast.info(
    `${name} is still hidden`,
    `The tag ${tag} is on ${folder ? `the folder ${folderDisplay(folder, root)}` : "its files"}. Take it off there.`,
  );
}

/** Collections and favorites did the work of tags. Turn them into tags, once. */
export async function convertCollections() {
  if (!useFontStore.getState().tagReady) return;
  if (useFontStore.getState().tagWorkspace.converted) return;
  try {
    const [collections, favorites] = await Promise.all([ipc.getCollections(), ipc.getFavorites()]);
    const groups = Object.entries(collections).sort(([a], [b]) => a.localeCompare(b));
    if (favorites.length) groups.push(["Favorites", favorites]);
    await inTurn(async () => {
      const { tagWorkspace } = useFontStore.getState();
      await keep({ ...tagWorkspace, book: tagGroups(tagWorkspace.book, groups), converted: true });
    });
    const count = Object.keys(collections).length;
    const what = [
      count ? `your ${plural(count, "collection")}` : "",
      favorites.length ? `your ${plural(favorites.length, "favorite")}` : "",
    ].filter(Boolean);
    if (what.length)
      toast.info("Collections and favorites are tags now", `You'll find ${what.join(" and ")} under Tags.`);
  } catch (e) {
    toast.error("Couldn't turn your collections into tags.", String(e));
  }
}

/**
 * Until 0.27.2, a family could have its Chinese or Catalan name although the
 * font has an English one. Its tags and note go along to the new name, once.
 */
export async function followNames() {
  const { scanned, tagReady, setNote } = useFontStore.getState();
  if (!tagReady) return;
  const key = (from: string, to: string) => JSON.stringify([from, to]);
  const pairs = new Map<string, [string, string]>();
  for (const { formerly, family } of scanned)
    if (formerly) pairs.set(key(formerly, family), [formerly, family]);
  if (!pairs.size) return;
  try {
    await inTurn(async () => {
      const { tagWorkspace: ws, notes } = useFontStore.getState();
      for (const pair of ws.renamed ?? []) pairs.delete(key(...pair));
      const used = [...pairs.values()].filter(([from]) => ids(ws.book.family, from).length || notes[from]);
      if (!used.length) return;
      for (const [from, to] of used) {
        const [old, now] = [notes[from], useFontStore.getState().notes[to]];
        if (old && !now?.includes(old)) await setNote(to, [now, old].filter(Boolean).join("\n"));
      }
      await keep({ ...ws, book: followRenames(ws.book, used), renamed: [...(ws.renamed ?? []), ...used] });
    });
  } catch (e) {
    toast.error(NOT_SAVED, String(e));
  }
}

function read(text: string): Shared {
  try {
    return readShared(JSON.parse(text));
  } catch {
    throw Error("The shared tag file can't be read. It has been left as it is.");
  }
}

let computer: Promise<string> | undefined;
/**
 * TypeCast-Tags.json holds the tags of every PC. Compare it with the version
 * both sides last agreed on, so that removing a tag travels as well.
 *
 * first: this folder is new here. again: write the file anew, if need be.
 */
async function exchange(directory: string, how: "usual" | "first" | "again" = "usual") {
  computer ??= ipc.computerName().catch(() => "");
  const here = await computer;
  const { tagWorkspace: ws } = useFontStore.getState();
  const before = how === "usual" && ws.share?.directory === directory ? ws.share : null;
  const found = await ipc.tagExchange(directory);
  // A sync app that is catching up can make the file vanish for a while.
  if (before && found.text === null)
    throw Error("The shared tag file is missing. Your tags on this PC are safe.");
  let file: Shared | null = null;
  try {
    if (found.text !== null) file = read(found.text);
  } catch (e) {
    if (how !== "again") throw e;
  }
  const me = before?.me && before.computer === here ? before.me : freshId();
  const { book, share, write } = joinShared(ws.book, file, before, { directory, me, computer: here });
  if (write) await ipc.tagExchange(directory, found.revision, sharedText({ book: share.base, seen: share.seen }));
  if (!sameBook(ws.book, book) || !sameShare(ws.share, share)) await keep({ ...ws, book, share });
}

const isSame = (a: string, b: string) => folderKey(a) === folderKey(b);
/**
 * Tags are shared through the synced folder. A folder that an older version
 * used gets one last exchange, so nothing in it is lost.
 */
export async function exchangeTags(again = false): Promise<boolean> {
  // The sidebar already says why the tags couldn't be loaded.
  if (!useFontStore.getState().tagReady) return false;
  try {
    await inTurn(async () => {
      const { syncStatus, shareTags, tagWorkspace } = useFontStore.getState();
      const share = tagWorkspace.share?.directory;
      const target = shareTags ? syncStatus.path : null;
      const how = again ? "again" : "usual";
      if (!target) {
        if (share && !shareTags) await keep({ ...tagWorkspace, share: null });
        else if (share) await exchange(share, how);
      } else if (share && isSame(share, target)) await exchange(share, how);
      else {
        if (share) await exchange(share).catch(() => {});
        await exchange(target, again ? "again" : "first");
      }
    });
    useFontStore.setState({ tagError: "" });
    return true;
  } catch (e) {
    useFontStore.setState({ tagError: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
export function setTagSharing(shareTags: boolean) {
  useFontStore.setState({ shareTags });
  savePrefs();
  void exchangeTags();
}

const jsonFiles = [{ name: "JSON", extensions: ["json"] }];
/**
 * A backup can come from a PC where the same folders are on another drive.
 * Offer to move the folder tags. The shared file never needs this.
 */
export async function adaptTags(book: Book): Promise<Book> {
  const { watched, directories } = useFontStore.getState();
  const accepted: FolderMove[] = [];
  const display = (key: string) =>
    folderDisplay(key, null).replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  for (const move of folderMoves(book, watched, directories)) {
    const { from, to, keys } = move;
    const moved = await confirm(
      `Is ${display(from)} now ${display(to)}?`,
      `This backup has tags on ${plural(keys.length, "folder")} in ${display(from)}. On this PC, those folders seem to be in ${display(to)}. Choose Cancel to keep the tags on the old location.`,
      "Move the tags",
    );
    if (moved) accepted.push(move);
  }
  return moveFolderTags(book, accepted);
}
export async function settledBook(): Promise<Book> {
  await queue;
  const { tagReady, tagWorkspace } = useFontStore.getState();
  if (!tagReady) throw Error(NOT_READY);
  return tagWorkspace.book;
}
export async function exportTagFile() {
  try {
    const path = await save({
      defaultPath: "TypeCast-Tag-Backup.json",
      title: "Export tags",
      filters: jsonFiles,
    });
    if (!path) return;
    await ipc.writeTextFile(path, exportTags(await settledBook()));
    toast.success("Tags exported", path);
  } catch (e) {
    toast.error("Couldn't export your tags.", String(e));
  }
}
export async function importTagFile() {
  try {
    const path = await open({ title: "Import tags", filters: jsonFiles, multiple: false });
    if (typeof path !== "string") return;
    const { syncStatus } = useFontStore.getState();
    const incoming = importTags(readJson(await ipc.readTextFile(path)), syncStatus.path);
    const count = plural(incoming.labels.length, "tag");
    if (!(await confirm(`Add ${count} from this file?`, "Your own tags stay as they are.", "Add tags")))
      return;
    const book = await adaptTags(incoming);
    if (await editTags((mine) => mergeTags(mine, book))) toast.success(`Added ${count}`);
  } catch (e) {
    toast.error("Couldn't import that file.", e instanceof Error ? e.message : String(e));
  }
}
