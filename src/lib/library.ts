// What the interface knows about fonts: which ones are on, how files group
// into styles and families, and which file a switch should act on.
import type { Classification, FileToAdd, FileToRemove, FontFace, SyncStatus, VariationAxis } from "./ipc";
import { fileName } from "./text.ts";

/**
 * all: in the synced folder, so on for every PC that uses it.
 * here: registered on this PC alone, by an older version or by Windows.
 * windows: installed for all users of this PC, by Windows itself or by another
 * program. Never changed.
 */
export type On = "all" | "here" | "windows" | "off";

export interface Face extends FontFace {
  on: On;
  /** Where this exact file sits in the synced folder, relative to it. */
  synced: string[];
}

export type State = "on" | "some" | "here" | "off" | "windows" | "web";

export interface Style {
  key: string;
  style: string;
  weight: number;
  italic: boolean;
  faces: Face[];
  lead: Face;
  formats: string[];
  state: Exclude<State, "some">;
}

export interface Family {
  name: string;
  faces: Face[];
  styles: Style[];
  /** The upright regular, or whatever comes closest. */
  lead: Face;
  state: State;
  /** Styles that are on, out of those with a switch. */
  onCount: number;
  switchable: number;
  formats: string[];
  isVariable: boolean;
  totalSize: number;
  foundry: string | null;
  classification: Classification;
  scripts: string[];
  features: string[];
  glyphCount: number;
}

const none: string[] = [];
export const faceKey = (f: FontFace) => f.contentHash + "#" + f.faceIndex;

const join = (root: string, relative: string) => root.replace(/[\\/]+$/, "") + "\\" + relative;

/** The path a person would recognize: never TypeCast's own working copy. */
export const sourcePath = (f: FontFace) => f.syncedSource ?? f.path;

/** Every folder location of a face: in your library, in the synced folder. */
export function places(face: Face, root: string | null): string[] {
  const own = face.syncedSource ? none : [face.path];
  return root && face.synced.length ? own.concat(face.synced.map((p) => join(root, p))) : own;
}

/**
 * Combine the scan with the state of the synced folder. A font that is on has
 * up to three files with the same contents: yours, the one in the synced
 * folder, and the copy that Windows uses. Show yours, or the copy if this PC
 * has no other, and say that it is on.
 */
export function resolve(fonts: FontFace[], sync: SyncStatus): Face[] {
  const live = new Map<string, string[]>();
  for (const e of sync.entries) {
    if (!e.contentHash || (e.kind !== "active" && e.kind !== "cached")) continue;
    const list = live.get(e.contentHash);
    if (list) list.push(e.relative);
    else live.set(e.contentHash, [e.relative]);
  }
  const originals = new Set(
    fonts.filter((f) => !f.syncedSource && f.source === "user").map(faceKey),
  );
  const out: Face[] = [];
  for (const f of fonts) {
    const synced = f.source === "user" ? (live.get(f.contentHash) ?? none) : none;
    if (f.syncedSource && (!synced.length || originals.has(faceKey(f)))) continue;
    const on: On =
      f.source === "system" ? "windows" : synced.length ? "all" : f.active ? "here" : "off";
    out.push({ ...f, on, synced });
  }
  return out;
}

const formatOrder: Record<string, number> = { otf: 0, ttf: 1, woff2: 2, woff: 3 };
const rankOf = (format: string) => formatOrder[format] ?? 9;
const sortFormats = (formats: Iterable<string>) =>
  [...new Set(formats)].sort((a, b) => rankOf(a) - rankOf(b));

/** Where an axis stands when nobody sets it. Previews and proofs show that. */
export function resting(axis: VariationAxis): number {
  const at = axis.tag === "wght" ? 400 : axis.tag === "wdth" ? 100 : axis.default;
  return Math.min(Math.max(at, axis.min), axis.max);
}
const weightAxis = (face: FontFace) => face.axes.find((a) => a.tag === "wght");
const shownWeight = (face: FontFace) => {
  const axis = weightAxis(face);
  return axis ? resting(axis) : face.weight || 400;
};
/**
 * A variable font holds many styles under the name of just one. That is often
 * "Thin", while the preview shows its regular weight. So say what it is.
 */
export const styleName = (face: FontFace) =>
  face.isVariable && face.axes.length ? (face.italic ? "Variable Italic" : "Variable") : face.style;

/** Lower is closer to a plain, upright regular. */
function plainness(face: FontFace) {
  const label = styleName(face).trim().toLowerCase();
  return (
    (face.italic ? 2000 : 0) +
    (label === "regular" ? 0 : /^(normal|book|roman)$/.test(label) ? 1 : 2) +
    Math.abs(shownWeight(face) - 400)
  );
}
export function representative<T extends FontFace>(faces: T[]): T {
  return faces.reduce((a, b) => (plainness(a) <= plainness(b) ? a : b));
}

/** Why a font can't be turned off here: it is part of Windows, or it was installed by another program. */
export type Lock = "os" | "other";
export function lockOf(faces: Face[]): Lock | null {
  const locked = faces.filter((f) => f.on === "windows");
  if (!locked.length) return null;
  return locked.some((f) => f.partOfWindows) ? "os" : "other";
}
/** The order in Active: your own fonts, those of other programs, those of Windows. */
export const activeRank = (family: Family) =>
  family.onCount ? 0 : lockOf(family.faces) === "other" ? 1 : 2;

function styleState(faces: Face[]): Style["state"] {
  const has = (on: On) => faces.some((f) => f.on === on);
  if (has("all")) return "on";
  if (has("here")) return "here";
  if (has("windows")) return "windows";
  return faces.some((f) => f.installable) ? "off" : "web";
}

export function stylesOf(faces: Face[]): Style[] {
  const groups = new Map<string, Face[]>();
  for (const face of faces) {
    const kind = face.isVariable ? "|variable" : "";
    const key = `${face.weight}|${face.italic ? 1 : 0}|${face.style.trim().toLowerCase()}${kind}`;
    const list = groups.get(key);
    if (list) list.push(face);
    else groups.set(key, [face]);
  }
  const styles = [...groups].map(([key, list]): Style => {
    // Desktop files first, then OpenType before TrueType.
    list.sort(
      (a, b) =>
        Number(b.installable) - Number(a.installable) || rankOf(a.format) - rankOf(b.format),
    );
    const lead = list[0];
    return {
      key,
      style: styleName(lead),
      weight: shownWeight(lead),
      italic: lead.italic,
      faces: list,
      lead,
      formats: sortFormats(list.map((f) => f.format)),
      state: styleState(list),
    };
  });
  return styles.sort(
    (a, b) =>
      Number(b.lead.isVariable) - Number(a.lead.isVariable) ||
      a.weight - b.weight ||
      Number(a.italic) - Number(b.italic),
  );
}

const isOn = (s: Style) => s.state === "on" || s.state === "here";
/**
 * Downloads often hold every weight as a file of its own, and all of them once
 * more in a variable font. With both on, apps would list each style twice. So
 * the switch of a family handles one or the other: the separate files, unless
 * the variable font is the one that is on.
 */
function switchableStyles(styles: Style[]): Style[] {
  const mine = styles.filter((s) => s.state !== "windows" && s.state !== "web");
  return [false, true].flatMap((italic) => {
    const slope = mine.filter((s) => s.italic === italic);
    const variable = slope.filter((s) => weightAxis(s.lead));
    const separate = slope.filter((s) => !weightAxis(s.lead));
    if (!variable.length || !separate.length) return slope;
    const spare = variable.some(isOn) && !separate.some(isOn) ? separate : variable;
    return slope.filter((s) => isOn(s) || !spare.includes(s));
  });
}

function familyState(styles: Style[]) {
  const mine = switchableStyles(styles);
  const count = (state: State) => mine.filter((s) => s.state === state).length;
  const [on, here] = [count("on"), count("here")];
  let state: State;
  if (!mine.length) state = styles.some((s) => s.state === "windows") ? "windows" : "web";
  else if (on === mine.length) state = "on";
  else if (here === mine.length) state = "here";
  else state = on + here ? "some" : "off";
  return { state, onCount: on + here, switchable: mine.length };
}

export function computeFamilies(faces: Face[]): Map<string, Family> {
  const groups = new Map<string, Face[]>();
  for (const f of faces) {
    const list = groups.get(f.family);
    if (list) list.push(f);
    else groups.set(f.family, [f]);
  }
  const map = new Map<string, Family>();
  for (const [name, list] of groups) {
    const styles = stylesOf(list);
    const sizes = new Map(list.map((f) => [f.contentHash, f.fileSize]));
    map.set(name, {
      name,
      faces: styles.flatMap((s) => s.faces),
      styles,
      lead: representative(styles.map((s) => s.lead)),
      ...familyState(styles),
      formats: sortFormats(list.map((f) => f.format)),
      isVariable: list.some((f) => f.isVariable),
      totalSize: [...sizes.values()].reduce((a, b) => a + b, 0),
      foundry: list.find((f) => f.foundry)?.foundry ?? null,
      classification: list.find((f) => f.classification !== "unknown")?.classification ?? "unknown",
      scripts: [...new Set(list.flatMap((f) => f.scripts))],
      features: [...new Set(list.flatMap((f) => f.features))],
      glyphCount: Math.max(...list.map((f) => f.glyphCount)),
    });
  }
  return map;
}

/** What a family looks like by itself. */
export const mainStyle = (family: Family): Style =>
  family.styles.find((s) => s.lead === family.lead) ?? family.styles[0];

/** The same style, or the closest one that this family has. */
export function sameStyle(family: Family, like: Style | null): Style {
  if (!like) return mainStyle(family);
  const off = (s: Style) => Math.abs(s.weight - like.weight);
  return (
    family.styles.find((s) => s.key === like.key) ??
    family.styles.find((s) => s.style === like.style) ??
    family.styles.filter((s) => s.italic === like.italic).sort((a, b) => off(a) - off(b))[0] ??
    mainStyle(family)
  );
}

const familyCache = new WeakMap<Face[], Map<string, Family>>();
export function familiesOf(faces: Face[]): Map<string, Family> {
  let result = familyCache.get(faces);
  if (!result) familyCache.set(faces, (result = computeFamilies(faces)));
  return result;
}

/** One file per style that is not on for all PCs yet. */
export function filesToTurnOn(faces: Face[]): FileToAdd[] {
  const files = new Map<string, string>();
  for (const family of computeFamilies(faces).values())
    for (const style of switchableStyles(family.styles)) {
      if (style.state === "on") continue;
      const usable = style.faces.filter((f) => f.installable && f.source === "user");
      const file = usable.find((f) => f.on === "here") ?? usable[0];
      if (file) files.set(file.previewPath ?? file.path, family.name);
    }
  return [...files].map(([path, family]) => ({ path, family }));
}

/** "Set 1\\Serif" for a file in there, "" for one at the top. */
const folderOf = (relative: string) => relative.split(/[\\/]/).slice(0, -1).join("\\");
/** The synced folder's own files, each once, to copy into another folder. */
export function filesInSynced(faces: Face[], root: string): FileToAdd[] {
  const files = new Map<string, FileToAdd>();
  for (const { on, synced, contentHash, family } of faces)
    if (on === "all" && synced.length)
      files.set(contentHash, { path: join(root, synced[0]), family, folder: folderOf(synced[0]) });
  return [...files.values()];
}
/** Your own files, to put back where they were in the synced folder. */
export function filesToPutBack(faces: Face[]): FileToAdd[] {
  const files = new Map<string, FileToAdd>();
  for (const { on, synced, syncedSource, contentHash, family, path, previewPath } of faces)
    if (on === "all" && synced.length && !syncedSource)
      files.set(contentHash, { path: previewPath ?? path, family, folder: folderOf(synced[0]) });
  return [...files.values()];
}

/** Everything that keeps these faces on: synced files, and this PC's own. */
export function filesToTurnOff(faces: Face[]): { fonts: FileToRemove[]; here: string[] } {
  const fonts = new Map<string, string>();
  const here = new Set<string>();
  for (const f of faces) {
    if (f.source !== "user") continue;
    for (const relative of f.synced) fonts.set(relative, f.family);
    if (!f.syncedSource && f.active) here.add(f.path);
  }
  return {
    fonts: [...fonts].map(([relative, family]) => ({ relative, family })),
    here: [...here],
  };
}

/** Faces with no file outside the synced folder, as far as this PC can see. */
export const onlyInSynced = (faces: Face[]) => faces.filter((f) => f.on === "all" && f.syncedSource);
export const isDeletable = (f: Face) => f.source === "user" && !f.syncedSource;

export interface Clash {
  /** The name that apps see. */
  name: string;
  /** One face for each file with different contents. */
  files: Face[];
  /** More than one of them is on, so an app may show either. */
  live: boolean;
}
export function clashesOf(faces: Face[]): Map<string, Clash[]> {
  const names = new Map<string, Map<string, Face>>();
  for (const f of faces) {
    if (!f.installable) continue;
    const name = f.postscriptName ?? `${f.family} ${f.style}`;
    const files = names.get(name) ?? new Map<string, Face>();
    const before = files.get(f.contentHash);
    if (!before || (before.on === "off" && f.on !== "off")) files.set(f.contentHash, f);
    names.set(name, files);
  }
  const out = new Map<string, Clash[]>();
  for (const [name, group] of names) {
    if (group.size < 2) continue;
    const files = [...group.values()];
    const clash = { name, files, live: files.filter((f) => f.on !== "off").length > 1 };
    for (const family of new Set(files.map((f) => f.family)))
      out.set(family, [...(out.get(family) ?? []), clash]);
  }
  return out;
}
const clashCache = new WeakMap<Face[], Map<string, Clash[]>>();
export function clashesFor(faces: Face[]): Map<string, Clash[]> {
  let result = clashCache.get(faces);
  if (!result) clashCache.set(faces, (result = clashesOf(faces)));
  return result;
}

/** One folder per family, each file once, under the name you know it by. */
export function copyGroups(families: Iterable<Family>) {
  return [...families].map((family) => ({
    name: family.name,
    files: [...new Map(family.faces.map((f) => [f.contentHash, f])).values()].map((f) => ({
      path: sourcePath(f),
      readFrom: f.syncedSource ? f.path : f.previewPath,
    })),
  }));
}

export const formatLabel = (formats: string[], most = formats.length) =>
  formats
    .slice(0, most)
    .map((f) => f.toUpperCase())
    .join(" · ") + (formats.length > most ? ` +${formats.length - most}` : "");
export function previewText(sample: string, fallback: string, uppercase: boolean): string {
  const text = sample.trim() || fallback;
  return uppercase ? text.toLocaleUpperCase() : text;
}
export const faceLabel = (f: FontFace) => f.family + " · " + styleName(f);
export const faceFile = (f: FontFace) => fileName(sourcePath(f));
