import assert from "node:assert/strict";
import test from "node:test";
import {
  assign,
  blankBook,
  createAssigned,
  decodeWorkspace,
  deleteLabel,
  exportTags,
  folderId,
  fromFamilies,
  HIDDEN,
  hide,
  ids,
  importTags,
  joinShared,
  labelNames,
  matchesTags,
  mergeTags,
  readShared,
  sameBook,
  setLabel,
  shareable,
  sharedText,
  tagGroups,
  tagIndex,
  validateBook,
  type Book,
  type Share,
} from "../src/lib/tagBook.ts";
import { folderMoves, moveFolderTags } from "../src/lib/folderTransfer.ts";
import type { Face } from "../src/lib/library.ts";
import { face as fontFace } from "./fixtures.ts";

const sha = "a".repeat(64),
  other = "b".repeat(64);
const initial = setLabel(setLabel(blankBook(), "Body", "#2d4455", "a"), "Display", "#308977", "b");
const face = (path: string, contentHash = sha, over: Partial<Face> = {}) =>
  fontFace(path, { contentHash, ...over });
const read = (value: unknown) => JSON.parse(JSON.stringify(value));

test("0.23 family tags migrate once, including unusual family names", () => {
  const legacy = { Roman: ["  Body  ", "body", " "], Italic: ["BODY", "Book"], ["__proto__"]: ["Body"] };
  const ws = decodeWorkspace(null, legacy);
  assert.equal(ws.book.labels.length, 2);
  assert.deepEqual(labelNames(ws.book), {
    Roman: ["Body"],
    Italic: ["Body", "Book"],
    ["__proto__"]: ["Body"],
  });
  assert.deepEqual(ids(ws.book.family, "constructor"), []);
  assert.deepEqual(decodeWorkspace(read(ws), {}), ws);
  assert.throws(() => decodeWorkspace({ version: 2 }, legacy));
});

test("renaming, recoloring and deleting affect each assignment without changing unrelated tags", () => {
  let book = assign(initial, "family", ["Roman", "Other", "Roman"], "a", true);
  book = assign(book, "family", ["Roman"], "b", true);
  book = assign(book, "folder", ["sync:"], "a", true);
  book = assign(book, "file", [sha], "a", true);
  book = setLabel(book, "  Text ", "#aabbcc", "a");
  assert.equal(book.labels[0].color, "#aabbcc");
  assert.deepEqual(labelNames(book), { Roman: ["Text", "Display"], Other: ["Text"] });
  assert.throws(() => setLabel(book, "tEXT", "#123456"));
  assert.throws(() => setLabel(book, "", "#123456"));
  assert.throws(() => setLabel(book, "Blue", "purple"));
  assert.deepEqual(read(deleteLabel(book, "a")), {
    ...blankBook(),
    labels: [initial.labels[1]],
    family: { Roman: ["b"] },
  });
});

test("folder inheritance respects boundaries, case and future files, even after direct tags change", () => {
  const key = folderId("C:\\Fonts\\A\\", null);
  let book = assign(initial, "folder", [key], "a", true);
  const file = face("c:/FONTS/a/Sub/Regular.ttf"),
    sibling = face("C:/Fonts/AB/Italic.ttf", other);
  book = assign(book, "file", [sha], "a", true);
  assert.deepEqual(tagIndex(book, [file], null).byFace.get(file)!.all, ["a"]);
  book = assign(book, "file", [sha], "a", false);
  const later = face("C:/Fonts/a/Sub/More/New.ttf", other);
  const idx = tagIndex(book, [file, sibling, later], null);
  assert.equal(idx.byFace.get(file)!.folders.get("a"), key);
  assert.deepEqual(idx.byFace.get(later)!.all, ["a"]);
  assert.deepEqual(idx.byFace.get(sibling)!.all, []);
  assert.equal(idx.hasName(idx.byFace.get(file), "bod"), true);
});

test("file tags follow renamed copies, a changed file receives only family tags", () => {
  const book = assign(assign(initial, "file", [sha], "b", true), "family", ["Roman"], "a", true);
  const a = face("F:/Old.otf"),
    b = face("H:/Archive/Renamed.otf"),
    c = face(a.path, other);
  const idx = tagIndex(book, [a, b, c], null);
  assert.deepEqual(idx.byFace.get(a), idx.byFace.get(b));
  assert.deepEqual(idx.byFace.get(c)!.all, ["a"]);
  assert.deepEqual(idx.byFace.get(b)!.all, ["a", "b"]);
});

test("a font that is on has the tags of your folder and of the synced folder", () => {
  const root = "H:\\OneDrive\\Fonts";
  assert.equal(folderId("C:/Fonts/A/", "C:\\Fonts"), folderId(root + "\\a", root));
  assert.equal(folderId("C:/Fonts2/A", "C:/Fonts"), "local:c:/fonts2/a");
  let book = assign(initial, "folder", ["sync:/roman"], "a", true);
  book = assign(book, "folder", ["local:d:/fonts/serif"], "b", true);
  const synced = ["Roman\\Regular.ttf"];
  const mine = face("D:\\Fonts\\Serif\\Regular.ttf", sha, { on: "all", synced });
  const away = face("C:\\Windows copies\\x.ttf", sha, {
    id: "away",
    on: "all",
    synced,
    syncedSource: `${root}\\${synced[0]}`,
  });
  const off = face(mine.path, other, { id: "off" });
  const idx = tagIndex(book, [mine, away, off], root);
  assert.deepEqual([...idx.byFace.get(mine)!.all].sort(), ["a", "b"]);
  assert.deepEqual(idx.byFace.get(away)!.all, ["a"]);
  assert.deepEqual(idx.byFace.get(off)!.all, ["b"]);
  assert.equal(matchesTags(["a"], { mode: "all", ids: ["a", "b"] }), false);
  assert.equal(matchesTags(["a"], { mode: "any", ids: ["a", "b"] }), true);
  assert.equal(matchesTags([], { mode: "untagged", ids: [] }), true);
  assert.equal(matchesTags(["a"], { mode: "untagged", ids: [] }), false);
});

test("Hide is a tag that two PCs can make on their own, and that says nothing about a font", () => {
  const here = hide(initial, ["Roman"], true);
  const there = hide(initial, ["Gothic"], true);
  assert.deepEqual(here.labels.at(-1), { id: HIDDEN, name: "Hidden", color: "#536E84" });
  const both = mergeTags(here, there, initial);
  assert.deepEqual([both.labels.length, both.family], [3, { Roman: [HIDDEN], Gothic: [HIDDEN] }]);
  assert.deepEqual(read(hide(both, ["Roman"], false).family), { Gothic: [HIDDEN] });
  assert.equal(hide(initial, ["Roman"], false), initial, "showing a font makes no tag");
  // Your own tag of that name is used, and a new name for the tag changes nothing.
  const own = hide(setLabel(initial, "hidden", "#aaaaaa", "mine"), ["Roman"], true);
  assert.deepEqual([own.labels.length, read(own.family)], [3, { Roman: ["mine"] }]);
  const renamed = setLabel(here, "Rolled up", "#aaaaaa", HIDDEN);
  const roman = face("D:\\Fonts\\R.ttf", sha);
  for (const book of [here, own, renamed]) assert.equal(tagIndex(book, [roman], null).isHidden([roman]), true);
  assert.equal(tagIndex(initial, [roman], null).isHidden([roman]), false);
  assert.equal(matchesTags([HIDDEN], { mode: "untagged", ids: [] }, HIDDEN), true);
  assert.equal(matchesTags([HIDDEN, "a"], { mode: "untagged", ids: [] }, HIDDEN), false);
});

test("collections and favorites become tags, joining a tag of the same name", () => {
  const before = assign(initial, "family", ["Roman"], "a", true);
  const book = tagGroups(before, [
    [" body ", ["Italic", "Roman"]],
    ["Posters", ["Gothic", "Not installed here"]],
    ["  ", ["Ignored"]],
    ["Favorites", ["Italic"]],
  ]);
  assert.deepEqual(book.labels.map((l) => l.name), ["Body", "Display", "Posters", "Favorites"]);
  assert.deepEqual(labelNames(book), {
    Roman: ["Body"],
    Italic: ["Body", "Favorites"],
    Gothic: ["Posters"],
    "Not installed here": ["Posters"],
  });
  assert.equal(new Set(book.labels.map((l) => l.color)).size, 4);
  assert.deepEqual(labelNames(tagGroups(book, [["Posters", ["Gothic"]]])), labelNames(book));
  const workspace = { version: 1, book, share: null, converted: true };
  assert.equal(decodeWorkspace(read(workspace), {}).converted, true);
  assert.equal("converted" in decodeWorkspace({ version: 1, book, share: null }, {}), false);
});

test("a cross-PC merge carries removals and independent edits, keeping private paths on their own PC", () => {
  const base = assign(initial, "family", ["Roman"], "a", true);
  let local = assign(base, "folder", ["local:d:/private", "sync:/sub"], "b", true);
  local = setLabel(local, "Print", initial.labels[0].color, "a");
  let remote = setLabel(base, "Body", "#aaaaaa", "a");
  remote = assign(remote, "family", ["Roman"], "a", false);
  remote = assign(remote, "file", [sha], "a", true);
  const combined = mergeTags(local, remote, base);
  assert.deepEqual(combined.labels[0], { id: "a", name: "Print", color: "#aaaaaa" });
  assert.deepEqual(combined.family, {});
  assert.deepEqual(combined.file, { [sha]: ["a"] });
  assert.deepEqual(shareable(combined).folder, { "sync:/sub": ["b"] });
  assert.deepEqual(mergeTags(combined, shareable(combined), shareable(combined)), combined);
  assert.deepEqual(mergeTags(local, deleteLabel(remote, "b"), base).folder, {});
});

/** PCs with a sync app between them. It keeps one file, and sets a second one aside. */
function sharing(count: number, keeps: "online" | "local" = "online") {
  let online = { text: null as string | null, version: 0 };
  const pcs = Array.from({ length: count }, (_, i) => ({
    book: initial as Book,
    share: null as Share | null,
    text: null as string | null,
    version: 0,
    edited: false,
    /** One look at the shared file, as TypeCast takes every 30 seconds. */
    look() {
      const file = this.text === null ? null : readShared(JSON.parse(this.text));
      const now = { directory: "C:/Sync", me: "t" + i, computer: "PC" + i };
      const { book, share, write } = joinShared(this.book, file, this.share, now);
      if (write) [this.text, this.edited] = [sharedText({ book: share.base, seen: share.seen }), true];
      // What is kept has to survive a restart.
      const saved = decodeWorkspace(read({ version: 1, book, share }), {});
      [this.book, this.share] = [saved.book, saved.share];
      return write;
    },
    sync() {
      if (this.edited && (online.version === this.version || keeps === "local"))
        online = { text: this.text, version: online.version + 1 };
      Object.assign(this, { ...online, edited: false });
    },
    tag(family: string, id: string, add = true) {
      this.book = assign(this.book, "family", [family], id, add);
      this.look();
    },
  }));
  const settle = () => {
    for (let round = 0; round < 2 * count + 2; round++) for (const pc of pcs) pc.sync(), pc.look();
    for (const pc of pcs) assert.equal(pc.look(), false, "nothing more to say");
  };
  settle();
  return { pcs, settle };
}

test("tags set on two PCs before the folder has synced are all kept", () => {
  for (const keeps of ["online", "local"] as const) {
    const { pcs, settle } = sharing(2, keeps);
    const [laptop, desktop] = pcs;
    // A sync app that keeps the later file can bring back what was removed meanwhile.
    if (keeps === "online") desktop.tag("Old", "a");
    settle();
    laptop.tag("Roman", "a");
    laptop.tag("Roman", "b");
    if (keeps === "online") laptop.tag("Old", "a", false);
    laptop.book = setLabel(laptop.book, "Poster", "#123456", "p");
    laptop.tag("Gothic", "p");
    desktop.tag("Italic", "b");
    desktop.sync();
    settle();
    for (const pc of pcs) {
      assert.deepEqual(read(pc.book.family), { Gothic: ["p"], Italic: ["b"], Roman: ["a", "b"] }, keeps);
      assert.equal(pc.book.labels.length, 3);
    }
    // Afterwards, removing still travels, from either side.
    laptop.tag("Roman", "b", false);
    settle();
    desktop.tag("Gothic", "p", false);
    settle();
    for (const pc of pcs) assert.deepEqual(read(pc.book.family), { Italic: ["b"], Roman: ["a"] });
  }
});

test("no order of edits and syncs between three PCs loses a tag or keeps them apart", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 150; run++) {
    const { pcs, settle } = sharing(3, run % 2 ? "online" : "local");
    const wanted: string[] = [];
    for (let step = 0; step < 25; step++) {
      const pc = pcs[random(3)];
      if (random(2)) {
        wanted.push(`F${step}`);
        pc.tag(`F${step}`, random(2) ? "a" : "b");
      } else pc.sync(), pc.look();
    }
    settle();
    for (const pc of pcs) {
      assert.deepEqual(Object.keys(pc.book.family).sort(), wanted.sort(), `run ${run}`);
      assert(sameBook(pc.book, pcs[0].book));
    }
  }
});

test("a shared file and a profile from 0.27.1 keep working", () => {
  const base = assign(initial, "family", ["Roman"], "a", true);
  const before = decodeWorkspace({ version: 1, book: base, share: { directory: "C:/Sync", base } }, {}).share!;
  const now = { directory: "C:/Sync", me: "t1", computer: "PC" };
  const older = (book: Book) => readShared(JSON.parse(exportTags(book)));
  const same = joinShared(base, older(base), before, now);
  assert.deepEqual([same.write, same.share.seen, same.share.common], [false, {}, undefined]);
  // The other PC, still on 0.27.1, removed one tag and added another.
  const theirs = assign(assign(base, "family", ["Roman"], "a", false), "family", ["Italic"], "b", true);
  const next = joinShared(assign(base, "family", ["Gothic"], "b", true), older(theirs), before, now);
  assert.deepEqual(read(next.book.family), { Gothic: ["b"], Italic: ["b"] });
  assert.deepEqual([next.write, next.share.seen], [true, { t1: 1 }]);
  // 0.27.1 reads the counts without minding them. Odd ones are left out.
  const text = sharedText({ book: next.share.base, seen: next.share.seen });
  assert.deepEqual(importTags(JSON.parse(text), null, true), next.share.base);
  const odd = { ...JSON.parse(text), seen: { t1: 2, t2: "x", "No good": 1 } };
  assert.deepEqual(readShared(odd).seen, { t1: 2 });
  assert.throws(() => readShared({ ...JSON.parse(text), book: assign(initial, "folder", ["local:d:/x"], "a", true) }));
});

test("first connection and manual import combine assignments for equivalent names", () => {
  const first = fromFamilies({ Roman: ["Body"] }),
    second = fromFamilies({ Italic: ["body"] });
  const book = mergeTags(first, second);
  assert.equal(book.labels.length, 1);
  assert.equal(book.labels[0].id, first.labels[0].id);
  assert.deepEqual(labelNames(book), { Roman: ["Body"], Italic: ["Body"] });
  assert.deepEqual(importTags(JSON.parse(exportTags(book)), null), book);
  assert.deepEqual(importTags({ app: "TypeCast", version: 2, tagBook: book }, null), book);
  assert.deepEqual(labelNames(importTags({ app: "ZFontManager", tags: { Roman: ["Old"] } }, null)), {
    Roman: ["Old"],
  });
});

test("Character Witness file and folder labels import without settings or unreadable paths", () => {
  const source = {
    version: 1,
    tags: initial.labels,
    fontTags: { [sha]: ["a"], "path:x": ["b"] },
    folderTags: { "d:/fonts/A": ["b"] },
    settings: { size: 32 },
  };
  const book = importTags(source, "D:\\Fonts");
  assert.deepEqual(book, { ...initial, file: { [sha]: ["a"] }, folder: { "sync:/a": ["b"] } });
  assert.throws(() => importTags(source, null, true));
});

test("malformed backups, unsupported versions, dangling tags and invalid file keys are refused", () => {
  assert.throws(() => importTags({ app: "TypeCast Tags", version: 2, book: initial }, null));
  assert.throws(() => validateBook({ ...initial, labels: [...initial.labels, initial.labels[0]] }));
  assert.throws(() => validateBook({ ...initial, family: { Roman: ["missing"] } }));
  assert.throws(() => validateBook({ ...initial, file: { "not-a-digest": ["a"] } }));
  assert.throws(() => validateBook({ ...initial, folder: { "F:/bad": ["a"] } }));
  assert.deepEqual(initial.family, {});
});

test("create and assign a tag with one immutable edit at the requested scope", () => {
  const keys = ["Roman", "Display", "Roman", "__proto__"];
  const book = createAssigned(initial, "family", keys, "  Page text  ", "#08215B", "page");
  assert.deepEqual(book.labels.at(-1), { id: "page", name: "Page text", color: "#08215B" });
  for (const key of keys) assert.deepEqual(ids(book.family, key), ["page"]);
  assert.equal(initial.labels.length, 2);
  assert.deepEqual(Object.keys(initial.family), []);
  assert.throws(() => createAssigned(book, "family", keys, "page text", "#123456", "other"));
  assert.throws(() => createAssigned(book, "file", [], "Unattached", "#123456", "other"));
  const files = createAssigned(book, "file", [sha, other], "Two files", "#123456", "pair");
  assert.equal(files.family, book.family);
  assert.deepEqual(files.file[sha], ["pair"]);
  assert.deepEqual(files.file[other], ["pair"]);
  const folders = createAssigned(files, "folder", ["local:d:/fonts"], "Branch", "#123456", "branch");
  assert.deepEqual(folders.folder["local:d:/fonts"], ["branch"]);
  assert.equal(folders.file, files.file);
});

test("library transfer offers one confirmed change per drive and watched root", () => {
  const input = {
    ...initial,
    family: { Roman: ["a"] },
    file: { [sha]: ["b"] },
    folder: {
      "local:d:/fonts": ["a"],
      "local:d:/fonts/a": ["b"],
      "local:d:/fonts/a/art": ["a"],
      "sync:/a": ["b"],
      "local:d:/fonts-old/a": ["b"],
      "local:d:/fonts/absent": ["a"],
    },
  };
  const dirs = ["E:/Fonts", "E:/Fonts/A", "E:/Fonts/A/Art", "E:/Fonts-old/A"];
  const plan = folderMoves(input, ["E:/FONTS/"], dirs);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].from, "local:d:/fonts");
  assert.equal(plan[0].to, "local:e:/fonts");
  assert.equal(plan[0].keys.length, 3);
  assert.equal(moveFolderTags(input, []), input);
  const mapped = moveFolderTags(input, plan);
  assert.equal(mapped.family, input.family);
  assert.equal(mapped.file, input.file);
  assert.deepEqual(mapped.folder, {
    "local:e:/fonts": ["a"],
    "local:e:/fonts/a": ["b"],
    "local:e:/fonts/a/art": ["a"],
    "sync:/a": ["b"],
    "local:d:/fonts-old/a": ["b"],
    "local:d:/fonts/absent": ["a"],
  });
  assert.deepEqual(input.folder["local:d:/fonts"], ["a"]);
});

test("do not guess a drive for ambiguous, renamed, unavailable or already watched paths", () => {
  const source = { ...initial, folder: { "local:d:/fonts/a": ["a"] } };
  const dirs = ["F:/Fonts/A", "E:/Fonts/A", "E:/New/Fonts/A"];
  assert.deepEqual(folderMoves(source, ["F:/Fonts", "E:/Fonts"], dirs), []);
  assert.deepEqual(folderMoves(source, ["E:/New/Fonts"], dirs), []);
  assert.deepEqual(folderMoves(source, ["E:/Fonts"], []), []);
  assert.deepEqual(folderMoves(source, ["E:/Fonts", "D:/Fonts"], dirs), []);
  assert.deepEqual(
    folderMoves({ ...source, folder: { "local:d:/fonts/../a": ["a"] } }, ["E:/Fonts"], ["E:/Fonts/../A"]),
    [],
  );
  assert.deepEqual(folderMoves({ ...source, folder: { "sync:/a": ["a"] } }, ["E:/Fonts"], dirs), []);
});

test("drive remapping retains existing destination assignments and is idempotent", () => {
  const source = { ...initial, folder: { "local:d:/fonts/a": ["a"], "local:f:/fonts/a": ["a", "b"] } };
  const dirs = ["F:/Fonts/A"];
  const plan = folderMoves(source, ["F:/Fonts"], dirs);
  assert.equal(plan.length, 1);
  const moved = moveFolderTags(source, plan);
  assert.deepEqual(moved.folder, { "local:f:/fonts/a": ["a", "b"] });
  assert.deepEqual(folderMoves(moved, ["F:/Fonts"], dirs), []);
  assert.deepEqual(mergeTags(moved, moved), moved);
});
