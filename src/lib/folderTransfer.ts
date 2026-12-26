import { watchedRoots } from "./folders.ts";
import { folderId, type Book } from "./tagBook.ts";

// All operands are tag keys. Never open a source path from an import, change
// a watch, or infer that files are the same because their basenames match.
export interface FolderMove {
  from: string;
  to: string;
  keys: string[];
}

const driveLength = "local:d:".length;
const under = (key: string, root: string) => key === root || key.startsWith(root + "/");
const usable = (key: string) =>
  /^local:[a-z]:(?:\/[^/\\:]+)*$/.test(key) &&
  !key.split("/").some((part) => part === "." || part === ".." || /[\u0000-\u001f]/.test(part));

export function folderMoves(book: Book, watched: string[], directories: string[]): FolderMove[] {
  const roots = watchedRoots(watched)
    .map((path) => folderId(path, null))
    .filter(usable);
  const known = new Set(directories.map((path) => folderId(path, null)));
  const groups = new Map<string, FolderMove>();
  for (const key of Object.keys(book.folder)) {
    // A correct local path, absent folder or ambiguous match stays as-is.
    if (!usable(key) || known.has(key) || roots.some((r) => under(key, r))) continue;
    const candidates = roots.filter((r) => {
      const relocated = r.slice(0, driveLength) + key.slice(driveLength);
      return under(relocated, r) && known.has(relocated);
    });
    if (candidates.length !== 1) continue;
    const to = candidates[0];
    const from = key.slice(0, driveLength) + to.slice(driveLength);
    const id = from + "\n" + to;
    const move = groups.get(id) ?? { from, to, keys: [] };
    move.keys.push(key);
    groups.set(id, move);
  }
  return [...groups.values()];
}

// Change only the incoming snapshot. Multiple assignments can converge
// on a single destination. Keep their union independent of input order.
export function moveFolderTags(book: Book, moves: FolderMove[]): Book {
  if (!moves.length) return book;
  const mapping = new Map<string, string>();
  for (const { from, to, keys } of moves)
    for (const key of keys) if (under(key, from)) mapping.set(key, to + key.slice(from.length));
  const folder = new Map<string, Set<string>>();
  for (const [oldKey, ids] of Object.entries(book.folder)) {
    const key = mapping.get(oldKey) ?? oldKey;
    const tags = folder.get(key) ?? new Set<string>();
    ids.forEach((id) => tags.add(id));
    folder.set(key, tags);
  }
  return { ...book, folder: Object.fromEntries([...folder].map(([k, v]) => [k, [...v]])) };
}
