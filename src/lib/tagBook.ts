// A tag has a stable identity. Names and colors can be edited independently
// of every assignment. File keys are digests of the unmodified file bytes.
import { places, type Face } from "./library.ts";

export interface Label {
  id: string;
  name: string;
  color: string;
}
export type Assignments = Record<string, string[]>;
export type Scope = "family" | "file" | "folder";
export interface Book extends Record<Scope, Assignments> {
  labels: Label[];
}
/** How often each PC has written the shared file, as far as a copy of it knows. */
export type Seen = Record<string, number>;
/** What the shared file holds. Versions before 0.27.2 don't count their writes. */
export interface Shared {
  book: Book;
  seen: Seen | null;
}
export interface Share {
  directory: string;
  /** What this PC last read or wrote there. */
  base: Book;
  seen: Seen;
  /** The last version that came from another PC, if that isn't the base. */
  common?: { book: Book; seen: Seen };
  /** This PC in the counts, and the computer it belongs to: folders get copied. */
  me: string;
  computer: string;
}
export interface Workspace {
  version: 1;
  book: Book;
  share: Share | null;
  /** Collections and favorites from before 0.26 have been turned into tags. */
  converted?: true;
  /** Families that have a new name since 0.27.2, once their tags went along. */
  renamed?: [from: string, to: string][];
}
export interface TagFilter {
  ids: string[];
  mode: "any" | "all" | "untagged";
}
export const noTags: TagFilter = { ids: [], mode: "any" };
export const filtering = (f: TagFilter) => f.mode === "untagged" || f.ids.length > 0;
export const colors = [
  "#2366BD",
  "#078778",
  "#8752C5",
  "#CF6B1F",
  "#C23D67",
  "#458438",
  "#4E53AD",
  "#A77513",
  "#B74939",
  "#536E84",
];
export const blankBook = (): Book => ({ labels: [], family: {}, file: {}, folder: {} });
export const nameKey = (text: string) => text.trim().normalize("NFC").toLowerCase();
export function ids(map: Assignments, key: string): string[] {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : [];
}
export const freshId = () =>
  "t" + Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join("");
const unique = <T>(items: T[]) => [...new Set(items)];
const scopes: Scope[] = ["family", "file", "folder"];

export function setLabel(book: Book, name: string, color: string, id = freshId()): Book {
  name = name.trim();
  if (!name || !/^#[a-f0-9]{6}$/i.test(color)) throw new Error("Invalid tag");
  if (book.labels.some((tag) => tag.id !== id && nameKey(tag.name) === nameKey(name)))
    throw new Error("A tag with that name already exists.");
  const label = { id, name, color };
  const exists = book.labels.some((l) => l.id === id);
  return {
    ...book,
    labels: exists ? book.labels.map((l) => (l.id === id ? label : l)) : [...book.labels, label],
  };
}

export function assign(book: Book, scope: Scope, keys: string[], id: string, add: boolean): Book {
  if (!book.labels.some((l) => l.id === id)) return book;
  const next: Assignments = Object.assign(Object.create(null), book[scope]);
  for (const key of unique(keys)) {
    if (!key) continue;
    const current = ids(next, key);
    const values = add ? unique([...current, id]) : current.filter((x) => x !== id);
    if (values.length) next[key] = values;
    else delete next[key];
  }
  return { ...book, [scope]: next };
}
// Build a single replacement book so neither a failed save nor a later
// navigation can leave an unattached label behind.
export function createAssigned(
  book: Book,
  scope: Scope,
  keys: string[],
  name: string,
  color: string,
  id = freshId(),
): Book {
  if (!keys.some(Boolean)) throw new Error("No tag targets");
  return assign(setLabel(book, name, color, id), scope, keys, id, true);
}

/** Give families a tag for each named group, using a tag of that name if there is one. */
export function tagGroups(book: Book, groups: [name: string, families: string[]][]): Book {
  let next = book;
  for (const [name, families] of groups) {
    const key = nameKey(name);
    if (!key) continue;
    if (!next.labels.some((l) => nameKey(l.name) === key))
      next = setLabel(next, name, colors[next.labels.length % colors.length]);
    next = assign(next, "family", families, next.labels.find((l) => nameKey(l.name) === key)!.id, true);
  }
  return next;
}

/** The tag behind the Hide button. It rolls up the sample of a font. */
export const HIDDEN = "hidden";
/** Known by its id, so you can rename it. A tag you made yourself and called Hidden will do as well. */
export const hiddenTag = (book: Book): string =>
  (book.labels.find((l) => l.id === HIDDEN) ?? book.labels.find((l) => nameKey(l.name) === HIDDEN))?.id ?? HIDDEN;
export function hide(book: Book, families: string[], on: boolean): Book {
  const id = hiddenTag(book);
  const known = book.labels.some((l) => l.id === id);
  return assign(on && !known ? setLabel(book, "Hidden", "#536E84", id) : book, "family", families, id, on);
}

export function deleteLabel(book: Book, id: string): Book {
  let result = book;
  for (const scope of scopes) result = assign(result, scope, Object.keys(book[scope]), id, false);
  return { ...result, labels: book.labels.filter((l) => l.id !== id) };
}
export function labelNames(book: Book): Assignments {
  const names = new Map(book.labels.map((l) => [l.id, l.name]));
  return Object.fromEntries(
    Object.entries(book.family).map(([family, list]) => [
      family,
      list.map((id) => names.get(id)!).filter(Boolean),
    ]),
  );
}
export function fromFamilies(legacy: Assignments): Book {
  const book = blankBook();
  const names = new Map<string, Label>();
  const entries: [string, string[]][] = [];
  for (const [family, strings] of Object.entries(legacy)) {
    if (!Array.isArray(strings)) continue;
    const list: string[] = [];
    for (const text of strings) {
      if (typeof text !== "string" || !text.trim()) continue;
      const key = nameKey(text);
      if (!names.has(key))
        names.set(key, { name: text.trim(), id: freshId(), color: colors[names.size % colors.length] });
      list.push(names.get(key)!.id);
    }
    if (list.length) entries.push([family, unique(list)]);
  }
  return { ...book, labels: [...names.values()], family: Object.fromEntries(entries) };
}
export function folderId(path: string, root: string | null): string {
  const normalize = (s: string) =>
    s
      .replace(/^\\\\\?\\/, "")
      .replace(/[\\/]+/g, "/")
      .replace(/\/$/, "")
      .toLowerCase();
  const p = normalize(path),
    base = root && normalize(root);
  if (base && (p === base || p.startsWith(base + "/"))) return "sync:" + p.slice(base.length);
  return "local:" + p;
}
export function parentDir(path: string) {
  return path.replace(/[\\/][^\\/]+$/, "");
}
export function ancestors(key: string): string[] {
  const out = [key];
  for (let i = key.lastIndexOf("/"); i >= 0; i = key.lastIndexOf("/")) {
    key = key.slice(0, i);
    out.push(key);
  }
  return out;
}
export function folderDisplay(key: string, root: string | null) {
  return (
    key.startsWith("sync:")
      ? (root?.replace(/[\\/]+$/, "") ?? "Synced folder") + key.slice(5)
      : key.slice(6)
  ).replace(/\//g, "\\");
}
export interface Evidence {
  family: string[];
  file: string[];
  /** Tag to the folder it comes from. */
  folders: Map<string, string>;
  all: string[];
}
/** Hidden says nothing about what a font is for, so with only that it still needs a tag. */
export const isUntagged = (values: string[], hidden: string) => values.every((id) => id === hidden);
export function matchesTags(values: string[], filter: TagFilter, hidden = HIDDEN) {
  if (filter.mode === "untagged") return isUntagged(values, hidden);
  if (!filter.ids.length) return true;
  return filter.mode === "all"
    ? filter.ids.every((id) => values.includes(id))
    : filter.ids.some((id) => values.includes(id));
}
export function tagIndex(book: Book, fonts: Face[], root: string | null) {
  const byId = new Map(book.labels.map((l) => [l.id, l]));
  const byDir = new Map<string, Map<string, string>>();
  const folderTags = (key: string) => {
    const prev = byDir.get(key);
    if (prev) return prev;
    const found = new Map<string, string>();
    for (const folder of ancestors(key))
      for (const id of ids(book.folder, folder)) if (!found.has(id)) found.set(id, folder);
    byDir.set(key, found);
    return found;
  };
  // A font that is on sits in your library and in the synced folder. It has
  // the tags of both places.
  function describe(face: Face): Evidence {
    const family = ids(book.family, face.family);
    const file = ids(book.file, face.contentHash);
    const from = places(face, root).map((path) => folderTags(folderId(parentDir(path), root)));
    const folders = from.length === 1 ? from[0] : new Map(from.flatMap((tags) => [...tags]).reverse());
    return { family, file, folders, all: unique([...family, ...file, ...folders.keys()]) };
  }
  const byFace = new Map(fonts.map((face) => [face, describe(face)]));
  const hasName = (row: Evidence | undefined, q: string) =>
    !!row?.all.some((id) => byId.get(id)?.name.toLowerCase().includes(q));
  const hidden = hiddenTag(book);
  /** Hidden by itself, or by a folder that all of its files are in. */
  const isHidden = (faces: Face[]) => faces.every((face) => !!byFace.get(face)?.all.includes(hidden));
  return { byId, byFace, folderTags, hasName, hidden, isHidden };
}
export type TagIndex = ReturnType<typeof tagIndex>;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function invalid(): never {
  throw new Error("Invalid or unsupported tag file. No tags were changed.");
}
export function validateBook(value: unknown): Book {
  if (!object(value) || !Array.isArray(value.labels)) return invalid();
  const result = blankBook(),
    known = new Set<string>(),
    names = new Set<string>();
  for (const l of value.labels) {
    if (
      !object(l) ||
      typeof l.id !== "string" ||
      !l.id ||
      known.has(l.id) ||
      typeof l.name !== "string" ||
      !l.name.trim() ||
      names.has(nameKey(l.name)) ||
      typeof l.color !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(l.color)
    )
      return invalid();
    result.labels.push({ id: l.id, name: l.name.trim(), color: l.color });
    known.add(l.id);
    names.add(nameKey(l.name));
  }
  for (const scope of scopes) {
    const map = value[scope];
    if (!object(map)) return invalid();
    result[scope] = Object.fromEntries(
      Object.entries(map).map(([k, v]) => {
        if (!k || !Array.isArray(v) || v.some((id) => typeof id !== "string" || !known.has(id)))
          return invalid();
        if (scope === "file" && !/^[0-9a-f]{64}$/.test(k)) return invalid();
        if (scope === "folder" && !/^(sync:|local:)/.test(k)) return invalid();
        return [k, unique(v)];
      }),
    );
  }
  return result;
}
export function decodeWorkspace(data: unknown, legacy: Assignments): Workspace {
  if (data == null) return { version: 1, book: fromFamilies(legacy), share: null };
  if (!object(data) || data.version !== 1) return invalid();
  const book = validateBook(data.book);
  const converted = data.converted === true ? { converted: true as const } : {};
  const renamed = Array.isArray(data.renamed) ? { renamed: data.renamed as [string, string][] } : {};
  if (data.share === null) return { version: 1, book, share: null, ...converted, ...renamed };
  const { share } = data;
  if (!object(share) || typeof share.directory !== "string" || !share.directory) return invalid();
  const common = object(share.common)
    ? { common: { book: validateBook(share.common.book), seen: readSeen(share.common.seen) ?? {} } }
    : {};
  return {
    version: 1,
    book,
    share: {
      directory: share.directory,
      base: validateBook(share.base),
      seen: readSeen(share.seen) ?? {},
      ...common,
      me: typeof share.me === "string" ? share.me : "",
      computer: typeof share.computer === "string" ? share.computer : "",
    },
    ...converted,
    ...renamed,
  };
}
/** Give families the tags of their former names. Other PCs may still use those. */
export function followRenames(book: Book, pairs: [from: string, to: string][]): Book {
  const family: Assignments = Object.assign(Object.create(null), book.family);
  for (const [from, to] of pairs) {
    const both = unique([...ids(family, to), ...ids(family, from)]);
    if (both.length) family[to] = both;
  }
  return { ...book, family };
}
export function exportTags(book: Book) {
  return JSON.stringify({ app: "TypeCast Tags", version: 1, book }, null, 2);
}
export function sharedText({ book, seen }: Shared) {
  return JSON.stringify({ app: "TypeCast Tags", version: 1, ...(seen && { seen }), book }, null, 2);
}
export function readShared(value: unknown): Shared {
  const book = importTags(value, null, true);
  if (!Object.keys(book.folder).every((k) => k.startsWith("sync:"))) return invalid();
  return { book, seen: object(value) ? readSeen(value.seen) : null };
}
function readSeen(value: unknown): Seen | null {
  if (!object(value)) return null;
  const counts = Object.entries(value).filter(
    (pair): pair is [string, number] => /^t[0-9a-z]+$/.test(pair[0]) && Number.isSafeInteger(pair[1]),
  );
  return Object.fromEntries(counts);
}
export function importTags(value: unknown, root: string | null, shared = false): Book {
  if (!object(value)) return invalid();
  if (value.app === "TypeCast Tags" && value.version === 1) return validateBook(value.book);
  if (shared) return invalid();
  if (value.app === "TypeCast" && value.tagBook) return validateBook(value.tagBook);
  if ((value.app === "TypeCast" || value.app === "ZFontManager") && object(value.tags))
    return fromFamilies(value.tags as Assignments);
  // Character Witness exports. Import readable file digests and normalized
  // folder keys only, leaving the other app's specimen and paths untouched.
  if (Array.isArray(value.tags) && object(value.fontTags) && object(value.folderTags)) {
    const file = Object.fromEntries(
      Object.entries(value.fontTags).filter(([key]) => /^[0-9a-f]{64}$/.test(key)),
    );
    const folder = Object.fromEntries(
      Object.entries(value.folderTags).map(([path, list]) => [folderId(path, root), list]),
    );
    return validateBook({ labels: value.tags, family: {}, file, folder });
  }
  return invalid();
}
export function shareable(book: Book): Book {
  return {
    ...book,
    folder: Object.fromEntries(Object.entries(book.folder).filter(([k]) => k.startsWith("sync:"))),
  };
}

function inOrder(book: Book): Book {
  const order = (a: string, b: string) => (a < b ? -1 : a === b ? 0 : 1);
  const map = (data: Assignments) =>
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
export const sameBook = (a: Book, b: Book) =>
  a === b || JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));

const covers = (a: Seen, b: Seen) => Object.keys(b).every((pc) => (a[pc] ?? 0) >= b[pc]);
const sameSeen = (a: Seen, b: Seen) => covers(a, b) && covers(b, a);
const latest = (a: Seen, b: Seen): Seen =>
  Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .sort()
      .map((pc) => [pc, Math.max(a[pc] ?? 0, b[pc] ?? 0)]),
  );
export const sameShare = (a: Share | null, b: Share | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.directory === b.directory &&
    a.me === b.me &&
    a.computer === b.computer &&
    sameSeen(a.seen, b.seen) &&
    sameBook(a.base, b.base) &&
    !a.common === !b.common &&
    (!a.common || !b.common || (sameSeen(a.common.seen, b.common.seen) && sameBook(a.common.book, b.common.book))));

/**
 * Bring this PC's tags and the shared file together. A tag that is in the last
 * version both sides had, and missing on one side now, was removed there.
 *
 * If two PCs write the file before it has synced, the sync app keeps one of the
 * two and sets the other aside. The file then lacks a write of this PC. Compared
 * with that write, every tag added here would look like one removed there. So go
 * back to the last version that came from another PC, or if that doesn't fit
 * either, remove nothing. A tag that was removed in the meantime can come back
 * that way, but none that was added gets lost.
 */
export function joinShared(
  mine: Book,
  file: Shared | null,
  before: Share | null,
  now: { directory: string; me: string; computer: string },
): { book: Book; share: Share; write: boolean } {
  const last = before && { book: before.base, seen: before.seen };
  const common = before?.common ?? last;
  const theirs = file?.seen ?? {};
  let book = mine;
  if (file) {
    // An older version of TypeCast doesn't say what it has seen.
    const agreed = !file.seen
      ? last
      : [last, common].find((version) => version && covers(theirs, version.seen));
    book = agreed
      ? mergeTags(mine, file.book, agreed.book)
      : before
        ? mergeTags(mine, file.book)
        : mergeTags(file.book, mine);
  }
  const base = inOrder(shareable(book));
  const write = !file || !sameBook(file.book, base);
  const seen = latest(theirs, before?.seen ?? {});
  if (write) seen[now.me] = (seen[now.me] ?? 0) + 1;
  const own = !!file?.seen && !!last && sameSeen(file.seen, last.seen);
  const shared = own ? common! : file ? { book: file.book, seen: theirs } : (common ?? { book: blankBook(), seen: {} });
  const apart = !sameSeen(shared.seen, seen) || !sameBook(shared.book, base);
  return { book, share: { ...now, base, seen, ...(apart && { common: shared }) }, write };
}

// Reconcile two snapshots against the last successful exchange. This makes
// deletions travel as well as additions. An independently edited local name or
// color wins a simultaneous edit to the same field. Coalesce equal names.
export function mergeTags(local: Book, other: Book, base: Book = blankBook()): Book {
  const index = (b: Book) => new Map(b.labels.map((l) => [l.id, l]));
  const l = index(local),
    r = index(other),
    b = index(base);
  const result = blankBook(),
    aliases = new Map<string, string>(),
    byName = new Map<string, string>();
  for (const id of unique([...l.keys(), ...r.keys()])) {
    const left = l.get(id),
      right = r.get(id),
      old = b.get(id);
    if (old && (!left || !right)) continue;
    let chosen = (left ?? right)!;
    if (left && right && old)
      chosen = {
        id,
        name: left.name === old.name ? right.name : left.name,
        color: left.color === old.color ? right.color : left.color,
      };
    const key = nameKey(chosen.name);
    if (!byName.has(key)) {
      result.labels.push(chosen);
      byName.set(key, id);
    }
    aliases.set(id, byName.get(key)!);
  }
  for (const scope of scopes) {
    const entries: [string, string[]][] = [];
    for (const key of unique([...Object.keys(local[scope]), ...Object.keys(other[scope])])) {
      const localIds = ids(local[scope], key),
        remoteIds = ids(other[scope], key),
        before = ids(base[scope], key);
      const keep = unique([...localIds, ...remoteIds]).filter(
        (id) => !before.includes(id) || (localIds.includes(id) && remoteIds.includes(id)),
      );
      const mapped = unique(keep.map((id) => aliases.get(id)).filter((id): id is string => !!id));
      if (mapped.length) entries.push([key, mapped]);
    }
    result[scope] = Object.fromEntries(entries);
  }
  return result;
}
