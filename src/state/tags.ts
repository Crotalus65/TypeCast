import { open, save } from "@tauri-apps/plugin-dialog";
import { folderMoves, moveFolderTags, type FolderMove } from "../lib/folderTransfer";
import { folderKey } from "../lib/folders";
import { ipc } from "../lib/ipc";
import {
  decodeWorkspace,
  exportTags,
  filtering,
  folderDisplay,
  importTags,
  labelNames,
  mergeTags,
  shareable,
  tagGroups,
  type Book,
  type Workspace,
} from "../lib/tagBook";
import { plural, readJson } from "../lib/text";
import { toast } from "../design/primitives/Toast";
import { confirm } from "./ask";
import { savePrefs, useFontStore } from "./fontStore";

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

function inOrder(book: Book): Book {
  const order = (a: string, b: string) => (a < b ? -1 : a === b ? 0 : 1);
  const map = (data: Record<string, string[]>) =>
    Object.fromEntries(
      Object.keys(data)
        .sort(order)
        .map((k) => [k, [...data[k]].sort(order)]),
    );
  return {
    labels: [...book.labels].sort((a, b) => order(a.id, b.id)),
    family: map(book.family),
    file: map(book.file),
    folder: map(book.folder),
  };
}
const same = (a: Book, b: Book) => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));

function readShared(text: string): Book {
  try {
    const book = importTags(JSON.parse(text), null, true);
    if (Object.keys(book.folder).every((k) => k.startsWith("sync:"))) return book;
  } catch {}
  throw Error("The shared tag file can't be read. It has been left as it is.");
}

/**
 * TypeCast-Tags.json holds the tags of every PC. Compare it with the version
 * both sides last agreed on, so that removing a tag travels as well.
 *
 * first: this folder is new here. again: write the file anew, if need be.
 */
async function exchange(directory: string, how: "usual" | "first" | "again" = "usual") {
  const { tagWorkspace: ws, tagReady } = useFontStore.getState();
  if (!tagReady) return;
  const agreed = how === "usual" && ws.share?.directory === directory ? ws.share.base : null;
  const read = await ipc.tagExchange(directory);
  // A sync app that is catching up can make the file vanish for a while.
  if (agreed && read.text === null)
    throw Error("The shared tag file is missing. Your tags on this PC are safe.");
  let remote: Book | null = null;
  try {
    if (read.text !== null) remote = readShared(read.text);
  } catch (e) {
    if (how !== "again") throw e;
  }
  const book = !remote
    ? ws.book
    : agreed
      ? mergeTags(ws.book, remote, agreed)
      : mergeTags(remote, ws.book);
  const base = inOrder(shareable(book));
  const text = exportTags(base);
  if (read.text !== text) await ipc.tagExchange(directory, read.revision, text);
  if (!agreed || !same(ws.book, book) || !same(agreed, base))
    await keep({ ...ws, book, share: { directory, base } });
}

const isSame = (a: string, b: string) => folderKey(a) === folderKey(b);
/**
 * Tags are shared through the synced folder. A folder that an older version
 * used gets one last exchange, so nothing in it is lost.
 */
export async function exchangeTags(again = false): Promise<boolean> {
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
