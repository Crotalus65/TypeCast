import { create } from "zustand";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import {
  ipc,
  type Classification,
  type FontFace,
  type FontFormat,
  type ScanProgress,
  type SyncStatus,
} from "../lib/ipc";
import { closestNode, folderKey, folderTrail, folderTree, isWithin, watchedRoots } from "../lib/folders";
import { activeRank, computeFamilies, familiesOf, places, resolve, type Face, type Family } from "../lib/library";
import { standardText } from "../lib/sampleText";
import { isPicked, nothing, pick, refresh, unpick, type Picked } from "../lib/selection";
import {
  blankBook,
  filtering,
  matchesTags,
  noTags,
  tagIndex,
  type Book,
  type TagFilter,
  type TagIndex,
  type Workspace,
} from "../lib/tagBook";
import { toast } from "../design/primitives/Toast";

export const SIZES = [8, 14, 18, 24, 32, 48, 64, 96] as const;
export const DEFAULT_SIZE = 3;
export const DEFAULT_SAMPLE = "The quick brown fox jumps over the lazy dog";
export const GLYPH = { min: 16, max: 96, start: 16 };
export const POINTS = [8, 9, 10, 10.5, 11, 11.5, 12, 13, 14, 16, 18, 20, 22, 24, 28, 36, 48, 72] as const;
export const WORDS = { min: 1, max: 2000, start: 100 };
export const SIDEBAR = { min: 200, max: 420, start: 248 };
export const PANEL = { min: 300, max: 560, start: 348 };
const within = (n: number, r: { min: number; max: number }) =>
  Math.round(Math.min(r.max, Math.max(r.min, n)));

export type SortMode = "name" | "styles" | "size" | "glyphs";
export type Nav =
  | { kind: "library" }
  | { kind: "on" }
  | { kind: "folder"; path: string }
  | { kind: "selected" }
  | { kind: "settings" };

export interface Filters {
  classes: Classification[];
  scripts: string[];
  formats: FontFormat[];
  features: string[];
  source: "all" | "yours" | "other" | "os";
  variable: boolean;
  character: string;
}
export const noFilters: Filters = {
  classes: [],
  scripts: [],
  formats: [],
  features: [],
  source: "all",
  variable: false,
  character: "",
};
export const countFilters = (f: Filters) =>
  f.classes.length +
  f.scripts.length +
  f.formats.length +
  f.features.length +
  Number(f.source !== "all") +
  Number(f.variable) +
  Number(!!f.character);

/** A place in the app, and what narrows it down. */
type Spot = Pick<State, "nav" | "search" | "filters" | "tagFilter">;

interface State {
  phase: "starting" | "ready" | "error";
  scanning: boolean;
  progress: ScanProgress;
  scanned: FontFace[];
  fonts: Face[];
  /** Watched folders, and every folder found in them. */
  watched: string[];
  directories: string[];
  /** Fonts in there that are online-only on this PC, so they can't be shown. */
  away: string[];
  linked: string[];
  syncStatus: SyncStatus;
  /** Families whose switch is still working. */
  busy: ReadonlySet<string>;

  selection: Picked;
  anchor: string | null;
  /** The family in the details panel. Looking at a font never selects it. */
  opened: string | null;
  openedStyle: string | null;

  nav: Nav;
  /** Where "Show selected" was pressed. */
  back: Spot | null;
  search: string;
  filters: Filters;
  characterPaths: ReadonlySet<string> | null;
  tagFilter: TagFilter;
  sort: SortMode;

  tagWorkspace: Workspace;
  tagReady: boolean;
  tagError: string;
  notes: Record<string, string>;

  sampleText: string;
  uppercase: boolean;
  sizeIndex: number;
  glyphSize: number;
  /** The sample paragraph, for the Sample window and the print page. */
  paragraph: string;
  paragraphPoints: number;
  /** How much to take from a text file. */
  paragraphWords: number;
  viewMode: "grid" | "list";
  expandStyles: boolean;
  sidebarWidth: number;
  panelWidth: number;
  expandedFolders: string[];
  collapsedSections: string[];
  uiScale: number | null;
  /** The size that "Automatic" comes to on this screen. */
  zoom: number;
  shareTags: boolean;
  /** Closing the window leaves TypeCast in the notification area. */
  closeToTray: boolean;
  autostart: boolean;

  rescan: (deep?: boolean) => Promise<void>;
  setSync: (status: SyncStatus) => void;
  setNav: (nav: Nav) => void;
  showSelected: () => void;
  leaveSelected: () => void;
  open: (family: string | null, style?: string | null) => void;
  tick: (family: string, range?: boolean) => void;
  tickView: () => void;
  toggle: (family: Family) => void;
  untick: (faces: Face[]) => void;
  clearSelection: () => void;
  setSearch: (search: string) => void;
  setFilters: (change: Partial<Filters>) => void;
  setTagFilter: (filter: TagFilter) => void;
  setLook: (change: Partial<Look>) => void;
  setNote: (family: string, note: string) => Promise<void>;
  toggleFolder: (path: string) => void;
  toggleSection: (id: string) => void;
  addFolder: () => Promise<void>;
  removeFolder: (path: string) => Promise<void>;
}

const lookKeys = [
  "sort",
  "sampleText",
  "uppercase",
  "sizeIndex",
  "glyphSize",
  "paragraph",
  "paragraphPoints",
  "paragraphWords",
  "viewMode",
  "expandStyles",
  "sidebarWidth",
  "panelWidth",
  "expandedFolders",
  "collapsedSections",
  "uiScale",
  "shareTags",
] as const;
/** Settings that only concern this PC and are saved as they change. */
type Look = Pick<State, (typeof lookKeys)[number]>;

let saving: ReturnType<typeof setTimeout> | undefined;
export function savePrefs() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    const s = useFontStore.getState();
    const look = Object.fromEntries(lookKeys.map((key) => [key, s[key]]));
    void ipc.setPrefs({ ...look, closeToTray: s.closeToTray }).catch(() => {});
  }, 600);
}

/** Read what an earlier session, or an earlier version, saved. */
export function readPrefs(raw: Record<string, unknown> | null) {
  const p = raw ?? {};
  const s = useFontStore.getState();
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  const num = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const look: Look = {
    sort: (["name", "styles", "size", "glyphs"] as const).find((m) => m === p.sort) ?? "name",
    sampleText: typeof p.sampleText === "string" ? p.sampleText : s.sampleText,
    uppercase: (p.uppercase ?? p.previewUppercase) === true,
    sizeIndex: within(num(p.sizeIndex, DEFAULT_SIZE), { min: 0, max: SIZES.length - 1 }),
    glyphSize: within(num(p.glyphSize, GLYPH.start), GLYPH),
    paragraph: typeof p.paragraph === "string" ? p.paragraph : s.paragraph,
    paragraphPoints: POINTS.find((n) => n === p.paragraphPoints) ?? s.paragraphPoints,
    paragraphWords: within(num(p.paragraphWords, WORDS.start), WORDS),
    viewMode: p.viewMode === "list" ? "list" : "grid",
    expandStyles: p.expandStyles === true,
    sidebarWidth: within(num(p.sidebarWidth, SIDEBAR.start), SIDEBAR),
    panelWidth: within(num(p.panelWidth, PANEL.start), PANEL),
    expandedFolders: strings(p.expandedFolders),
    collapsedSections: strings(p.collapsedSections),
    uiScale: typeof p.uiScale === "number" ? p.uiScale : null,
    shareTags: p.shareTags !== false,
  };
  useFontStore.setState({ ...look, closeToTray: p.closeToTray === true });
}

const sameEntries = (a: SyncStatus["entries"], b: SyncStatus["entries"]) =>
  a.length === b.length &&
  a.every(
    (e, i) =>
      e.relative === b[i].relative &&
      e.contentHash === b[i].contentHash &&
      e.kind === b[i].kind &&
      e.message === b[i].message,
  );

let scans = 0;
let revision = "";
let characterSearch = 0;
/** For each character: which file contents have it. For this session only. */
const characterAnswers = new Map<number, Map<string, boolean>>();

export const useFontStore = create<State>((set, get) => {
  /** Combine the scan with the synced folder, and bring the selection along. */
  function show(scanned: FontFace[], syncStatus: SyncStatus) {
    const fonts = resolve(scanned, syncStatus);
    set({ scanned, syncStatus, fonts, selection: refresh(get().selection, fonts) });
  }
  // Every font file has to be read for this, so ask about each only once.
  function findCharacter() {
    const { filters, fonts } = get();
    const turn = ++characterSearch;
    const code = filters.character.codePointAt(0);
    if (code === undefined) return set({ characterPaths: null });
    const known = characterAnswers.get(code) ?? new Map<string, boolean>();
    characterAnswers.set(code, known);
    const pathOf = (f: FontFace) => f.previewPath ?? f.path;
    const show = () =>
      set({ characterPaths: new Set(fonts.filter((f) => known.get(f.contentHash)).map(pathOf)) });
    const open = new Map(
      fonts.filter((f) => !known.has(f.contentHash)).map((f) => [f.contentHash, pathOf(f)]),
    );
    if (!open.size) return show();
    ipc.fontsWithChar([...open.values()], code).then(
      (paths) => {
        const found = new Set(paths);
        for (const [contents, path] of open) known.set(contents, found.has(path));
        if (turn === characterSearch) show();
      },
      (e) => {
        toast.error("Couldn't look for that character.", String(e));
        if (turn === characterSearch) show();
      },
    );
  }
  return {
    phase: "starting",
    scanning: true,
    progress: { done: 0, total: 0 },
    scanned: [],
    fonts: [],
    watched: [],
    directories: [],
    away: [],
    linked: [],
    syncStatus: { path: null, running: false, lastSync: null, entries: [], folders: [], problems: [] },
    busy: new Set(),

    selection: nothing,
    anchor: null,
    opened: null,
    openedStyle: null,

    nav: { kind: "library" },
    back: null,
    search: "",
    filters: noFilters,
    characterPaths: null,
    tagFilter: noTags,
    sort: "name",

    tagWorkspace: { version: 1, book: blankBook(), share: null },
    tagReady: false,
    tagError: "",
    notes: {},

    sampleText: DEFAULT_SAMPLE,
    uppercase: false,
    sizeIndex: DEFAULT_SIZE,
    glyphSize: GLYPH.start,
    paragraph: standardText,
    paragraphPoints: 12,
    paragraphWords: WORDS.start,
    viewMode: "grid",
    expandStyles: false,
    sidebarWidth: SIDEBAR.start,
    panelWidth: PANEL.start,
    expandedFolders: [],
    collapsedSections: [],
    uiScale: null,
    zoom: 1,
    shareTags: true,
    closeToTray: false,
    autostart: false,

    // The list stays on screen while this runs. Only changed files are opened,
    // unless you asked for a full rescan.
    rescan: async (deep = false) => {
      const turn = ++scans;
      set({ scanning: true, progress: { done: 0, total: 0 } });
      try {
        const [scan, linked] = await Promise.all([ipc.scanFonts(deep, revision), ipc.linkedFonts()]);
        if (turn !== scans) return;
        set({ linked, phase: "ready", scanning: false });
        if (!scan.found) return;
        revision = scan.revision;
        set({ directories: scan.found.folders, away: scan.found.away });
        show(scan.found.fonts, get().syncStatus);
        keepFolder();
        if (get().filters.character) findCharacter();
      } catch (e) {
        if (turn !== scans) return;
        set({ scanning: false, phase: get().scanned.length ? "ready" : "error" });
        toast.error("Couldn't read your fonts.", String(e));
      }
    },

    setSync: (status) => {
      const before = get().syncStatus;
      if (before.path === status.path && sameEntries(before.entries, status.entries)) {
        // Nothing about the fonts changed. Keep every list as it is.
        set({ syncStatus: { ...status, entries: before.entries } });
      } else show(get().scanned, status);
    },

    setNav: (nav) => {
      const s = get();
      const expanded = new Set(s.expandedFolders);
      if (nav.kind === "folder") {
        const root = [s.syncStatus.path, ...s.watched].find((dir) => isWithin(nav.path, dir));
        if (root)
          for (const dir of folderTrail(root, nav.path).slice(0, -1)) expanded.add(folderKey(dir));
      }
      set({ nav, back: null, opened: null, openedStyle: null, anchor: null });
      if (expanded.size !== s.expandedFolders.length) {
        set({ expandedFolders: [...expanded] });
        savePrefs();
      }
    },
    // Look at everything that is ticked, then go back to exactly where you were.
    showSelected: () => {
      const { nav, search, filters, tagFilter } = get();
      if (nav.kind === "selected") return;
      get().setNav({ kind: "selected" });
      set({ back: { nav, search, filters, tagFilter }, search: "", filters: noFilters, tagFilter: noTags });
    },
    leaveSelected: () => {
      const { back } = get();
      get().setNav(back?.nav ?? { kind: "library" });
      if (back) set(back);
    },

    open: (opened, openedStyle = null) =>
      set({ opened, openedStyle, ...(opened && { anchor: opened }) }),
    tick: (name, range = false) => {
      const s = get();
      const { families, byName } = viewOf(s);
      const family = byName.get(name);
      if (!family) return;
      const at = (n: string | null) => families.findIndex((f) => f.name === n);
      const [from, to] = [at(s.anchor), at(name)];
      if (range && from !== -1 && from !== to) {
        const span = families.slice(Math.min(from, to), Math.max(from, to) + 1);
        set({ selection: pick(s.selection, span.flatMap((f) => f.faces)), anchor: name });
        return;
      }
      set({ anchor: name });
      s.toggle(family);
    },
    /** Tick everything in view, or if it all is, untick that much. */
    tickView: () => {
      const s = get();
      const { families } = viewOf(s);
      const all = families.every((f) => isPicked(s.selection, f));
      const change = all ? unpick : pick;
      set({ selection: change(s.selection, families.flatMap((f) => f.faces)) });
      leaveIfEmpty();
    },
    /** A family that may be out of sight, so what counts is what it holds. */
    toggle: (family) => {
      const { selection } = get();
      const change = isPicked(selection, family) ? unpick : pick;
      set({ selection: change(selection, family.faces) });
      leaveIfEmpty();
    },
    untick: (faces) => {
      set({ selection: unpick(get().selection, faces) });
      leaveIfEmpty();
    },
    clearSelection: () => {
      set({ selection: nothing, anchor: null });
      leaveIfEmpty();
    },

    setSearch: (search) => set({ search }),
    setFilters: (change) => {
      set({ filters: { ...get().filters, ...change } });
      if (!("character" in change)) return;
      set({ characterPaths: null });
      findCharacter();
    },
    setTagFilter: (tagFilter) => {
      if (get().nav.kind === "settings") get().setNav({ kind: "library" });
      set({ tagFilter });
    },
    setLook: (change) => {
      if (change.sidebarWidth !== undefined) change.sidebarWidth = within(change.sidebarWidth, SIDEBAR);
      if (change.panelWidth !== undefined) change.panelWidth = within(change.panelWidth, PANEL);
      if (change.glyphSize !== undefined) change.glyphSize = within(change.glyphSize, GLYPH);
      set(change);
      savePrefs();
    },
    setNote: async (family, note) => {
      const before = get().notes;
      const { [family]: _, ...others } = before;
      set({ notes: note.trim() ? { ...others, [family]: note } : others });
      try {
        await ipc.setNote(family, note);
      } catch (e) {
        set({ notes: before });
        toast.error("Couldn't save the note.", String(e));
      }
    },

    toggleFolder: (path) => {
      const key = folderKey(path);
      const now = get().expandedFolders;
      get().setLook({
        expandedFolders: now.includes(key) ? now.filter((k) => k !== key) : [...now, key],
      });
    },
    toggleSection: (id) => {
      const now = get().collapsedSections;
      get().setLook({
        collapsedSections: now.includes(id) ? now.filter((x) => x !== id) : [...now, id],
      });
    },
    addFolder: async () => {
      try {
        const path = await pickFolder({ directory: true, title: "Choose a folder of fonts" });
        if (typeof path !== "string") return;
        const { watched, syncStatus } = get();
        const next = watchedRoots([...watched, path]);
        if (!isWithin(path, syncStatus.path) && next.join("\n") !== watched.join("\n")) {
          await ipc.setFolders(next);
          set({ watched: next });
          await get().rescan();
        }
        get().setNav({ kind: "folder", path });
      } catch (e) {
        toast.error("Couldn't add that folder.", String(e));
      }
    },
    removeFolder: async (path) => {
      const next = get().watched.filter((p) => p !== path);
      try {
        await ipc.setFolders(next);
        set({ watched: next });
        await get().rescan();
      } catch (e) {
        toast.error("Couldn't remove that folder.", String(e));
      }
    },
  };
});

function leaveIfEmpty() {
  const s = useFontStore.getState();
  if (s.nav.kind === "selected" && !s.selection.size) s.leaveSelected();
}
/** After a folder was renamed or removed, stay as close to it as possible. */
function keepFolder() {
  const s = useFontStore.getState();
  if (s.nav.kind !== "folder") return;
  const node = closestNode(treesOf(s).all, s.nav.path);
  if (!node) s.setNav({ kind: "library" });
  else if (folderKey(node.path) !== folderKey(s.nav.path)) s.setNav({ kind: "folder", path: node.path });
}

// Derived lists. Each one is kept until something it depends on changes, so
// every component can ask for them freely.
function remember<A extends unknown[], T>(compute: (...args: A) => T): (...args: A) => T {
  let last: { args: A; value: T } | undefined;
  return (...args) => {
    if (!last || args.some((a, i) => a !== last!.args[i])) last = { args, value: compute(...args) };
    return last.value;
  };
}

const indexed = remember((book: Book, fonts: Face[], root: string | null) => tagIndex(book, fonts, root));
export const tagsOf = (s: State): TagIndex => indexed(s.tagWorkspace.book, s.fonts, s.syncStatus.path);

const trees = remember(
  (fonts: Face[], watched: string[], directories: string[], root: string | null, folders: string[]) => {
    const placed = fonts.flatMap((f) => places(f, root).map((path) => ({ path, family: f.family })));
    const outside = (path: string) => !isWithin(path, root);
    const base = root?.replace(/[\\/]+$/, "");
    const synced = root
      ? folderTree([root], [root, ...folders.map((f) => `${base}\\${f}`)], placed)
      : folderTree([], [], []);
    const own = folderTree(
      watched.filter(outside),
      directories.filter(outside),
      placed.filter((p) => outside(p.path)),
    );
    const all = { roots: [...synced.roots, ...own.roots], nodes: new Map([...own.nodes, ...synced.nodes]) };
    return { synced, own, all };
  },
);
export const treesOf = (s: State) =>
  trees(s.fonts, s.watched, s.directories, s.syncStatus.path, s.syncStatus.folders);

const inFolder = remember((fonts: Face[], path: string, root: string | null) =>
  fonts.filter((f) => places(f, root).some((p) => isWithin(p, path))),
);
const pickedFaces = remember((picked: Picked) => [...picked.values()].flat());
const onFamilies = remember(
  (all: Map<string, Family>) => new Map([...all].filter(([, f]) => f.faces.some((x) => x.on !== "off"))),
);
/** Every font that other apps can use on this PC, also those that TypeCast can't turn off. */
export const familiesOn = (s: State) => onFamilies(familiesOf(s.fonts));
/** Everything in the current place, before tags, search and filters. */
export function placeOf(s: State): Map<string, Family> {
  switch (s.nav.kind) {
    case "on":
      return familiesOn(s);
    case "folder":
      return familiesOf(inFolder(s.fonts, s.nav.path, s.syncStatus.path));
    case "selected":
      return familiesOf(pickedFaces(s.selection));
    default:
      return familiesOf(s.fonts);
  }
}

const alphabetical = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const inOrder = (a: Family, b: Family) => alphabetical.compare(a.name, b.name);
/** The fonts with a tick, wherever they are. */
export const familiesPicked = (s: State): Family[] =>
  [...familiesOf(pickedFaces(s.selection)).values()].sort(inOrder);

/** Whose files these are. A family can be in more than one of these groups. */
function isFrom(source: Filters["source"], x: Face) {
  if (source === "all") return true;
  if (source === "yours") return x.source === "user";
  return x.source === "system" && x.partOfWindows === (source === "os");
}

const tagged = remember((place: Map<string, Family>, index: TagIndex, filter: TagFilter) => {
  const faces = [...place.values()].flatMap((f) => f.faces);
  return computeFamilies(faces.filter((f) => matchesTags(index.byFace.get(f)?.all ?? [], filter, index.hidden)));
});

export interface View {
  /** In order, as listed. */
  families: Family[];
  byName: Map<string, Family>;
  /** The same place before search and filters. */
  all: Map<string, Family>;
}
const narrowed = remember(
  (
    all: Map<string, Family>,
    index: TagIndex,
    search: string,
    f: Filters,
    characterPaths: ReadonlySet<string> | null,
    sort: SortMode,
    notes: Record<string, string>,
    active: boolean,
  ): View => {
    const q = search.trim().toLowerCase();
    const families = [...all.values()].filter(
      (family) =>
        (!f.classes.length || f.classes.includes(family.classification)) &&
        f.scripts.every((x) => family.scripts.includes(x)) &&
        (!f.formats.length || f.formats.some((x) => family.formats.includes(x))) &&
        f.features.every((x) => family.features.includes(x)) &&
        family.faces.some((x) => isFrom(f.source, x)) &&
        (!f.variable || family.isVariable) &&
        (!f.character ||
          !characterPaths ||
          family.faces.some((x) => characterPaths.has(x.previewPath ?? x.path))) &&
        (!q ||
          family.name.toLowerCase().includes(q) ||
          family.formats.some((x) => x.includes(q)) ||
          !!family.foundry?.toLowerCase().includes(q) ||
          !!notes[family.name]?.toLowerCase().includes(q) ||
          family.faces.some((x) => index.hasName(index.byFace.get(x), q))),
    );
    const first: Record<SortMode, (a: Family, b: Family) => number> = {
      name: () => 0,
      styles: (a, b) => b.styles.length - a.styles.length,
      size: (a, b) => b.totalSize - a.totalSize,
      glyphs: (a, b) => b.glyphCount - a.glyphCount,
    };
    const group = active ? (a: Family, b: Family) => activeRank(a) - activeRank(b) : () => 0;
    families.sort((a, b) => group(a, b) || first[sort](a, b) || inOrder(a, b));
    return { families, byName: new Map(families.map((x) => [x.name, x])), all };
  },
);
export function viewOf(s: State): View {
  const index = tagsOf(s);
  const place = placeOf(s);
  const all = filtering(s.tagFilter) ? tagged(place, index, s.tagFilter) : place;
  return narrowed(all, index, s.search, s.filters, s.characterPaths, s.sort, s.notes, s.nav.kind === "on");
}
/** What the details panel shows. */
export function openedFamily(s: State): Family | null {
  if (!s.opened) return null;
  return viewOf(s).all.get(s.opened) ?? familiesOf(s.fonts).get(s.opened) ?? null;
}
/** Online-only fonts that belong in the current list. */
export const awayIn = (s: State): string[] => {
  const { nav, away } = s;
  if (!away.length || nav.kind === "library") return away;
  return nav.kind === "folder" ? awayInFolder(away, nav.path) : nowhere;
};
const nowhere: string[] = [];
const awayInFolder = remember((away: string[], dir: string) => away.filter((p) => isWithin(p, dir)));
export const isNarrowed = (s: State) =>
  !!s.search.trim() || countFilters(s.filters) > 0 || filtering(s.tagFilter);
export type { State };

/** The window's contents, at the size that you chose or that fits the screen. */
export async function applyScale() {
  const zoom = await ipc.setUiScale(useFontStore.getState().uiScale).catch(() => null);
  if (zoom) useFontStore.setState({ zoom });
}
